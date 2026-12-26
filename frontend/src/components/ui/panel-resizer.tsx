'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

const KEY = 'side-panel-width';
const DEFAULT = 320;
const clamp = (w: number) => Math.round(Math.max(280, Math.min(w, window.innerWidth * 0.45)));

/**
 * 右側のパネルの左端に置く、幅を変えるつまみ。親の要素に --panel-w を入れるので、
 * 親は relative（か absolute）にして、幅を `w-[var(--panel-w,20rem)]` にする。幅は全部のパネルで共通に覚える。
 */
export function PanelResizer() {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(DEFAULT);
  const drag = useRef<{ x: number; from: number } | null>(null);
  const save = useCallback((w: number) => {
    setWidth(w);
    localStorage.setItem(KEY, String(w));
  }, []);

  useEffect(() => {
    const saved = Number(localStorage.getItem(KEY));
    if (saved > 0) setWidth(clamp(saved));
  }, []);
  useEffect(() => {
    ref.current?.parentElement?.style.setProperty('--panel-w', `${width}px`);
  }, [width]);
  useEffect(() => {
    const move = (e: PointerEvent) => {
      if (drag.current) save(clamp(drag.current.from + drag.current.x - e.clientX));
    };
    const up = () => {
      drag.current = null;
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
    return () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
    };
  }, [save]);

  return (
    <div
      ref={ref}
      role="separator"
      aria-orientation="vertical"
      aria-label="パネルの幅"
      aria-valuenow={width}
      tabIndex={0}
      title="ドラッグで幅を変える（ダブルクリックで元の幅）"
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        e.preventDefault(); // 文字の選択を始めない
        drag.current = { x: e.clientX, from: width };
      }}
      onDoubleClick={() => save(DEFAULT)}
      onKeyDown={(e) => {
        const step = e.key === 'ArrowLeft' ? 24 : e.key === 'ArrowRight' ? -24 : 0;
        if (!step) return;
        e.preventDefault();
        save(clamp(width + step));
      }}
      className="absolute inset-y-0 left-0 z-10 hidden w-1.5 cursor-col-resize touch-none transition-colors hover:bg-blue-300 focus-visible:bg-blue-400 focus-visible:outline-none lg:block"
    />
  );
}
