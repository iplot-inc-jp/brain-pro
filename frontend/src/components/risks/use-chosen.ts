'use client';

import { useState } from 'react';

/** 候補の中から選び、1件ずつ処理する。失敗したものは選んだまま残す。 */
export function useChosen<T>() {
  const [items, setItems] = useState<T[]>([]);
  const [chosen, setChosen] = useState<ReadonlySet<T>>(new Set());
  const [saving, setSaving] = useState(false);

  return {
    items,
    chosen,
    saving,
    /** 候補を入れ替え、すべて選んだ状態にする */
    show: (next: T[]) => {
      setItems(next);
      setChosen(new Set(next));
    },
    /** 1件足して、選んだ状態にする */
    add: (item: T) => {
      setItems([...items, item]);
      setChosen(new Set(Array.from(chosen).concat(item)));
    },
    toggle: (item: T, on: boolean) => {
      const next = new Set(chosen);
      if (on) next.add(item);
      else next.delete(item);
      setChosen(next);
    },
    /** 選んだものを順に処理し、できた件数とできなかった件数を返す */
    save: async (run: (item: T, done: number) => Promise<unknown>) => {
      setSaving(true);
      const done = new Set<T>();
      for (const item of items.filter((i) => chosen.has(i))) {
        try {
          await run(item, done.size);
          done.add(item);
        } catch {
          // できなかった候補は残し、呼び出し側でまとめて知らせる
        }
      }
      setItems(items.filter((i) => !done.has(i)));
      setChosen(new Set(Array.from(chosen).filter((i) => !done.has(i))));
      setSaving(false);
      return { done: done.size, failed: chosen.size - done.size };
    },
  };
}
