'use client';

import { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type PointerEvent } from 'react';
import { createPortal } from 'react-dom';
import {
  addPageBar,
  addPageTable,
  getCellText,
  getPageTables,
  hasPageBar,
  saveCellText,
  subscribeCellText,
  type CellText,
} from '@/lib/cell-text';
import { cn } from '@/lib/utils';

const REST_MS = 250;
const GAP = 6;
const TIP_WIDTH = 480;

const CHOICES: { mode: CellText; label: string; title: string }[] = [
  { mode: 'file', label: '元のまま', title: 'Excelファイルで設定された表示方法' },
  { mode: 'line', label: '1行', title: '1行で省略。マウスを重ねると全文を表示' },
  { mode: 'wrap', label: '折り返し', title: '折り返して全文を表示' },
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

const NO_TABLES: ReturnType<typeof getPageTables> = [];
const never = () => false;

function TextButtons({ mode, options, onPick }: { mode: CellText; options: readonly CellText[]; onPick: (mode: CellText) => void }) {
  return (
    <span className="inline-flex shrink-0 overflow-hidden rounded border border-gray-300 bg-white">
      {CHOICES.filter((item) => options.includes(item.mode)).map((item) => (
        <button
          key={item.mode}
          type="button"
          title={item.title}
          aria-pressed={mode === item.mode}
          onClick={() => onPick(item.mode)}
          className={cn('whitespace-nowrap px-2 py-0.5', mode === item.mode ? 'bg-blue-50 font-medium text-blue-700' : 'hover:bg-gray-50')}
        >
          {item.label}
        </button>
      ))}
    </span>
  );
}

/** 表の上に置く切り替え。ページの上の帯があるときは、そちらに任せて何も出さない（モーダルの中の表は、その場に出す）。 */
function TextChoice({ tableId, mode, initial, options }: { tableId: string; mode: CellText; initial: CellText; options: readonly CellText[] }) {
  const mark = useRef<HTMLSpanElement>(null);
  const bar = useSyncExternalStore(subscribeCellText, hasPageBar, never);
  const [inPage, setInPage] = useState(false);
  useLayoutEffect(() => setInPage(!options.includes('file') && !mark.current?.closest('[role=dialog]')), [options]);
  const inBar = bar && inPage;
  useLayoutEffect(() => (inBar ? addPageTable({ tableId, initial }) : undefined), [inBar, tableId, initial]);
  return (
    <>
      <span ref={mark} hidden />
      {!inBar && (
        <div role="group" aria-label="長い文字列の表示方法" className="flex items-center gap-1.5 px-3 py-1 text-xs text-gray-600 print:hidden">
          <span aria-hidden="true">長い文字列</span>
          <TextButtons mode={mode} options={options} onPick={(next) => saveCellText(tableId, next)} />
        </div>
      )}
    </>
  );
}

/**
 * ページの上の帯に置く切り替え。そのページの表すべてに効く。表が無ければ何も出さない。
 * 前に1つの表だけで選んだ「1行」が残っていると、切り替えの表示と食い違うので、文字の隠れない折り返しにそろえる。
 */
export function PageTextChoice() {
  useLayoutEffect(addPageBar, []);
  const tables = useSyncExternalStore(subscribeCellText, getPageTables, () => NO_TABLES);
  const saved = useSyncExternalStore(subscribeCellText, () => (tables[0] ? getCellText(tables[0].tableId) : null), () => null);
  useEffect(() => {
    const wrapped = tables.some(({ tableId, initial }) => (getCellText(tableId) ?? initial) === 'wrap');
    if (wrapped) tables.forEach(({ tableId }) => getCellText(tableId) === 'line' && saveCellText(tableId, 'wrap'));
  }, [tables]);
  if (tables.length === 0) return null;
  return (
    <div role="group" aria-label="長い文字列の表示方法" title="長い文字列の表示方法" className="hidden text-xs text-gray-600 md:block print:hidden">
      <TextButtons
        mode={saved ?? tables[0].initial}
        options={LINE_OR_WRAP}
        onPick={(mode) => tables.forEach(({ tableId }) => saveCellText(tableId, mode))}
      />
    </div>
  );
}

const LINE_OR_WRAP: CellText[] = ['line', 'wrap'];

/**
 * 表の長い文字を「1行で切る」か「折り返す」かを選べるようにする。
 * choice を表の上に置き、tableProps を <table> に渡し、tip をどこかに置く。
 */
export function useCellText(
  tableId: string,
  { initial = 'wrap', options = LINE_OR_WRAP }: { initial?: CellText; options?: CellText[] } = {},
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

  return {
    mode,
    choice: <TextChoice tableId={tableId} mode={mode} initial={initial} options={options} />,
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
