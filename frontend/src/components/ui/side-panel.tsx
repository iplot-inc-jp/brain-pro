'use client';

import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import { PanelResizer } from './panel-resizer';

/** 本文の右を空ける幅。ページの枠（dashboard/layout.tsx）が読む */
const ROOM = '--side-panel';

export const PANEL_FIELD =
  'mt-1 h-9 w-full rounded-md border border-gray-300 bg-white px-2.5 text-sm font-normal text-gray-900 placeholder:text-gray-400 focus:border-primary focus:outline-none focus:ring-1 focus:ring-primary';

/** 画面の右側に開くパネル。開いている間は、その分だけ本文を狭めて、表が隠れないようにする。 */
export function SidePanel({ label, onClose, children }: { label: string; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLElement>(null);
  const close = useRef(onClose);
  close.current = onClose;

  useLayoutEffect(() => {
    const panel = ref.current!;
    const root = document.documentElement;
    const fit = () => root.style.setProperty(ROOM, `${panel.offsetWidth}px`);
    fit();
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(fit);
    observer?.observe(panel);
    return () => {
      observer?.disconnect();
      root.style.removeProperty(ROOM);
    };
  }, []);

  useEffect(() => {
    if (!ref.current?.contains(document.activeElement)) ref.current?.focus({ preventScroll: true });
    const onKeyDown = (e: KeyboardEvent) => {
      // 変換を取り消す Esc では閉じない。上に別の画面が開いていれば、そちらに任せる
      if (e.key !== 'Escape' || e.isComposing || document.querySelector('[role=dialog]:not([data-side-panel])')) return;
      close.current();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  return createPortal(
    <aside
      ref={ref}
      role="dialog"
      data-side-panel
      aria-label={label}
      tabIndex={-1}
      className="fixed inset-y-0 right-0 z-[60] flex w-[max(var(--panel-w,20rem),19rem)] max-w-full flex-col border-l border-gray-200 bg-white pb-[var(--safe-bottom)] pt-[var(--safe-top)] shadow-xl outline-none"
    >
      <PanelResizer />
      <div className="flex shrink-0 items-center gap-2 border-b border-gray-200 px-4 py-2">
        <h2 className="min-w-0 flex-1 truncate text-sm font-semibold text-gray-900">{label}</h2>
        <button type="button" onClick={onClose} aria-label="閉じる" title="閉じる（Esc）" className="rounded p-1 text-gray-500 hover:bg-gray-100 hover:text-gray-900">
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3">{children}</div>
    </aside>,
    document.body,
  );
}

/**
 * パネルの中の、文字の欄。離れたとき・Enter・別のセルへ移ったとき・閉じたときに保存する。Esc では保存しない。
 * typed は、セルで打ち始めた文字。
 */
export function PanelText({ label, value, typed, placeholder, onSave }: { label: string; value: string; typed?: string; placeholder?: string; onSave: (text: string) => void }) {
  const [draft, setDraft] = useState<string | null>(typed || null);
  // 別の選び方で値が変わったら、書きかけは捨てる
  const [seen, setSeen] = useState(value);
  if (seen !== value) {
    setSeen(value);
    setDraft(null);
  }
  const commit = useRef(() => {});
  commit.current = () => {
    if (draft === null) return;
    setDraft(null);
    if (draft.trim() !== value) onSave(draft.trim());
  };
  useEffect(() => () => commit.current(), []);
  return (
    <label className="block text-xs font-medium text-gray-600">
      {label}
      <input
        autoFocus={!!typed}
        value={draft ?? value}
        placeholder={placeholder}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={() => commit.current()}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return;
          if (e.key === 'Enter') commit.current();
          if (e.key !== 'Escape') return;
          commit.current = () => {};
          setDraft(null);
        }}
        className={PANEL_FIELD}
      />
    </label>
  );
}
