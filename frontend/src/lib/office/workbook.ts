/** Excel・CSV を、画面の表にそのまま描ける形にする。計算はせず、保存されている結果を使う。 */

import type { CSSProperties } from 'react';
import type { Border, Cell, Color, Workbook, Worksheet } from 'exceljs';

export interface CellView {
  text: string;
  style: CSSProperties;
  colSpan?: number;
  rowSpan?: number;
  href?: string;
}
export interface RowView {
  number: number;
  /** px。決めていなければ中身に合わせる */
  height?: number;
  /** 結合の中に入って出さないマスは null */
  cells: (CellView | null)[];
}
export interface SheetView {
  name: string;
  /** 出す列の名前（A, B, …）と幅（px） */
  columns: string[];
  widths: number[];
  rows: RowView[];
  /** 上に固定する見出しの行数 */
  frozenRows: number;
  gridLines: boolean;
}

/** Excel の列の幅は、数字の文字数で決まる */
const columnPx = (chars: number) => Math.round(chars * 7 + 5);
const DEFAULT_COLUMN_CHARS = 8.43;
/** 見た目だけの書式が端まで付いた表で、画面が固まらないようにする */
const MAX_COLUMNS = 200;

export async function readWorkbook(bytes: ArrayBuffer): Promise<SheetView[]> {
  const [{ default: ExcelJS }, { format }] = await Promise.all([import('exceljs'), import('numfmt')]);
  const book = new ExcelJS.Workbook();
  await book.xlsx.load(bytes);
  const palette = themeColors(book);
  const show = (value: number, pattern: string) => format(pattern, value, { locale: 'ja', throws: false });
  return book.worksheets
    .filter((sheet) => sheet.state === 'visible')
    .map((sheet) => readSheet(sheet, palette, show));
}

type Format = (value: number, pattern: string) => string;

function readSheet(sheet: Worksheet, palette: string[], show: Format): SheetView {
  const merges = (sheet.model.merges ?? []).map(parseRange);
  const { lastRow, lastColumn } = usedRange(sheet, merges);
  const columns = range(1, lastColumn).filter((c) => !sheet.getColumn(c).hidden);
  const rowNumbers = range(1, lastRow).filter((r) => !sheet.getRow(r).hidden);

  // 結合の左上のマス → 広がり。中に入って出さないマスは null
  const spans = new Map<string, { colSpan: number; rowSpan: number } | null>();
  for (const { top, left, bottom, right } of merges) {
    const inRows = rowNumbers.filter((r) => r >= top && r <= bottom);
    const inColumns = columns.filter((c) => c >= left && c <= right);
    for (const r of inRows) for (const c of inColumns) spans.set(`${r}:${c}`, null);
    if (inRows.length && inColumns.length) {
      spans.set(`${inRows[0]}:${inColumns[0]}`, { colSpan: inColumns.length, rowSpan: inRows.length });
    }
  }

  const view = sheet.views?.[0];
  const frozen = view?.state === 'frozen' ? view.ySplit ?? 0 : 0;
  return {
    name: sheet.name,
    columns: columns.map(columnName),
    widths: columns.map((c) => columnPx(sheet.getColumn(c).width ?? sheet.properties.defaultColWidth ?? DEFAULT_COLUMN_CHARS)),
    rows: rowNumbers.map((r) => ({
      number: r,
      height: sheet.getRow(r).height ? Math.round((sheet.getRow(r).height * 4) / 3) : undefined,
      cells: columns.map((c) => {
        const span = spans.get(`${r}:${c}`);
        if (span === null) return null;
        // 結合したセルの値と書式は、左上のマスが持つ（左上の行や列が隠れていることもある）
        const own = sheet.getCell(r, c);
        const cell = own.isMerged ? own.master : own;
        return {
          ...cellContent(cell, show),
          style: cellStyle(cell, palette),
          ...(span && span.colSpan > 1 ? { colSpan: span.colSpan } : {}),
          ...(span && span.rowSpan > 1 ? { rowSpan: span.rowSpan } : {}),
        };
      }),
    })),
    frozenRows: rowNumbers.filter((r) => r <= frozen).length,
    gridLines: view?.showGridLines ?? true,
  };
}

const range = (from: number, to: number) => Array.from({ length: Math.max(0, to - from + 1) }, (_, i) => from + i);

interface Range {
  top: number;
  left: number;
  bottom: number;
  right: number;
}
function parseRange(text: string): Range {
  const [from, to = from] = text.split(':').map((ref) => {
    const [, letters, row] = /^\$?([A-Z]+)\$?(\d+)$/.exec(ref) ?? [];
    return { row: Number(row), column: Array.from(letters ?? 'A').reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) };
  });
  return { top: from.row, left: from.column, bottom: to.row, right: to.column };
}
function columnName(index: number): string {
  let name = '';
  for (let n = index; n > 0; n = Math.floor((n - 1) / 26)) name = String.fromCharCode(65 + ((n - 1) % 26)) + name;
  return name;
}

/** 中身か、目に見える書式（塗り・罫線）があるところまでを表とみなす。 */
function usedRange(sheet: Worksheet, merges: Range[]) {
  let lastRow = 0;
  let lastColumn = 0;
  sheet.eachRow((row, r) => {
    row.eachCell({ includeEmpty: true }, (cell, c) => {
      if (c > MAX_COLUMNS) return;
      const visible =
        (cell.value !== null && cell.value !== undefined && cell.value !== '') ||
        (cell.fill?.type === 'pattern' && cell.fill.pattern === 'solid') ||
        Object.values(cell.border ?? {}).some((edge) => (edge as Partial<Border>)?.style);
      if (!visible) return;
      lastRow = Math.max(lastRow, r);
      lastColumn = Math.max(lastColumn, c);
    });
  });
  for (const m of merges) {
    if (m.top > lastRow || m.left > lastColumn) continue;
    lastRow = Math.max(lastRow, m.bottom);
    lastColumn = Math.max(lastColumn, Math.min(m.right, MAX_COLUMNS));
  }
  return { lastRow, lastColumn };
}

function cellContent(cell: Cell, show: Format): Pick<CellView, 'text' | 'href'> {
  const { value } = cell;
  if (value && typeof value === 'object' && 'hyperlink' in value) {
    const href = safeHref(value.hyperlink);
    return { text: plain((value as { text: unknown }).text, cell, show), ...(href ? { href } : {}) };
  }
  return { text: plain(value, cell, show) };
}

/** 資料の中のリンクは、ウェブとメールだけ開けるようにする（javascript: などは捨てる）。 */
export function safeHref(href: string | null | undefined): string | undefined {
  return href && /^(https?:|mailto:)/i.test(href.trim()) ? href.trim() : undefined;
}

function plain(value: unknown, cell: Cell, show: Format): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'string') return value;
  if (typeof value === 'number') return show(value, cell.numFmt || 'General');
  if (typeof value === 'boolean') return value ? 'TRUE' : 'FALSE';
  if (value instanceof Date) {
    // Excel の日付は 1899-12-30 からの日数
    return show((value.getTime() - Date.UTC(1899, 11, 30)) / 86_400_000, cell.numFmt || 'yyyy/m/d');
  }
  const v = value as { richText?: { text: string }[]; result?: unknown; error?: string };
  if (v.richText) return v.richText.map((part) => part.text).join('');
  if (v.error) return v.error;
  return 'result' in v ? plain(v.result, cell, show) : '';
}

const VERTICAL = { top: 'top', middle: 'middle', bottom: 'bottom', distributed: 'middle', justify: 'top' } as const;
const EDGE: Record<string, string> = {
  medium: '2px solid',
  thick: '3px solid',
  double: '3px double',
  dotted: '1px dotted',
  dashed: '1px dashed',
  hair: '1px dotted',
};

function cellStyle(cell: Cell, palette: string[]): CSSProperties {
  const { font, fill, alignment, border } = cell;
  const style: CSSProperties = {};
  if (font?.bold) style.fontWeight = 700;
  if (font?.italic) style.fontStyle = 'italic';
  const lines = [font?.underline && 'underline', font?.strike && 'line-through'].filter(Boolean);
  if (lines.length) style.textDecoration = lines.join(' ');
  if (font?.size) style.fontSize = `${font.size}pt`;
  const color = toCss(font?.color, palette);
  if (color) style.color = color;
  if (fill?.type === 'pattern' && fill.pattern === 'solid') {
    const background = toCss(fill.fgColor, palette);
    if (background) style.backgroundColor = background;
  }

  const raw = cell.value && typeof cell.value === 'object' && 'result' in cell.value ? cell.value.result : cell.value;
  const { horizontal } = alignment ?? {};
  if (horizontal === 'center' || horizontal === 'centerContinuous' || horizontal === 'distributed') style.textAlign = 'center';
  else if (horizontal === 'left' || horizontal === 'right' || horizontal === 'justify') style.textAlign = horizontal;
  else if (typeof raw === 'number' || raw instanceof Date) style.textAlign = 'right';
  else if (typeof raw === 'boolean') style.textAlign = 'center';
  style.verticalAlign = VERTICAL[alignment?.vertical ?? 'bottom'];
  if (alignment?.wrapText) style.whiteSpace = 'pre-wrap';
  if (alignment?.indent) style.paddingLeft = alignment.indent * 9 + 4;

  for (const [side, key] of [['top', 'borderTop'], ['right', 'borderRight'], ['bottom', 'borderBottom'], ['left', 'borderLeft']] as const) {
    const edge = border?.[side];
    if (edge?.style) style[key] = `${EDGE[edge.style] ?? '1px solid'} ${toCss(edge.color, palette) ?? '#000000'}`;
  }
  return style;
}

/** テーマの色の並び。Excel の番号では、明るい色と暗い色が 2 つずつ入れ替わっている。 */
const THEME_ORDER = ['lt1', 'dk1', 'lt2', 'dk2', 'accent1', 'accent2', 'accent3', 'accent4', 'accent5', 'accent6', 'hlink', 'folHlink'];
const OFFICE_THEME = ['FFFFFF', '000000', 'E7E6E6', '44546A', '4472C4', 'ED7D31', 'A5A5A5', 'FFC000', '5B9BD5', '70AD47', '0563C1', '954F72'];

function themeColors(book: Workbook): string[] {
  const { themes } = book.model as unknown as { themes?: Record<string, string> };
  const xml = themes ? Object.values(themes)[0] ?? '' : '';
  return THEME_ORDER.map((name, i) => {
    const block = new RegExp(`<a:${name}>([\\s\\S]*?)</a:${name}>`).exec(xml)?.[1] ?? '';
    return /(?:srgbClr val|lastClr)="([0-9A-Fa-f]{6})"/.exec(block)?.[1] ?? OFFICE_THEME[i];
  });
}

function toCss(color: Partial<Color> | undefined, palette: string[]): string | undefined {
  const { argb, theme, tint } = (color ?? {}) as { argb?: string; theme?: number; tint?: number };
  // 透明度（先頭の2桁）は、00 のまま保存するソフトがあり、Excel も見ていない
  const hex = argb ? argb.slice(-6) : theme !== undefined ? palette[theme] : undefined;
  if (!hex || !/^[0-9A-Fa-f]{6}$/.test(hex)) return undefined;
  if (!tint) return `#${hex.toUpperCase()}`;
  // tint は明るさの調整。正なら白へ、負なら黒へ寄せる
  const mixed = [0, 2, 4].map((i) => {
    const n = parseInt(hex.slice(i, i + 2), 16);
    return Math.round(tint > 0 ? n + (255 - n) * tint : n * (1 + tint));
  });
  return `#${mixed.map((n) => n.toString(16).padStart(2, '0')).join('').toUpperCase()}`;
}

export function readCsv(bytes: ArrayBuffer): SheetView[] {
  const rows = parseCsv(decode(bytes));
  const width = Math.max(0, ...rows.map((r) => r.length));
  const columns = range(1, width);
  return [
    {
      name: 'CSV',
      columns: columns.map(columnName),
      widths: columns.map((c) => {
        const longest = Math.max(0, ...rows.slice(0, 200).map((r) => (r[c - 1] ?? '').length));
        return Math.min(320, Math.max(columnPx(DEFAULT_COLUMN_CHARS), longest * 13 + 16));
      }),
      rows: rows.map((cells, i) => ({
        number: i + 1,
        cells: columns.map((c) => ({ text: cells[c - 1] ?? '', style: { whiteSpace: 'pre-wrap' } })),
      })),
      frozenRows: 0,
      gridLines: true,
    },
  ];
}

/** Excel が書き出す CSV は Shift_JIS のことが多い */
function decode(bytes: ArrayBuffer): string {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder('shift_jis').decode(bytes);
  }
}

function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let value = '';
  let quoted = false;
  const endCell = () => {
    row.push(value);
    value = '';
  };
  const endRow = () => {
    endCell();
    rows.push(row);
    row = [];
  };
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (quoted) {
      if (ch !== '"') value += ch;
      else if (text[i + 1] === '"') {
        value += '"';
        i += 1;
      } else quoted = false;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') endCell();
    else if (ch === '\n') endRow();
    else if (ch !== '\r') value += ch;
  }
  if (value || row.length) endRow();
  return rows;
}
