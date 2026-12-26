'use client';

import { useCallback, useEffect, useState } from 'react';
import { Maximize2, Minimize2 } from 'lucide-react';
import { cn } from '@/lib/utils';

const KEY = 'dialog-expanded';

/** ダイアログを画面いっぱいに広げているときのクラス。 */
export const EXPANDED_CLASS =
  '!h-[calc(100dvh-1rem)] !max-h-none !w-[calc(100vw-1rem)] !max-w-none sm:!h-[calc(100dvh-2.5rem)] sm:!w-[calc(100vw-2.5rem)]';

/** 広げたかどうか。どのダイアログでも共通に覚えておく。 */
export function useExpanded(enabled: boolean) {
  const [on, setOn] = useState(false);
  useEffect(() => {
    if (enabled) setOn(window.localStorage.getItem(KEY) === '1');
  }, [enabled]);
  const toggle = useCallback(() => {
    setOn((now) => {
      window.localStorage.setItem(KEY, now ? '0' : '1');
      return !now;
    });
  }, []);
  return { on: enabled && on, toggle };
}

export function ExpandButton({ on, toggle, className }: { on: boolean; toggle: () => void; className?: string }) {
  const Icon = on ? Minimize2 : Maximize2;
  const label = on ? '元の大きさに戻す' : '画面いっぱいに広げる';
  return (
    <button type="button" onClick={toggle} aria-label={label} title={label} className={cn('hidden rounded p-1 sm:block', className)}>
      <Icon className="h-4 w-4" aria-hidden="true" />
    </button>
  );
}
