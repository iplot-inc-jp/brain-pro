'use client';

import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ChevronLeft, ChevronRight, Maximize2, Minimize2, X } from 'lucide-react';
import { ScreenImageView } from '@/components/screens/screen-image-view';

export interface ViewerImage {
  id: string;
  /** null は、サーバーに保存した画面一覧の画像（ログインの情報を付けて読む） */
  url: string | null;
  title: string;
  /** 画像のまとまり（画面の URL など）。同じまとまりが続くように並べて渡す */
  group?: string;
}

const BUTTON = 'rounded p-1.5 text-white/80 hover:bg-white/10 hover:text-white';
const ARROW = 'absolute top-1/2 z-10 -translate-y-1/2 rounded-full bg-black/50 p-2 text-white hover:bg-black/70';

/**
 * 画面の画像を全画面で見る。← → で前後、Esc か余白のクリックで閉じる。
 * 図（ReactFlow）の中では position:fixed が効かないので body に出す。
 */
export function ImageViewer({
  images,
  index,
  onIndexChange,
  onClose,
}: {
  images: ViewerImage[];
  index: number;
  onIndexChange: (index: number) => void;
  onClose: () => void;
}) {
  const [actualSize, setActualSize] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const count = images.length;
  const go = (step: -1 | 1) => count > 1 && onIndexChange((index + step + count) % count);

  const onKeyRef = useRef<(key: string) => void>(() => {});
  onKeyRef.current = (key) => {
    if (key === 'Escape') onClose();
    else if (key === 'ArrowLeft') go(-1);
    else if (key === 'ArrowRight') go(1);
  };
  useEffect(() => {
    // 開いている間のキーは、後ろの画面（全画面の解除や工程の削除）に渡さない
    const onKey = (e: KeyboardEvent) => {
      e.stopPropagation();
      onKeyRef.current(e.key);
    };
    window.addEventListener('keydown', onKey, true);
    const before = document.activeElement;
    rootRef.current?.focus();
    return () => {
      window.removeEventListener('keydown', onKey, true);
      if (before instanceof HTMLElement) before.focus();
    };
  }, []);

  const image = images[Math.max(0, Math.min(index, count - 1))];
  if (typeof document === 'undefined' || !image) return null;

  return createPortal(
    <div
      ref={rootRef}
      role="dialog"
      aria-modal="true"
      aria-label={image.title}
      tabIndex={-1}
      className="fixed inset-0 z-[100] flex flex-col bg-black/85 outline-none backdrop-blur-sm"
      onClick={(e) => {
        e.stopPropagation();
        onClose();
      }}
    >
      <div className="flex items-center gap-3 px-4 py-3 text-sm text-white" onClick={(e) => e.stopPropagation()}>
        <span className="min-w-0 truncate">{image.title}</span>
        {image.group && <span className="min-w-0 truncate font-mono text-xs text-white/60">{image.group}</span>}
        {count > 1 && (
          <span className="shrink-0 text-white/60">
            {index + 1} / {count}
          </span>
        )}
        <span className="ml-auto flex shrink-0 items-center gap-1">
          <button
            type="button"
            onClick={() => setActualSize((v) => !v)}
            className={`${BUTTON} flex items-center gap-1 text-xs`}
          >
            {actualSize ? <Minimize2 className="h-4 w-4" /> : <Maximize2 className="h-4 w-4" />}
            {actualSize ? '全体を表示' : '原寸で表示'}
          </button>
          <button type="button" onClick={onClose} className={BUTTON} title="閉じる (Esc)" aria-label="閉じる">
            <X className="h-5 w-5" />
          </button>
        </span>
      </div>
      <div className="relative min-h-0 flex-1">
        <div className={actualSize ? 'h-full overflow-auto' : 'flex h-full items-center justify-center px-16 pb-6'}>
          <span className="contents" onClick={(e) => e.stopPropagation()}>
            <ScreenImageView
              key={image.id}
              image={{ id: image.id, url: image.url, caption: image.title }}
              className={
                actualSize
                  ? 'mx-auto min-h-[12rem] min-w-[16rem] max-w-none bg-white'
                  : 'max-h-full min-h-[12rem] min-w-[16rem] max-w-full bg-white object-contain'
              }
            />
          </span>
        </div>
        {count > 1 && (
          <>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                go(-1);
              }}
              className={`${ARROW} left-3`}
              title="前の画像 (←)"
              aria-label="前の画像"
            >
              <ChevronLeft className="h-6 w-6" />
            </button>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                go(1);
              }}
              className={`${ARROW} right-3`}
              title="次の画像 (→)"
              aria-label="次の画像"
            >
              <ChevronRight className="h-6 w-6" />
            </button>
          </>
        )}
      </div>
    </div>,
    document.body,
  );
}
