'use client';

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { onBeforeRestore } from '@/lib/operation-history';
import { getTableWidths, noTableWidths, saveTableWidths, subscribeTableWidths, type TableWidths } from '@/lib/table-widths';

type Sizing = Record<string, number>;

/** 幅の操作を自前で持つ表（TanStack Table）のための、覚えておく列の幅。動かし終えたら保存する。 */
export function useTableWidthState(tableId: string) {
  const saved = useSyncExternalStore(
    subscribeTableWidths,
    useCallback(() => getTableWidths(tableId), [tableId]),
    noTableWidths,
  );
  const [draft, setDraft] = useState<TableWidths | null>(null);
  const latest = useRef<TableWidths>(saved);
  latest.current = draft ?? saved;
  const timer = useRef<ReturnType<typeof setTimeout>>();

  const change = useCallback(
    (update: Sizing | ((now: Sizing) => Sizing)) => {
      latest.current = typeof update === 'function' ? update({ ...latest.current }) : update;
      setDraft(latest.current);
      clearTimeout(timer.current);
      timer.current = setTimeout(() => saveNow.current(), 400);
    },
    [],
  );
  const saveNow = useRef(() => {});
  saveNow.current = () => {
    if (timer.current === undefined) return;
    clearTimeout(timer.current);
    timer.current = undefined;
    saveTableWidths(tableId, latest.current);
    setDraft(null);
  };
  useEffect(() => {
    // 動かしてすぐに読み込み直しても、⌘Z を押しても、変えた幅を先に残す
    const flush = () => saveNow.current();
    window.addEventListener('pagehide', flush);
    const off = onBeforeRestore(flush);
    return () => {
      window.removeEventListener('pagehide', flush);
      off();
    };
  }, []);
  return [draft ?? saved, change] as const;
}
