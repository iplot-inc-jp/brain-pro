'use client';

import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type PointerEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { getCellText, saveCellText, subscribeCellText, type CellText } from '@/lib/cell-text';
import { cn } from '@/lib/utils';

const REST_MS = 250;
const GAP = 6;
const TIP_WIDTH = 480;

const CHOICES: { mode: CellText; label: string; title: string }[] = [
  { mode: 'file', label: '元のまま', title: 'Excelのファイルで決めてある見せ方' },
  { mode: 'line', label: '1行', title: '1行で切る。マウスを乗せると全文が出る' },
  { mode: 'wrap', label: '折り返す', title: '折り返して、最後まで見せる' },
];

/** 中身が枠に入りきらず、見えていない部分があるか */
function isCut(el: Element): boolean {
  if (el.clientWidth === 0) return false;
  if (el.scrollWidth <= el.clientWidth + 1 && el.scrollHeight <= el.clientHeight + 1) return false;
  return el.matches('input,textarea') || getComputedStyle(el).overflow !== 'visible';
}

/** その欄の全文。画面では1行につめていても、もとの改行と、まとまりごとの改行を残す */
function fullText(root: Element): string {
  let text = '';
  const newLine = () => {
    if (text && !text.endsWith('\n')) text += '\n';
  };
  const walk = (node: Node) => {
    if (node.nodeType === Node.TEXT_NODE) {
      text += node.textContent ?? '';
      return;
    }
    if (!(node instanceof HTMLElement)) return;
    const block = node !== root && !/^(inline|contents|none)/.test(getComputedStyle(node).display);
    if (block) newLine();
    if (node instanceof HTMLTextAreaElement || node instanceof HTMLInputElement) {
      if (!['checkbox', 'radio', 'file', 'hidden'].includes((node as HTMLInputElement).type)) text += node.value;
    } else if (node instanceof HTMLSelectElement) text += node.selectedOptions[0]?.text ?? '';
    else node.childNodes.forEach(walk);
    if (block) newLine();
  };
  walk(root);
  return text.trim();
}

function cutTextOf(cell: Element, at: Element): string | null {
  const field = at.closest('input,textarea');
  if (field) return isCut(field) ? fullText(field) || null : null;
  const cut = [cell, ...Array.from(cell.querySelectorAll('*'))].some((el) => isCut(el));
  return cut ? fullText(cell) || null : null;
}

interface Tip {
  text: string;
  left: number;
  top?: number;
  bottom?: number;
}

/**
 * 表の長い文字を「1行で切る」か「折り返す」かを選べるようにする。
 * choice を表の上に置き、tableProps を <table> に渡し、tip をどこかに置く。
 */
export function useCellText(
  tableId: string,
  { initial = 'wrap', options = ['line', 'wrap'] }: { initial?: CellText; options?: CellText[] } = {},
) {
  const saved = useSyncExternalStore(
    subscribeCellText,
    useCallback(() => getCellText(tableId), [tableId]),
    () => null,
  );
  const mode = saved && options.includes(saved) ? saved : initial;
  const [tip, setTip] = useState<Tip | null>(null);
  const waiting = useRef<{ cell: Element; timer: number } | null>(null);

  const hide = useCallback(() => {
    if (waiting.current) window.clearTimeout(waiting.current.timer);
    waiting.current = null;
    setTip(null);
  }, []);
  useEffect(() => hide, [hide]);
  useEffect(() => {
    if (!tip) return;
    const events = ['scroll', 'pointerdown', 'keydown'] as const;
    events.forEach((name) => window.addEventListener(name, hide, true));
    return () => events.forEach((name) => window.removeEventListener(name, hide, true));
  }, [tip, hide]);

  const onPointerOver = (e: PointerEvent<HTMLTableElement>) => {
    const at = e.target as Element;
    const cell = at.closest('td,th');
    if (!cell || cell.closest('table') !== e.currentTarget) return hide();
    if (waiting.current?.cell === cell || e.buttons > 0) return;
    hide();
    const timer = window.setTimeout(() => {
      const text = cutTextOf(cell, at);
      if (!text) return;
      const box = cell.getBoundingClientRect();
      const below = window.innerHeight - box.bottom;
      setTip({
        text,
        left: Math.max(GAP, Math.min(box.left, window.innerWidth - TIP_WIDTH - GAP)),
        ...(below >= box.top || below > 240 ? { top: box.bottom + GAP } : { bottom: window.innerHeight - box.top + GAP }),
      });
    }, REST_MS);
    waiting.current = { cell, timer };
  };

  const choice: ReactNode = (
    <div role="group" aria-label="長い文字の見せ方" className="flex items-center gap-1.5 px-3 py-1 text-xs text-gray-600 print:hidden">
      <span aria-hidden="true">長い文字</span>
      <span className="inline-flex overflow-hidden rounded border border-gray-300 bg-white">
        {CHOICES.filter((item) => options.includes(item.mode)).map((item) => (
          <button
            key={item.mode}
            type="button"
            title={item.title}
            aria-pressed={mode === item.mode}
            onClick={() => saveCellText(tableId, item.mode)}
            className={cn('px-2 py-0.5', mode === item.mode ? 'bg-blue-50 font-medium text-blue-700' : 'hover:bg-gray-50')}
          >
            {item.label}
          </button>
        ))}
      </span>
    </div>
  );

  return {
    mode,
    choice,
    tableProps: { 'data-text': mode, onPointerOver, onPointerLeave: hide },
    tip:
      tip &&
      createPortal(
        <div
          role="tooltip"
          className="pointer-events-none fixed z-[200] max-h-[60vh] overflow-hidden whitespace-pre-wrap break-words rounded-md border border-gray-300 bg-white px-3 py-2 text-sm leading-relaxed text-gray-900 shadow-lg"
          style={{ left: tip.left, top: tip.top, bottom: tip.bottom, maxWidth: `min(${TIP_WIDTH}px, calc(100vw - ${GAP * 2}px))` }}
        >
          {tip.text}
        </div>,
        document.body,
      ),
  };
}
