'use client';

import { usePageHistory } from '@/components/history/page-history';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { applyCharterPatch, RESOURCE_FIELDS, type CharterTable } from '@/lib/charter-details';
import { CHARTER_LISTS } from '@/lib/charter-lists';
import { charterApi, type ProjectCharter, type ProjectCharterInput } from '@/lib/pmbok';
import { listStakeholders, type Stakeholder } from '@/lib/stakeholders';

type RowChange = { id: string } & Record<string, unknown>;

/** 保存待ちの1件。key が同じ入力は、新しいほうだけを送る。 */
interface Entry {
  patch: ProjectCharterInput;
  revertOnError?: boolean;
  /** 表の1セルの変更か、1行の削除。ほかの変更とまとめて送る。 */
  cell?: { table: CharterTable; change: RowChange };
  /** 表の、どの行への変更か（行を消すことと、その行の入力は、新しいほうだけが残る）。 */
  row?: string;
}

/** 表の変更を、行ごとにまとめて1つの保存内容にする。 */
function tablePatch(cells: NonNullable<Entry['cell']>[]): ProjectCharterInput {
  const rowsOf = (table: CharterTable) => {
    const rows = new Map<string, RowChange>();
    for (const { change } of cells.filter((cell) => cell.table === table)) {
      rows.set(change.id, { ...rows.get(change.id), ...change });
    }
    return Array.from(rows.values());
  };
  const goals = rowsOf('goals');
  const criteria = rowsOf('criteria');
  const scope = rowsOf('scope');
  const resources = RESOURCE_FIELDS.flatMap(({ key }) => {
    const rows = rowsOf(key);
    return rows.length ? [[key, { rows }]] : [];
  });
  const lists = CHARTER_LISTS.flatMap(({ key }) => {
    const rows = rowsOf(key);
    return rows.length ? [[key, rows]] : [];
  });
  return {
    details: {
      ...(goals.length ? { purpose: { goals } } : {}),
      ...(criteria.length ? { success: { criteria } } : {}),
      ...(scope.length ? { scope: { items: scope } } : {}),
      ...(resources.length ? { resources: Object.fromEntries(resources) } : {}),
      ...(lists.length ? { lists: Object.fromEntries(lists) } : {}),
    },
  };
}

export interface SaveOptions {
  /** 失敗したら入力を残さず、保存されている値に戻す（選ぶだけの欄に使う）。 */
  revertOnError?: boolean;
}

const messageOf = (e: unknown) => {
  // fetch は、つながらないときに英語の TypeError を投げる。
  if (e instanceof TypeError) return '通信できませんでした';
  return e instanceof Error ? e.message : '保存に失敗しました';
};

/**
 * 「背景・目的」ページの読み込みと自動保存。
 *
 *  - 変えた項目だけを、1件ずつ順番に送る（後から送った古い内容で上書きしないため）。
 *    表のセルは、たまっている分をまとめて1回で送る（貼り付けで何十回も送らないため）。
 *  - 送る前・送信中・失敗した入力も画面に重ねて見せる。失敗した文章は消さず、
 *    次の保存か「もう一度保存」で送り直す。
 *  - 保存できていない入力があるときは、ページを閉じる前に確かめる。
 */
export function useBackgroundData(projectId: string) {
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [savedCharter, setSavedCharter] = useState<ProjectCharter | null>(null);
  const [stakeholders, setStakeholders] = useState<Stakeholder[]>([]);
  const [stakeholderError, setStakeholderError] = useState<string | null>(null);

  // 送信の処理は ref を正とし、画面用に写しを state に持つ。
  const queue = useRef(new Map<string, Entry>());
  const running = useRef(false);
  const [unsaved, setUnsaved] = useState<Entry[]>([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async (isCurrent: () => boolean = () => true) => {
    const [charter, people] = await Promise.allSettled([
      charterApi.get(projectId),
      listStakeholders(projectId),
    ]);
    if (!isCurrent()) return;
    if (charter.status === 'fulfilled') setSavedCharter(charter.value);
    else setLoadError(messageOf(charter.reason));
    if (people.status === 'fulfilled') setStakeholders(people.value);
    else setStakeholderError(messageOf(people.reason));
    setLoading(false);
  }, [projectId]);
  useEffect(() => {
    let cancelled = false;
    void load(() => !cancelled);
    return () => {
      cancelled = true;
    };
  }, [load]);
  usePageHistory({ refresh: load });

  const flush = useCallback(async () => {
    if (running.current) return;
    running.current = true;
    setSaving(true);
    setError(null);
    const tried = new Set<Entry>();
    for (;;) {
      const waiting = Array.from(queue.current).filter(([, entry]) => !tried.has(entry));
      if (waiting.length === 0) break;
      const batch = waiting[0][1].cell ? waiting.filter(([, entry]) => entry.cell) : waiting.slice(0, 1);
      batch.forEach(([, entry]) => tried.add(entry));
      const cells = batch.flatMap(([, entry]) => entry.cell ?? []);
      let failed = false;
      try {
        setSavedCharter(await charterApi.upsert(projectId, cells.length ? tablePatch(cells) : batch[0][1].patch));
      } catch (e) {
        setError(messageOf(e));
        failed = true;
      }
      for (const [key, entry] of batch) {
        // 送っている間に同じ項目が直されていたら、新しいほうを残す。
        if ((!failed || entry.revertOnError) && queue.current.get(key) === entry) queue.current.delete(key);
      }
      setUnsaved(Array.from(queue.current.values()));
    }
    running.current = false;
    setSaving(false);
  }, [projectId]);

  const enqueue = useCallback(
    (entries: [string, Entry][]) => {
      for (const [key, entry] of entries) {
        // 同じ項目の古い入力は送らない。行を消すことと、その行の入力は、あとのほうだけを残す。
        for (const [oldKey, old] of Array.from(queue.current)) {
          const replaced = !!entry.row && old.row === entry.row && (oldKey === entry.row || key === entry.row);
          if (oldKey === key || replaced) queue.current.delete(oldKey);
        }
        queue.current.set(key, entry);
      }
      setUnsaved(Array.from(queue.current.values()));
      void flush();
    },
    [flush],
  );

  const saveCharter = useCallback(
    (key: string, patch: ProjectCharterInput, options: SaveOptions = {}) =>
      enqueue([[key, { patch, ...options }]]),
    [enqueue],
  );

  /** 表の変更。行ごとに、変えた列だけを渡す（何行でも1回で送る）。 */
  const saveRows = useCallback(
    (table: CharterTable, changes: RowChange[]) =>
      enqueue(
        changes.flatMap(({ id, ...values }) =>
          Object.entries(values).map(([column, value]): [string, Entry] => {
            const cell = { table, change: { id, [column]: value } };
            return [`${table}/${id}/${column}`, { cell, row: `${table}/${id}`, patch: tablePatch([cell]) }];
          }),
        ),
      ),
    [enqueue],
  );

  const deleteRows = useCallback(
    (table: CharterTable, ids: string[]) =>
      enqueue(
        ids.map((id): [string, Entry] => {
          const cell = { table, change: { id, deleted: true } };
          return [`${table}/${id}`, { cell, row: `${table}/${id}`, patch: tablePatch([cell]) }];
        }),
      ),
    [enqueue],
  );

  useEffect(() => {
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      // 書きかけの欄から離れたことにして保存を始める。
      (document.activeElement as HTMLElement | null)?.blur?.();
      if (queue.current.size === 0) return;
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, []);

  const charter = useMemo(
    () => unsaved.reduce((now, entry) => applyCharterPatch(now, entry.patch), savedCharter),
    [savedCharter, unsaved],
  );

  return {
    loading,
    loadError,
    charter,
    stakeholders,
    stakeholderError,
    saving,
    error,
    unsavedCount: unsaved.length,
    retry: () => void flush(),
    saveCharter,
    saveRows,
    deleteRows,
  };
}
