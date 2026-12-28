'use client';

import { createContext, Fragment, useCallback, useContext, useEffect, useMemo, useRef, useState, type Dispatch, type ReactNode, type SetStateAction } from 'react';
import { usePathname } from 'next/navigation';
import * as Popover from '@radix-ui/react-popover';
import { History, Loader2, Redo2, Undo2, X } from 'lucide-react';
import { ToastAction } from '@/components/ui/toast';
import { toast } from '@/components/ui/use-toast';
import { BarTabs } from '@/components/ui/page-bar-tools';
import { DeletedRow } from '@/components/known/known-items';
import { canvasDeleted, deletedItemsApi, type DeletedItem } from '@/lib/known-items';
import { cn } from '@/lib/utils';
import { putTableWidths, watchWidthChanges, type WidthChange } from '@/lib/table-widths';
import {
  addTargets,
  clearSeenOperations,
  flushPendingSaves,
  operationHistoryApi,
  pageTargets,
  seenOperations,
  watchOperations,
  whenWritesSettle,
  type HistoryState,
  type Operation,
  type RestoreAction,
} from '@/lib/operation-history';

/** 保存の返事をこれ以上は待たない */
const SETTLE_MS = 10_000;

interface PageOwn {
  /** そのページの範囲。null の間は、アドレスで決まる範囲を使う */
  on?: string | null;
  /** 戻したあとの読み直し。無ければ、ページを開き直す */
  refresh?: () => Promise<unknown> | void;
}
interface PageHistory {
  /** いまのページの範囲。履歴の無いページと、見るだけの人は null */
  targets: () => string | null;
  enabled: boolean;
  busy: boolean;
  restore: (action: RestoreAction) => Promise<HistoryState | null>;
  reload: () => Promise<void>;
  register: (own: PageOwn) => () => void;
  /** 開き直した回数 */
  opening: number;
  /** 戻した・やり直した回数 */
  restored: number;
  /** 開き直しても残す、このページの状態 */
  kept: Map<string, unknown>;
}
const Context = createContext<PageHistory | null>(null);

/**
 * 列の幅の変更。このブラウザの中だけのことなので、サーバーの操作履歴には入らない。
 * head は、そのとき次に戻せたサーバーの操作。戻す順番を、起きた順の逆にそろえるために見る
 */
interface WidthStep {
  change: WidthChange;
  head: Promise<string | null>;
}

/** 図のページなどが、範囲（どの図か）と、画面を開き直さない読み直し方を伝える。返り値は「戻す」 */
export function usePageHistory({ on, refresh }: PageOwn) {
  const { register, restore } = useContext(Context) ?? {};
  const latest = useRef(refresh);
  latest.current = refresh;
  const refreshes = refresh !== undefined;
  useEffect(
    () => register?.({ on, ...(refreshes ? { refresh: () => latest.current?.() } : {}) }),
    [register, on, refreshes],
  );
  return useCallback(() => void restore?.({ type: 'undo' }), [restore]);
}

/** 戻した・やり直した回数。図の画像など、部品が自分で読む内容を読み直すのに使う */
export const useRestored = () => useContext(Context)?.restored ?? 0;

/** ページを読み直す（読み直し方を伝えていないページは、開き直す） */
export function useReloadPage(): () => Promise<void> {
  const reload = useContext(Context)?.reload;
  return useCallback(async () => reload?.(), [reload]);
}

/** このページで操作を戻せるか */
export const useCanUndo = () => useContext(Context)?.enabled ?? false;

/** useState と同じ。戻すためにページを開き直しても、値が残る（絞り込み・開いているタブなど） */
export function useKeptState<T>(name: string, initial: T | (() => T)): [T, Dispatch<SetStateAction<T>>] {
  const kept = useContext(Context)?.kept;
  const [value, setValue] = useState<T>(() =>
    kept?.has(name) ? (kept.get(name) as T) : initial instanceof Function ? initial() : initial,
  );
  useEffect(() => void kept?.set(name, value), [kept, name, value]);
  return [value, setValue];
}

/** 高さが戻ったところで、見ていた位置までスクロールする */
function keepScroll() {
  const top = window.scrollY;
  if (top <= 0) return;
  const until = Date.now() + 4000;
  const tick = () => {
    if (document.documentElement.scrollHeight - window.innerHeight >= top || Date.now() > until) window.scrollTo(0, top);
    else window.setTimeout(tick, 50);
  };
  window.setTimeout(tick, 50);
}

const TEXT_INPUT = /^(text|search|url|tel|email|number|password)$/;
const isText = (el: Element | null): el is HTMLInputElement | HTMLTextAreaElement =>
  el instanceof HTMLTextAreaElement || (el instanceof HTMLInputElement && TEXT_INPUT.test(el.type));

export function PageHistoryProvider({ projectId, canEdit, children }: { projectId: string; canEdit: boolean; children: ReactNode }) {
  const pathname = usePathname();
  const [opening, setOpening] = useState(0);
  const [restoredCount, setRestoredCount] = useState(0);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- ページを移ったら空にする
  const kept = useMemo(() => new Map<string, unknown>(), [pathname]);
  const [busy, setBusy] = useState(false);
  const running = useRef(false);
  const own = useRef<PageOwn[]>([]);
  const fixed = pageTargets(pathname, projectId);

  useEffect(() => watchOperations(), []);
  useEffect(() => clearSeenOperations(), [pathname]);

  const register = useCallback((page: PageOwn) => {
    own.current.push(page);
    return () => {
      own.current = own.current.filter((one) => one !== page);
    };
  }, []);
  const targets = useCallback(() => {
    const chosen = own.current.map((page) => page.on).filter((on): on is string => !!on);
    return fixed && addTargets(chosen.at(-1) ?? fixed, seenOperations());
  }, [fixed]);

  const widths = useRef<{ undo: WidthStep[]; redo: WidthStep[] }>({ undo: [], redo: [] });
  useEffect(() => {
    widths.current = { undo: [], redo: [] };
  }, [pathname]);
  const headOf = useCallback(async () => {
    const on = targets();
    if (!on) return null;
    return operationHistoryApi.list(projectId, on).then((state) => state.undo?.id ?? null, () => null);
  }, [projectId, targets]);
  useEffect(
    () =>
      watchWidthChanges((change) => {
        const head = whenWritesSettle(SETTLE_MS).then(headOf);
        widths.current = { undo: [...widths.current.undo, { change, head }].slice(-100), redo: [] };
      }),
    [headOf],
  );
  /** 次に戻す（やり直す）のが列の幅なら、それをして true。anyway は、サーバーに戻すものが残っていないとき */
  const stepWidth = useCallback(
    async (type: 'undo' | 'redo', anyway = false) => {
      const step = widths.current[type].at(-1);
      if (!step) return false;
      const now = await headOf();
      if (!anyway && now !== (await step.head)) return false;
      const opposite = type === 'undo' ? 'redo' : 'undo';
      widths.current = {
        ...widths.current,
        [type]: widths.current[type].slice(0, -1),
        [opposite]: [...widths.current[opposite], { ...step, head: Promise.resolve(now) }],
      };
      putTableWidths(step.change.tableId, type === 'undo' ? step.change.before : step.change.after);
      toast({
        title: type === 'undo' ? '列幅の変更を元に戻しました' : '列幅の変更をやり直しました',
        action: (
          <ToastAction altText={type === 'undo' ? 'やり直し' : '元に戻す'} onClick={() => void restoreRef.current({ type: opposite })}>
            {type === 'undo' ? 'やり直し' : '元に戻す'}
          </ToastAction>
        ),
      });
      return true;
    },
    [headOf],
  );

  const reload = useCallback(async () => {
    // ページと、その中の部品が、それぞれ読み直し方を伝えていることがある
    const refreshes = own.current.flatMap((page) => page.refresh ?? []);
    if (refreshes.length > 0) await Promise.all(refreshes.map((refresh) => refresh()));
    else {
      keepScroll();
      setOpening((n) => n + 1);
    }
    setRestoredCount((n) => n + 1);
    // サイドメニュー（プロジェクト名・会議の資料）も合わせる
    window.dispatchEvent(new Event('brain-pro:project-updated'));
    window.dispatchEvent(new Event('meeting-docs-changed'));
  }, []);

  const restore = useCallback(
    async (action: RestoreAction): Promise<HistoryState | null> => {
      if (running.current) return null;
      running.current = true;
      setBusy(true);
      const active = document.activeElement instanceof HTMLElement && document.activeElement !== document.body ? document.activeElement : null;
      try {
        // 書きかけの欄と、少し待ってから保存する変更を先に送る。送らないと、戻したあとに上書きしてしまう
        if (!active?.hasAttribute('data-page-undo')) active?.blur();
        await new Promise((resolve) => setTimeout(resolve, 0));
        flushPendingSaves();
        await whenWritesSettle(SETTLE_MS);
        const on = targets();
        if (!on) return null;
        if (action.type !== 'go-to' && (await stepWidth(action.type))) return null;
        const { restored, ...state } = await operationHistoryApi.restore(projectId, on, action);
        if (!restored) {
          if (action.type !== 'go-to' && !(await stepWidth(action.type, true))) toast({ title: action.type === 'undo' ? '元に戻せる操作はありません' : 'やり直せる操作はありません' });
          return state;
        }
        await reload();
        const opposite = restored.direction === 'undo' ? 'redo' : 'undo';
        toast({
          title: `${restored.label} を${restored.direction === 'undo' ? '元に戻しました' : 'やり直しました'}`,
          ...(restored.kept > 0 ? { description: `他の人がその後に変更した${restored.kept}項目は、そのまま残しています。` } : {}),
          ...(action.type === 'go-to'
            ? {}
            : {
                action: (
                  <ToastAction altText={opposite === 'redo' ? 'やり直し' : '元に戻す'} onClick={() => void restoreRef.current({ type: opposite })}>
                    {opposite === 'redo' ? 'やり直し' : '元に戻す'}
                  </ToastAction>
                ),
              }),
        });
        return state;
      } catch (error) {
        toast({ variant: 'destructive', title: '元に戻せませんでした', description: error instanceof Error ? error.message : undefined });
        return null;
      } finally {
        running.current = false;
        setBusy(false);
        // 表のマス目などに、続けて打てるように戻る
        if (active?.isConnected && document.activeElement === document.body) active.focus({ preventScroll: true });
      }
    },
    [projectId, targets, stepWidth, reload],
  );
  const restoreRef = useRef(restore);
  restoreRef.current = restore;

  const enabled = canEdit && fixed !== null;
  useEffect(() => {
    if (!enabled) return;
    // いま入っている文字の欄と、入ったときの値
    let field: { el: Element; from: string; typed: boolean } | null = null;
    const onFocus = (e: FocusEvent) => {
      field = isText(e.target as Element) ? { el: e.target as Element, from: (e.target as HTMLInputElement).value, typed: false } : null;
    };
    const onInput = (e: Event) => {
      if (field && field.el === e.target) field.typed = true;
    };
    const onKeyDown = (e: KeyboardEvent) => {
      const letter = e.key.toLowerCase();
      if (e.defaultPrevented || e.altKey || !(e.metaKey || e.ctrlKey) || (letter !== 'z' && letter !== 'y')) return;
      const redo = letter === 'y' || e.shiftKey;
      const at = e.target instanceof Element ? e.target : null;
      if (at?.closest('[role=dialog]:not([data-side-panel]),.excalidraw,[contenteditable=true]')) return;
      if (isText(at) && !at.hasAttribute('data-page-undo')) {
        const typed = field?.el === at && field.typed;
        if (typed && (redo || at.value !== field?.from)) return;
      }
      e.preventDefault();
      void restoreRef.current({ type: redo ? 'redo' : 'undo' });
    };
    document.addEventListener('focusin', onFocus);
    document.addEventListener('input', onInput);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('focusin', onFocus);
      document.removeEventListener('input', onInput);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [enabled]);

  const value = useMemo(
    () => ({ targets, enabled, busy, restore, reload, register, opening, restored: restoredCount, kept }),
    [targets, enabled, busy, restore, reload, register, opening, restoredCount, kept],
  );
  return <Context.Provider value={value}>{children}</Context.Provider>;
}

/** 読み直し方を持たないページは、戻したあとに開き直す */
export function PageHistoryBody({ children }: { children: ReactNode }) {
  return <Fragment key={useContext(Context)?.opening}>{children}</Fragment>;
}

const iconButton =
  'inline-flex h-7 w-7 items-center justify-center rounded-md border border-slate-200 bg-white text-slate-600 hover:bg-slate-50 disabled:opacity-50';

/** 右上に出す「戻す」「やり直す」「操作履歴」 */
export function PageHistoryControls() {
  const history = useContext(Context);
  if (!history?.enabled) return null;
  const { busy, restore } = history;
  return (
    <div role="group" aria-label="操作を元に戻す" className="flex items-center gap-1 print:hidden">
      <button type="button" aria-label="元に戻す（⌘Z）" title="元に戻す（⌘Z）" disabled={busy} onClick={() => void restore({ type: 'undo' })} className={iconButton}>
        {busy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Undo2 className="h-4 w-4" aria-hidden="true" />}
      </button>
      <button type="button" aria-label="やり直し（⌘⇧Z）" title="やり直し（⌘⇧Z）" disabled={busy} onClick={() => void restore({ type: 'redo' })} className={cn(iconButton, 'hidden sm:inline-flex')}>
        <Redo2 className="h-4 w-4" aria-hidden="true" />
      </button>
      <HistoryPanel history={history} />
    </div>
  );
}

const time = (at: string) =>
  new Intl.DateTimeFormat('ja-JP', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }).format(new Date(at));

function HistoryPanel({ history: { targets, busy, restore, reload } }: { history: PageHistory }) {
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<'operations' | 'deleted'>('operations');
  const [state, setState] = useState<HistoryState | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [asking, setAsking] = useState<{ operationId: string | null; others: number } | null>(null);
  const params = usePathname().split('/');
  const projectId = params[params.indexOf('projects') + 1];

  const load = async () => {
    setFailed(null);
    setAsking(null);
    flushPendingSaves();
    await whenWritesSettle(SETTLE_MS);
    const on = targets();
    try {
      if (on) setState(await operationHistoryApi.list(projectId, on));
    } catch (error) {
      setFailed(error instanceof Error ? error.message : '取得できませんでした');
    }
  };
  const goTo = async (operationId: string | null) => {
    setAsking(null);
    const next = await restore({ type: 'go-to', operationId });
    if (next) setState(next);
  };
  const operations = state?.operations ?? [];
  const canvas = open ? canvasDeleted(targets()) : null;
  // いちばん新しい、効いている操作が「いま」
  const now = operations.findIndex((op) => !op.undone);
  const choose = (operationId: string | null) => {
    const at = operationId === null ? operations.length : operations.findIndex((op) => op.id === operationId);
    const others = operations.slice(0, at).filter((op) => !op.undone && !op.mine).length;
    if (others > 0) setAsking({ operationId, others });
    else void goTo(operationId);
  };

  const row = (id: string | null, body: ReactNode, current: boolean, undone: boolean) => (
    <li key={id ?? 'start'}>
      <button
        type="button"
        disabled={busy || current}
        aria-current={current ? 'step' : undefined}
        onClick={() => choose(id)}
        className={cn('w-full rounded px-2 py-1.5 text-left text-sm', current ? 'bg-blue-50 text-blue-900' : 'hover:bg-gray-50', undone && 'text-gray-400')}
      >
        {body}
      </button>
      {asking?.operationId === id && (
        <div role="alert" className="mx-2 mb-2 rounded border border-amber-300 bg-amber-50 p-2 text-xs text-amber-900">
          他の人の操作{asking.others}件も元に戻ります。
          <span className="mt-1.5 flex gap-1.5">
            <button type="button" onClick={() => void goTo(id)} className="rounded bg-amber-600 px-2 py-1 font-medium text-white hover:bg-amber-700">元に戻す</button>
            <button type="button" onClick={() => setAsking(null)} className="rounded border border-amber-300 bg-white px-2 py-1">キャンセル</button>
          </span>
        </div>
      )}
    </li>
  );

  return (
    <Popover.Root
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (next) void load();
      }}
    >
      <Popover.Trigger asChild>
        <button type="button" aria-label="操作履歴" title="操作履歴" className={iconButton}>
          <History className="h-4 w-4" aria-hidden="true" />
        </button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          align="end"
          sideOffset={6}
          collisionPadding={8}
          aria-label="操作履歴"
          className="z-50 flex max-h-[min(70vh,36rem)] w-[min(24rem,calc(100vw-1rem))] flex-col rounded-lg border border-gray-200 bg-white shadow-xl"
        >
          <div className="flex items-start justify-between gap-2 border-b border-gray-200 px-3 py-2">
            <div>
              <p className="text-sm font-bold text-gray-900">操作履歴</p>
              <p className="text-xs text-gray-500">{tab === 'deleted' && canvas ? '復元すると、一緒に削除された項目も戻ります' : '選択した操作の直後の状態に戻ります'}</p>
            </div>
            <Popover.Close aria-label="閉じる" className="rounded p-1 text-gray-500 hover:bg-gray-100">
              <X className="h-4 w-4" aria-hidden="true" />
            </Popover.Close>
          </div>
          {canvas && (
            <div className="border-b border-gray-200 px-3 py-1.5">
              <BarTabs label="表示" value={tab} onChange={setTab} items={[{ value: 'operations', label: '操作' }, { value: 'deleted', label: '削除済み' }]} />
            </div>
          )}
          <div className="min-h-0 flex-1 overflow-y-auto p-1.5">
            {tab === 'deleted' && canvas ? (
              <DeletedOnCanvas projectId={projectId} {...canvas} onRestored={reload} />
            ) : failed ? (
              <p role="alert" className="p-3 text-sm text-red-700">{failed}</p>
            ) : !state ? (
              <p role="status" className="p-3 text-sm text-gray-500">読込中…</p>
            ) : operations.length === 0 ? (
              <p className="p-3 text-sm text-gray-600">操作はまだありません。この画面での変更が、ここに表示されます。</p>
            ) : (
              <ol>
                {operations.map((op, i) => row(op.id, <OperationRow op={op} current={i === now} />, i === now, op.undone))}
                {row(null, '最初の状態（一覧の最も古い操作の前）', now === -1, false)}
              </ol>
            )}
          </div>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

/** 図から削除した項目。図には並べる場所が無いので、ここから復元する */
function DeletedOnCanvas({ projectId, models, treeId, onRestored }: { projectId: string; models: string[]; treeId?: string; onRestored: () => Promise<void> }) {
  const [items, setItems] = useState<DeletedItem[] | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const kinds = models.join(',');
  useEffect(() => {
    deletedItemsApi.list(projectId, kinds.split(','), treeId).then(setItems, (error) => setFailed(error instanceof Error ? error.message : '取得できませんでした'));
  }, [projectId, kinds, treeId]);
  if (failed) return <p role="alert" className="p-3 text-sm text-red-700">{failed}</p>;
  if (!items) return <p role="status" className="p-3 text-sm text-gray-500">読込中…</p>;
  if (items.length === 0) return <p className="p-3 text-sm text-gray-600">削除済みの項目はありません。</p>;
  return (
    <ul className="divide-y divide-gray-100">
      {items.map((item) => (
        <li key={`${item.model}:${item.id}`} className="px-2 py-1.5">
          <DeletedRow projectId={projectId} item={item} onRestored={onRestored} />
        </li>
      ))}
    </ul>
  );
}

function OperationRow({ op, current }: { op: Operation; current: boolean }) {
  return (
    <>
      <span className={cn('block break-words', op.undone && 'line-through decoration-gray-300')}>{op.label}</span>
      <span className="mt-0.5 flex flex-wrap items-center gap-x-1.5 text-xs text-gray-500">
        <span className="tabular-nums">{time(op.createdAt)}</span>
        <span>{op.mine ? '自分' : op.userName}</span>
        {op.viaApi && <span className="rounded bg-violet-50 px-1 text-violet-700">API・AI</span>}
        {op.undone && <span>取消済み</span>}
        {current && <span className="font-medium text-blue-700">現在</span>}
      </span>
    </>
  );
}
