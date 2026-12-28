'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

/** 選んだあと、この間は送っても変えない */
const HOLD_MS = 1000;

/** 長いページの、いま見ている区画（要素の id）。choose は、メニューで選んだ区画を先に示す。 */
export function useSectionInView(ids: readonly string[]): [string | null, (id: string) => void] {
  const key = ids.join(',');
  const [current, setCurrent] = useState<string | null>(null);
  const heldUntil = useRef(0);
  useEffect(() => {
    if (!key) return setCurrent(null);
    const find = () => {
      if (Date.now() < heldUntil.current) return;
      const sections = key.split(',').flatMap((id) => document.getElementById(id) ?? []);
      // 画面の上から4分の1までに頭が来ている、いちばん下の区画
      const passed = sections.filter((el) => el.getBoundingClientRect().top <= window.innerHeight / 4);
      setCurrent((passed[passed.length - 1] ?? sections[0])?.id ?? null);
    };
    find();
    window.addEventListener('scroll', find, { passive: true, capture: true });
    // 読み込みが終わって、区画が出たとき
    const grown = new ResizeObserver(find);
    grown.observe(document.body);
    return () => {
      window.removeEventListener('scroll', find, { capture: true });
      grown.disconnect();
    };
  }, [key]);
  const choose = useCallback((id: string) => {
    heldUntil.current = Date.now() + HOLD_MS;
    setCurrent(id);
  }, []);
  return [current, choose];
}
