import { useCallback, useEffect, useRef, useState } from 'react';
import { onBeforeRestore } from '@/lib/operation-history';

export type AutoSaveStatus = 'idle' | 'saving' | 'saved' | 'error';

/**
 * 入力が止まって 800ms 後に保存する。保存に失敗したら 'error' にし、
 * retry か次の入力でもう一度送る。待っている間に画面を離れた場合と、操作を戻す前は、その時点で保存する。
 * onSave は再レンダーで変わらない関数を渡すこと。
 */
export function useAutoSave({
  value,
  saved,
  canSave,
  onSave,
}: {
  value: string;
  /** 開いた時点の保存済みの値。 */
  saved: string;
  /** false の間は保存しない（権限なし・入力途中の不正な値）。 */
  canSave: boolean;
  onSave: (value: string) => Promise<void>;
}): { status: AutoSaveStatus; retry: () => void } {
  const [status, setStatus] = useState<AutoSaveStatus>('idle');
  const [attempt, setAttempt] = useState(0);
  // 直近に保存依頼した値（多重保存の抑止）。
  const lastSent = useRef(saved);
  // まだ送っていない入力を、待たずに送る。
  const unsent = useRef<(() => void) | null>(null);

  useEffect(() => {
    unsent.current = null;
    if (!canSave || value === lastSent.current) {
      setStatus((s) => (canSave && s === 'saved' ? s : 'idle'));
      return;
    }
    // この後に入力が変わったら、結果の表示は新しい保存に任せる。
    let superseded = false;
    setStatus('saving');
    const send = async () => {
      clearTimeout(timer);
      unsent.current = null;
      const previous = lastSent.current;
      lastSent.current = value;
      try {
        await onSave(value);
        if (!superseded) setStatus('saved');
      } catch {
        if (lastSent.current === value) lastSent.current = previous;
        if (!superseded) setStatus('error');
      }
    };
    const timer = setTimeout(send, 800);
    unsent.current = () => void send();
    return () => {
      superseded = true;
      clearTimeout(timer);
    };
  }, [value, canSave, onSave, attempt]);

  useEffect(() => {
    const flush = () => unsent.current?.();
    const off = onBeforeRestore(flush);
    return () => {
      off();
      flush();
    };
  }, []);

  const retry = useCallback(() => setAttempt((n) => n + 1), []);
  return { status, retry };
}
