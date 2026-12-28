'use client';

import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';

/** 表を入れている枠の内側の幅。まだ分からないときは 0 */
export function useRoomWidth(table: RefObject<HTMLElement>): number {
  const [room, setRoom] = useState(0);
  const watched = useRef<{ box: HTMLElement | null; stop: () => void }>({ box: null, stop: () => {} });
  // 表があとから出る画面もあるので、描くたびに枠が変わったかを見る
  useLayoutEffect(() => {
    const box = table.current?.parentElement ?? null;
    if (box === watched.current.box) return;
    watched.current.stop();
    watched.current = { box, stop: () => {} };
    if (!box) return;
    const measure = () => {
      const { paddingLeft, paddingRight } = getComputedStyle(box);
      setRoom(Math.max(0, box.clientWidth - (parseFloat(paddingLeft) || 0) - (parseFloat(paddingRight) || 0)));
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(box);
    watched.current.stop = () => observer.disconnect();
  });
  useEffect(
    () => () => {
      watched.current.stop();
      watched.current = { box: null, stop: () => {} };
    },
    [],
  );
  return room;
}
