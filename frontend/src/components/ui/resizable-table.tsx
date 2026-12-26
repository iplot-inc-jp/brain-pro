'use client';

import {
  Children,
  isValidElement,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ClipboardEvent,
  type PointerEvent as ReactPointerEvent,
  type MouseEvent as ReactMouseEvent,
  type TableHTMLAttributes,
} from 'react';
import { parseTsv } from '@/lib/sheet';
import { getTableWidths, noTableWidths, saveTableWidths, subscribeTableWidths } from '@/lib/table-widths';
import { cn } from '@/lib/utils';

const MIN_WIDTH = 48;
/** 境目からこの距離までを「つかめる」とみなす（指のときは広め）。 */
const GRAB = 6;
const GRAB_TOUCH = 14;

interface Column {
  key: string;
  width: number;
}

/** 見出しのセルを、左からの列の順に並べる（結合した見出しは、またがる列ぶん並べる）。 */
function headerCells(table: HTMLTableElement): HTMLTableCellElement[] {
  const byColumn: HTMLTableCellElement[] = [];
  const busyUntil: number[] = [];
  Array.from(table.tHead?.rows ?? []).forEach((row, r) => {
    let at = 0;
    for (const cell of Array.from(row.cells)) {
      while ((busyUntil[at] ?? 0) > r) at++;
      for (let i = 0; i < cell.colSpan; i++, at++) {
        busyUntil[at] = r + cell.rowSpan;
        byColumn[at] = cell;
      }
    }
  });
  return byColumn;
}

/** 列の名前（見出しの文字）。同じ名前が並ぶときは番号を足す。 */
function columnKeys(cells: readonly HTMLTableCellElement[]): string[] {
  const seen = new Map<string, number>();
  return cells.map((cell) => {
    const name = cell?.textContent?.trim() || '-';
    const count = seen.get(name) ?? 0;
    seen.set(name, count + 1);
    return count === 0 ? name : `${name}#${count + 1}`;
  });
}

function setFieldValue(el: HTMLInputElement | HTMLTextAreaElement, value: string) {
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, 'value')?.set?.call(el, value);
  el.dispatchEvent(new Event('input', { bubbles: true }));
}

const TEXT_FIELD = 'textarea:not([disabled]):not([readonly]), input:not([disabled]):not([readonly]):not([type=checkbox]):not([type=radio]):not([type=file])';

/**
 * 列の幅を変えられる表。`<table>` の代わりに置く（中身はそのまま）。
 *
 *  - 見出しの境目をドラッグすると幅が変わる。ダブルクリックで、その列がもとの幅に戻る。
 *    幅はユーザーごとに `tableId` で覚える。
 *  - 書き込める表では、Excel で選んだ範囲を貼ると、右と下のセルの欄に入る。
 */
export function ResizableTable({
  tableId,
  className,
  style,
  children,
  ...props
}: TableHTMLAttributes<HTMLTableElement> & { tableId: string }) {
  const ref = useRef<HTMLTableElement>(null);
  const saved = useSyncExternalStore(
    subscribeTableWidths,
    useCallback(() => getTableWidths(tableId), [tableId]),
    noTableWidths,
  );
  // null のときは、もとの並び方のまま。
  const [columns, setColumns] = useState<Column[] | null>(null);
  const natural = useRef(new Map<string, number>());
  const [wide, setWide] = useState(true);

  // スマホでは縦に積む表がある。そのときは幅を当てない。
  useEffect(() => {
    const check = () => {
      const table = ref.current;
      if (table) setWide(!['block', 'grid', 'flex'].includes(getComputedStyle(table).display));
    };
    check();
    window.addEventListener('resize', check);
    return () => window.removeEventListener('resize', check);
  }, []);

  const measure = (): Column[] => {
    const table = ref.current;
    if (!table) return [];
    const cells = headerCells(table);
    return columnKeys(cells).map((key, i) => ({
      key,
      width: Math.round((cells[i]?.getBoundingClientRect().width ?? 0) / (cells[i]?.colSpan ?? 1)),
    }));
  };

  // 保存した幅を、いま出ている列に当てる。
  useLayoutEffect(() => {
    const table = ref.current;
    if (!table) return;
    const keys = columnKeys(headerCells(table));
    if (!keys.some((key) => saved[key])) {
      if (columns) setColumns(null);
      return;
    }
    if (columns && columns.length === keys.length && columns.every((c, i) => c.key === keys[i] && c.width === (saved[c.key] ?? c.width))) return;
    const now = measure();
    if (!columns) now.forEach((c) => natural.current.set(c.key, c.width));
    const known = new Map(columns?.map((c) => [c.key, c.width]));
    setColumns(now.map((c) => ({ key: c.key, width: saved[c.key] ?? known.get(c.key) ?? natural.current.get(c.key) ?? c.width })));
  });

  /** つかめる境目なら、その左の列の番号。 */
  const edgeAt = (e: { target: EventTarget; clientX: number }, reach: number): number | null => {
    const table = ref.current;
    const cell = (e.target as Element).closest?.('th,td') as HTMLTableCellElement | null;
    if (!wide || !table || !cell || !table.tHead?.contains(cell)) return null;
    const cells = headerCells(table);
    const box = cell.getBoundingClientRect();
    if (box.right - e.clientX <= reach) return cells.lastIndexOf(cell);
    const first = cells.indexOf(cell);
    return e.clientX - box.left <= reach && first > 0 ? first - 1 : null;
  };

  const store = (next: Column[]) => saveTableWidths(tableId, Object.fromEntries(next.map((c) => [c.key, c.width])));

  const onPointerDown = (e: ReactPointerEvent<HTMLTableElement>) => {
    props.onPointerDown?.(e);
    const at = e.button === 0 ? edgeAt(e, e.pointerType === 'touch' ? GRAB_TOUCH : GRAB) : null;
    if (at === null) return;
    e.preventDefault();
    const start = columns ?? measure();
    if (!columns) start.forEach((c) => natural.current.set(c.key, c.width));
    let next = start;
    const move = (ev: PointerEvent) => {
      const width = Math.max(MIN_WIDTH, Math.round(start[at].width + ev.clientX - e.clientX));
      next = start.map((c, i) => (i === at ? { ...c, width } : c));
      setColumns(next);
    };
    const end = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', end);
      window.removeEventListener('pointercancel', end);
      document.body.style.removeProperty('cursor');
      if (next[at].width === start[at].width) return;
      store(next);
      // つかんだまま離した所のボタン（並べ替え）を押したことにしない。
      const stop = (ev: MouseEvent) => ev.stopPropagation();
      window.addEventListener('click', stop, { capture: true, once: true });
      setTimeout(() => window.removeEventListener('click', stop, { capture: true }), 0);
    };
    document.body.style.cursor = 'col-resize';
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', end);
    window.addEventListener('pointercancel', end);
  };

  const onPointerMove = (e: ReactPointerEvent<HTMLTableElement>) => {
    props.onPointerMove?.(e);
    const table = ref.current;
    if (table && e.buttons === 0) table.toggleAttribute('data-edge', edgeAt(e, GRAB) !== null);
  };

  const onDoubleClick = (e: ReactMouseEvent<HTMLTableElement>) => {
    props.onDoubleClick?.(e);
    const at = edgeAt(e, GRAB);
    if (at === null || !columns) return;
    const next = columns.map((c, i) => (i === at ? { ...c, width: natural.current.get(c.key) ?? c.width } : c));
    const back = next.every((c) => c.width === (natural.current.get(c.key) ?? c.width));
    setColumns(back ? null : next);
    store(back ? [] : next);
  };

  const onPaste = (e: ClipboardEvent<HTMLTableElement>) => {
    props.onPaste?.(e);
    const table = ref.current;
    const cell = (e.target as Element).closest?.('td') as HTMLTableCellElement | null;
    const field = (e.target as Element).closest?.('input,textarea');
    if (e.defaultPrevented || !table || !cell || !field) return;
    const text = e.clipboardData.getData('text/plain');
    // 1列だけを Excel からコピーしたときは、区切りの文字が無い。
    if (!text.includes('\t') && !(text.trim().includes('\n') && /<table/i.test(e.clipboardData.getData('text/html')))) return;
    e.preventDefault();
    const rows = Array.from(table.tBodies).flatMap((body) => Array.from(body.rows));
    const top = rows.indexOf(cell.parentElement as HTMLTableRowElement);
    const writes = parseTsv(text).flatMap((cells, r) =>
      cells.map((value, c) => ({
        el: rows[top + r]?.cells[cell.cellIndex + c]?.querySelector<HTMLInputElement | HTMLTextAreaElement>(TEXT_FIELD),
        value: value.trim(),
      })),
    );
    void (async () => {
      for (const { el, value } of writes) {
        if (!el?.isConnected || el.value === value) continue;
        // 手で書いたときと同じ順（入る → 書く → 離れる）にして、各画面の保存に任せる。
        el.focus({ preventScroll: true });
        setFieldValue(el, value);
        await new Promise((done) => setTimeout(done, 0));
        el.blur();
      }
    })();
  };

  const sized = wide ? columns : null;
  return (
    <table
      {...props}
      ref={ref}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onDoubleClick={onDoubleClick}
      onPaste={onPaste}
      className={cn(
        className,
        // スマホでは表を縦に積んで見せるものがあるので、縦の線は広い画面だけに引く
        'md:[&>thead>tr>*:not(:last-child)]:border-r md:[&>thead>tr>*:not(:last-child)]:border-r-gray-300 md:[&>tbody>tr>td:not(:last-child)]:border-r md:[&>tbody>tr>td:not(:last-child)]:border-r-gray-200',
        // 文章の欄は、書いた分だけ高くなる（途中で切れて見えないようにする）
        '[&>tbody_textarea]:[field-sizing:content]',
        '[&[data-edge]>thead_*]:cursor-col-resize [&>thead]:select-none',
      )}
      style={sized ? { ...style, tableLayout: 'fixed', width: sized.reduce((sum, c) => sum + c.width, 0), minWidth: 0 } : style}
    >
      {sized && (
        <colgroup>
          {sized.map((c) => (
            <col key={c.key} style={{ width: c.width }} />
          ))}
        </colgroup>
      )}
      {/* 幅を当てる前と後で中身を作り直さないよう、いつも同じ形で渡す */}
      {Children.toArray(children).filter((child) => !(sized && isValidElement(child) && child.type === 'colgroup'))}
    </table>
  );
}
