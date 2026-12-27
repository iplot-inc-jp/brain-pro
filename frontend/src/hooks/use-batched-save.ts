import { useCallback, useEffect, useRef } from 'react';
import { onBeforeRestore } from '@/lib/operation-history';

/**
 * 図の位置やサイズの変更を id ごとにためて、操作が止まって delay ms 後にまとめて保存する。
 * 待っている間に画面を離れた場合と、操作を戻す前は、その時点で保存する。
 */
export function useBatchedSave<T extends object>(
  save: (items: Map<string, T>) => void,
  delay = 600,
): {
  /** 変更を足す（同じ id の前の変更に重ねる） */
  add: (id: string, change: T) => void;
  /** 削除したものなど、保存しなくてよくなった変更を捨てる */
  discard: (id: string) => void;
} {
  const pending = useRef(new Map<string, T>());
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const latestSave = useRef(save);
  latestSave.current = save;

  const flush = useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    if (pending.current.size === 0) return;
    const items = pending.current;
    pending.current = new Map();
    latestSave.current(items);
  }, []);

  useEffect(() => {
    const off = onBeforeRestore(flush);
    return () => {
      off();
      flush();
    };
  }, [flush]);

  const add = useCallback(
    (id: string, change: T) => {
      pending.current.set(id, { ...pending.current.get(id), ...change });
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(flush, delay);
    },
    [flush, delay],
  );
  const discard = useCallback((id: string) => void pending.current.delete(id), []);

  return { add, discard };
}
