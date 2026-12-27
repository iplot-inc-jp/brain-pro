'use client';

import { useRef } from 'react';

/**
 * 表の絞り込み。Excel と同じように、選び直したとき（applyKey が変わったとき）にだけ当て直す。
 * それまでは、直して条件から外れた行と、いま足した行も見せておく（書いたとたんに行が消えないように）。
 * 読み直した内容にも当て直したいときは、読み直した回数を applyKey に入れる。
 */
export function useKeptFilter<T extends { id: string }>(items: readonly T[], matches: (item: T) => boolean, applyKey: string): T[] {
  const applied = useRef<{ key: string; hidden: Set<string> } | null>(null);
  if (applied.current?.key !== applyKey) {
    applied.current = { key: applyKey, hidden: new Set(items.filter((item) => !matches(item)).map((item) => item.id)) };
  }
  const { hidden } = applied.current;
  return items.filter((item) => !hidden.has(item.id));
}
