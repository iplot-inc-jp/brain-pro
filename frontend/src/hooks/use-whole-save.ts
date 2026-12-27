import { useCallback, useEffect, useRef, useState } from 'react';
import { onBeforeRestore } from '@/lib/operation-history';

export type WholeSaveStatus = 'idle' | 'saving' | 'saved' | 'error';

/**
 * 表など、画面の中身を丸ごと送る保存。変えるたびに changed() を呼ぶと、手が止まって delay ms 後に1回だけ送る。
 * 送っている間に変わったら、終わってからもう一度送る。画面を離れるときと、操作を戻す前は、待たずに送る。
 */
export function useWholeSave(save: () => Promise<unknown>, delay = 800) {
  const [status, setStatus] = useState<WholeSaveStatus>('idle');
  const latest = useRef(save);
  latest.current = save;
  const timer = useRef<ReturnType<typeof setTimeout>>();
  const unsent = useRef(false);
  const sending = useRef(false);

  const flush = useCallback(async () => {
    clearTimeout(timer.current);
    if (sending.current) return;
    sending.current = true;
    while (unsent.current) {
      unsent.current = false;
      try {
        await latest.current();
        setStatus(unsent.current ? 'saving' : 'saved');
      } catch (error) {
        console.error('保存できませんでした:', error);
        unsent.current = true;
        setStatus('error');
        break;
      }
    }
    sending.current = false;
  }, []);

  const changed = useCallback(() => {
    unsent.current = true;
    setStatus('saving');
    clearTimeout(timer.current);
    timer.current = setTimeout(() => void flush(), delay);
  }, [flush, delay]);

  useEffect(() => {
    const send = () => void flush();
    const off = onBeforeRestore(send);
    return () => {
      off();
      send();
    };
  }, [flush]);

  return { status, changed, retry: flush };
}
