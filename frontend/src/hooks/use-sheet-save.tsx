'use client';

import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { useKeptState } from '@/components/history/page-history';
import type { SheetChange, SheetRow } from '@/components/ui/sheet-columns';

type Cells = Record<string, unknown>;
/** 送るもの。cells が無ければ、その行を消す */
interface Job {
  id: string;
  cells?: Cells;
}

interface Options<T> {
  /** このページの中での、表の名前 */
  name: string;
  /** 画面に出す行（並べ替え・絞り込みのあとの順） */
  items: readonly T[];
  toRow: (item: T) => Cells;
  /** この列が空の間は、新しい行を送らない */
  required: string;
  create: (cells: Cells) => Promise<T>;
  update: (id: string, cells: Cells) => Promise<T>;
  remove: (id: string) => Promise<void>;
  onSaved: (item: T) => void;
  onRemoved: (id: string) => void;
  /** たまっていた変更を、全部送り終えたとき */
  onSettled?: () => void;
}

/** 空にしたマスを、サーバーに「値なし」として送る。 */
export const emptyToNull = (cells: Cells): Cells =>
  Object.fromEntries(Object.entries(cells).map(([key, value]) => [key, value === '' ? null : value]));

/** 保存した行を一覧に入れる。新しい行は末尾に足す。 */
export const putItem = <T extends { id: string }>(items: T[], item: T): T[] =>
  items.some(({ id }) => id === item.id) ? items.map((now) => (now.id === item.id ? item : now)) : [...items, item];

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const written = (cells: Cells) => Object.fromEntries(Object.entries(cells).filter(([, value]) => value !== '' && value != null));
const without = <V,>(record: Record<string, V>, ids: string[]) =>
  Object.fromEntries(Object.entries(record).filter(([id]) => !ids.includes(id)));

/**
 * SheetTable の変更を、1行ずつサーバーへ送る。
 *
 *  - 画面は先に変え、送るのは操作した順に1件ずつ。続けて送るので、貼り付け1回は「戻す」でも1回になる。
 *  - 新しい行は、必ず入れる列が入ったところで足す。番号はサーバーが付けるが、
 *    表の中では同じ行として扱う（書いている途中で行が動かないように）。
 *  - 新しい行に after（行の番号）を付けると、その行のすぐ下に入る。
 *  - 送れなかった入力は消さずに残し、もう一度送るか取り消すかを選べるようにする。
 */
export function useSheetSave<T extends { id: string }>(options: Options<T>) {
  const { items, toRow, required } = options;
  const latest = useRef(options);
  latest.current = options;

  // まだサーバーに無い行。「戻す」で画面を開き直しても残す。
  const [fresh, setFreshState] = useKeptState<Record<string, Cells>>(`${options.name}:fresh`, {});
  const freshNow = useRef(fresh);
  const setFresh = (next: Record<string, Cells>) => {
    freshNow.current = next;
    setFreshState(next);
  };
  /** 送っている途中の値。サーバーの値の上に重ねて見せる */
  const [local, setLocal] = useState<Record<string, Cells>>({});
  const [gone, setGone] = useState<string[]>([]);
  const [left, setLeft] = useState(0);
  const [failure, setFailure] = useState<string | null>(null);
  const jobs = useRef<Job[]>([]);
  const failed = useRef<Job[]>([]);
  const running = useRef(false);
  /** 表の中の番号 → サーバーの番号、とその逆（この画面で足した行だけ） */
  const realId = useRef(new Map<string, string>());
  const sheetId = useRef(new Map<string, string>());
  /** ⌘Z で戻す順。null は送ったもの（画面の「戻す」で戻す） */
  const steps = useRef<(Record<string, Cells> | null)[]>([]);

  const push = (id: string, cells?: Cells) => {
    const waiting = jobs.current.find((job) => job.id === id);
    if (!waiting) jobs.current.push({ id, cells });
    else waiting.cells = cells && { ...waiting.cells, ...cells };
  };

  const send = async ({ id, cells }: Job) => {
    const { create, update, remove, onSaved, onRemoved } = latest.current;
    const real = realId.current.get(id) ?? id;
    if (!cells) {
      await remove(real);
      onRemoved(real);
      return;
    }
    const isNew = id in freshNow.current;
    if (isNew) {
      const { after, ...values } = written(freshNow.current[id]);
      const item = await create(after ? { after: realId.current.get(String(after)) ?? after, ...values } : values);
      realId.current.set(id, item.id);
      sheetId.current.set(item.id, id);
      onSaved(item);
      setFresh(without(freshNow.current, [id]));
    } else {
      onSaved(await update(real, cells));
    }
    const later = jobs.current.find((job) => job.id === id)?.cells ?? {};
    setLocal((now) => ({ ...now, [id]: isNew ? later : Object.fromEntries(Object.entries(now[id] ?? {}).filter(([key, value]) => key in later || !same(value, cells[key]))) }));
  };

  const run = async () => {
    if (running.current || jobs.current.length === 0) return;
    running.current = true;
    let message: string | null = null;
    while (jobs.current.length > 0) {
      setLeft(jobs.current.length);
      const job = jobs.current.shift()!;
      try {
        await send(job);
      } catch (error) {
        console.error('Failed to save a row:', error);
        message = error instanceof Error ? error.message : '通信状態を確認してください。';
        // 消せなかった行は、出し直す
        if (job.cells) failed.current.push(job);
        else setGone((now) => now.filter((id) => id !== job.id));
      }
    }
    running.current = false;
    setLeft(0);
    setFailure(message);
    latest.current.onSettled?.();
  };

  /** 前に送れなかったものも、一緒に送り直す。 */
  const flush = () => {
    const again = failed.current;
    failed.current = [];
    for (const { id, cells } of again) {
      const waiting = jobs.current.find((job) => job.id === id);
      if (!waiting) jobs.current.unshift({ id, cells });
      else if (waiting.cells) waiting.cells = { ...cells, ...waiting.cells };
    }
    setFailure(null);
    void run();
  };

  const inItems = new Map(items.map((item) => [sheetId.current.get(item.id) ?? item.id, item]));
  const isFresh = (id: string) => !inItems.has(id) && !realId.current.has(id);

  const onChange = (changes: SheetChange[]) => {
    const before = freshNow.current;
    const next = { ...before };
    const values: Record<string, Cells> = {};
    let sent = false;
    for (const { id, ...cells } of changes) {
      if (isFresh(id)) {
        next[id] = { ...next[id], ...cells };
        if (Object.keys(written({ ...next[id], after: null })).length === 0) delete next[id];
        if (!String(next[id]?.[required] ?? '').trim()) continue;
      } else {
        values[id] = cells;
      }
      push(id, cells);
      sent = true;
    }
    setFresh(next);
    setLocal((now) => ({ ...now, ...Object.fromEntries(Object.entries(values).map(([id, cells]) => [id, { ...now[id], ...cells }])) }));
    steps.current.push(sent ? null : before);
    if (sent) flush();
  };

  const onDelete = (ids: string[]) => {
    const unsent = ids.filter((id) => isFresh(id) && !jobs.current.some((job) => job.id === id));
    if (unsent.length > 0) {
      steps.current.push(freshNow.current);
      setFresh(without(freshNow.current, unsent));
    }
    const rest = ids.filter((id) => !unsent.includes(id));
    if (rest.length === 0) return;
    steps.current.push(null);
    setGone((now) => [...now, ...rest]);
    failed.current = failed.current.filter((job) => !rest.includes(job.id));
    rest.forEach((id) => push(id));
    flush();
  };

  const onUndo = () => {
    const before = steps.current.at(-1);
    if (!before) return false;
    steps.current.pop();
    setFresh(without(before, Array.from(realId.current.keys())));
    return true;
  };

  const cancel = () => {
    const ids = failed.current.map((job) => job.id);
    failed.current = [];
    setLocal((now) => without(now, ids));
    setFresh(without(freshNow.current, ids));
    setFailure(null);
  };

  useEffect(() => {
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      // 書きかけのマスから離れたことにして、保存を始める。
      (document.activeElement as HTMLElement | null)?.blur?.();
      if (!running.current && failed.current.length === 0) return;
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, []);

  const rows: SheetRow[] = Array.from(inItems, ([id, item]) => ({ ...toRow(item), ...local[id], id }));
  Object.entries(fresh).filter(([id]) => !inItems.has(id)).forEach(([id, { after, ...cells }]) => {
    rows.splice(rows.findIndex((row) => row.id === after) + 1 || rows.length, 0, { ...cells, id });
  });

  const note: ReactNode = left > 0 && (
    <p role="status" className="ml-auto text-xs text-gray-500">
      保存中…{left > 1 && `（残り${left}行）`}
    </p>
  );
  const alert: ReactNode = failure !== null && (
    <div role="alert" className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">
      <p className="min-w-0 flex-1 break-words">
        {failed.current.length > 0 && `${failed.current.length}行を保存できませんでした。`}
        {failure}
      </p>
      {failed.current.length > 0 && (
        <span className="flex gap-2">
          <button type="button" onClick={flush} className="rounded-md border border-red-300 bg-white px-2.5 py-1 font-medium hover:bg-red-100">再保存</button>
          <button type="button" onClick={cancel} className="rounded-md px-2.5 py-1 hover:bg-red-100">入力を取消</button>
        </span>
      )}
    </div>
  );

  return {
    sheet: { rows: rows.filter((row) => !gone.includes(row.id)), onChange, onDelete, onUndo, note },
    alert,
    /** 表の行 → もとの行。まだサーバーに無い行は undefined */
    itemOf: (row: SheetRow): T | undefined => inItems.get(row.id),
  };
}
