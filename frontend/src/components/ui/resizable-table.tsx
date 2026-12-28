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
import { useCellText } from '@/components/ui/cell-text';
import { dragColumn } from '@/lib/column-drag';
import { dragWidths, fillWidths } from '@/lib/column-fit';
import { parseTsv } from '@/lib/sheet';
import { getTableWidths, noTableWidths, saveTableWidths, subscribeTableWidths } from '@/lib/table-widths';
import { useRoomWidth } from '@/lib/use-room-width';
import { cn } from '@/lib/utils';

const MIN_WIDTH = 48;
/** 境目からこの距離までを「つかめる」とみなす（指のときは広め）。 */
const GRAB = 6;
const GRAB_TOUCH = 14;
/** 見出しではない行では、文字の欄を押すじゃまをしないよう狭くする。 */
const GRAB_ROW = 4;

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
 *  - 列の境目（見出しでも、下の行でも）をドラッグすると幅が変わる。端まで引くと、表が横へ流れながら広がる。
 *    狭めた分は右どなりの列が受け取り、右に空白を作らない。見出しの境目をダブルクリックすると、その列がもとの幅に戻る。
 *    幅はこのブラウザが `tableId` で覚え、⌘Z で戻せる（components/history/page-history.tsx）。
 *  - 長い文字は、1行で切る（マウスを乗せると全文）か、折り返すかを、表の上で選べる。これもこのブラウザが覚える。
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
  const dragging = useRef(false);
  const [wide, setWide] = useState(true);
  const text = useCellText(tableId);
  const room = useRoomWidth(ref);
  const filled = (list: Column[]) => {
    const widths = fillWidths(list.map((c) => c.width), room);
    return list.map((c, i) => ({ ...c, width: widths[i] }));
  };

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

  // 保存した幅を、いま出ている列に当てる。ドラッグの間は、保存した幅ではなくマウスに合わせる。
  useLayoutEffect(() => {
    const table = ref.current;
    if (!table || dragging.current) return;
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
    if (!wide || !table || !cell || cell.closest('table') !== table) return null;
    const cells = headerCells(table);
    if (!table.tHead?.contains(cell)) {
      // 下の行。見出しが見えない所まで進んでいても、列の線の位置は見出しと同じ
      const near = (x: number) => Math.abs(x - e.clientX) <= Math.min(reach, GRAB_ROW);
      const box = cell.getBoundingClientRect();
      if (box.width === 0 || (!near(box.right) && !near(box.left))) return null;
      const at = cells.findLastIndex((head) => head && near(head.getBoundingClientRect().right));
      return at >= 0 ? at : null;
    }
    const box = cell.getBoundingClientRect();
    if (box.right - e.clientX <= reach) return cells.lastIndexOf(cell);
    const first = cells.indexOf(cell);
    return e.clientX - box.left <= reach && first > 0 ? first - 1 : null;
  };

  const store = (next: Column[]) => saveTableWidths(tableId, Object.fromEntries(next.map((c) => [c.key, c.width])));

  const onPointerDown = (e: ReactPointerEvent<HTMLTableElement>) => {
    props.onPointerDown?.(e);
    const table = ref.current;
    const touch = e.pointerType === 'touch';
    // 指で下の行に触れるのは、スクロールのため
    if (!table || e.button !== 0 || (touch && !table.tHead?.contains(e.target as Node))) return;
    const at = edgeAt(e, touch ? GRAB_TOUCH : GRAB);
    if (at === null) return;
    e.preventDefault();
    const start = columns ? filled(columns) : measure();
    if (!columns) start.forEach((c) => natural.current.set(c.key, c.width));
    const sized = (width: number) => {
      const widths = dragWidths(start.map((c) => c.width), at, width, room);
      return start.map((c, i) => ({ ...c, width: widths[i] }));
    };
    dragging.current = true;
    dragColumn({
      within: table,
      startX: e.clientX,
      from: start[at].width,
      min: MIN_WIDTH,
      onWidth: (width) => setColumns(sized(width)),
      onEnd: (width) => {
        dragging.current = false;
        if (width !== start[at].width) store(sized(width));
      },
    });
  };

  const onPointerMove = (e: ReactPointerEvent<HTMLTableElement>) => {
    props.onPointerMove?.(e);
    const table = ref.current;
    if (table && e.buttons === 0) table.toggleAttribute('data-edge', edgeAt(e, GRAB) !== null);
  };

  const onDoubleClick = (e: ReactMouseEvent<HTMLTableElement>) => {
    props.onDoubleClick?.(e);
    const at = ref.current?.tHead?.contains(e.target as Node) ? edgeAt(e, GRAB) : null;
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

  const sized = wide && columns ? (dragging.current ? columns : filled(columns)) : null;
  const table = (
    <table
      {...props}
      ref={ref}
      data-text={wide ? text.mode : undefined}
      data-sized={sized ? '' : undefined}
      onPointerOver={(e) => {
        props.onPointerOver?.(e);
        if (wide) text.tableProps.onPointerOver(e);
      }}
      onPointerLeave={(e) => {
        props.onPointerLeave?.(e);
        text.tableProps.onPointerLeave();
      }}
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
        '[&[data-edge]_*]:cursor-col-resize [&>thead]:select-none',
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
  return (
    <>
      {wide && text.choice}
      {table}
      {text.tip}
    </>
  );
}
