'use client';

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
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
      timer.current = setTimeout(() => {
        timer.current = undefined;
        saveTableWidths(tableId, latest.current);
        setDraft(null);
      }, 400);
    },
    [tableId],
  );
  useEffect(() => {
    // 動かしてすぐに読み込み直しても、変えた幅を残す
    const saveNow = () => {
      if (timer.current !== undefined) saveTableWidths(tableId, latest.current);
    };
    window.addEventListener('pagehide', saveNow);
    return () => window.removeEventListener('pagehide', saveNow);
  }, [tableId]);
  return [draft ?? saved, change] as const;
}
