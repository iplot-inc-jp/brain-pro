'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { isEditableTarget } from '@/components/flow-editor/flow-edit-helpers';

/** 図を囲む枠を画面いっぱいに広げるときのクラス。 */
export const FULL_SCREEN_CLASS = 'fixed inset-0 z-50 bg-white';

/** 図の全画面。Esc で戻る。onResized は大きさが変わったあとに呼ぶ（図の合わせ直し用）。 */
export function useFullScreen(onResized?: () => void) {
  const [on, setOn] = useState(false);
  const toggle = useCallback(() => setOn((v) => !v), []);

  useEffect(() => {
    if (!on) return;
    const onKey = (e: KeyboardEvent) => {
      // ダイアログを閉じる・接続をやめるなど、ほかの操作に使った Esc では戻さない
      if (e.key !== 'Escape' || e.defaultPrevented || isEditableTarget(e.target)) return;
      setOn(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [on]);

  const onResizedRef = useRef(onResized);
  onResizedRef.current = onResized;
  const shownRef = useRef(on);
  useEffect(() => {
    if (shownRef.current === on) return;
    shownRef.current = on;
    const timer = setTimeout(() => onResizedRef.current?.(), 60);
    return () => clearTimeout(timer);
  }, [on]);

  return { on, toggle };
}
