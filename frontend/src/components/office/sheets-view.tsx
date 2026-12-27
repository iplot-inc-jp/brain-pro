'use client';

import { useEffect, useMemo, useState, type CSSProperties } from 'react';
import { useCellText } from '@/components/ui/cell-text';
import type { CellText } from '@/lib/cell-text';
import { dragColumn } from '@/lib/column-drag';
import { readCsv, readWorkbook, type RowView, type SheetView } from '@/lib/office/workbook';
import type { OfficeViewProps } from './office-viewer';

const STEP = 300;
const LINE = '1px solid #e2e5ea';
const HEAD = 'sticky z-10 bg-gray-50 px-1 text-center text-[11px] font-normal text-gray-500';
const NUMBER_WIDTH = 44;

/** Excel・CSV。下のタブでシートを切り替える。 */
export function SheetsView({ bytes, sheet: opened, zoom, onReady, onError }: OfficeViewProps) {
  const [sheets, setSheets] = useState<SheetView[] | null>(null);
  const [current, setCurrent] = useState(0);

  useEffect(() => {
    let live = true;
    // xlsx は zip（先頭が PK）。それ以外は CSV として読む
    const head = new Uint8Array(bytes.slice(0, 2));
    const isZip = head[0] === 0x50 && head[1] === 0x4b;
    Promise.resolve()
      .then(() => (isZip ? readWorkbook(bytes) : readCsv(bytes)))
      .then(
        (next) => {
          if (!live) return;
          setSheets(next);
          onReady();
        },
        (e) => live && onError(e),
      );
    return () => {
      live = false;
    };
  }, [bytes, onReady, onError]);

  useEffect(() => {
    if (sheets) setCurrent(Math.max(0, sheets.findIndex((s) => s.name === opened)));
  }, [sheets, opened]);

  if (!sheets) return null;
  const sheet = sheets[current];
  return (
    <div className="flex h-full min-h-0 flex-col bg-white">
      {sheet && <SheetTable key={current} sheet={sheet} zoom={zoom} />}
      {sheets.length > 1 && (
        <div role="tablist" aria-label="シート" className="flex shrink-0 gap-1 overflow-x-auto border-t border-gray-200 bg-gray-50 px-2 py-1">
          {sheets.map((s, i) => (
            <button
              key={i}
              type="button"
              role="tab"
              aria-selected={i === current}
              onClick={() => setCurrent(i)}
              className={`shrink-0 whitespace-nowrap rounded px-3 py-1 text-sm ${
                i === current ? 'bg-white font-semibold text-[#050f3e] shadow-sm ring-1 ring-gray-200' : 'text-gray-600 hover:bg-gray-100'
              }`}
            >
              {s.name}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function SheetTable({ sheet, zoom }: { sheet: SheetView; zoom: number }) {
  const [limit, setLimit] = useState(STEP);
  // 列の境目を引くと、見る幅だけが変わる（資料そのものは変えない）
  const [widths, setWidths] = useState(sheet.widths);
  const text = useCellText('office-sheet', { initial: 'file', options: ['file', 'line', 'wrap'] });
  const rows = sheet.rows.slice(0, limit);
  const rest = sheet.rows.length - rows.length;
  // 見出しの行の固定。結合が下の行まで続く表では、固定すると崩れるので外す
  const frozen = useMemo(() => {
    const head = sheet.rows.slice(0, sheet.frozenRows);
    const crosses = head.some((row, i) => row.cells.some((cell) => i + (cell?.rowSpan ?? 1) > head.length));
    return crosses || head.length > 8 ? 0 : head.length;
  }, [sheet]);
  if (rows.length === 0) return <p className="flex-1 p-6 text-sm text-gray-600">このシートには何もありません。</p>;

  const width = NUMBER_WIDTH + widths.reduce((sum, w) => sum + w, 0);
  return (
    <>
    <div className="shrink-0 border-b border-gray-200 bg-gray-50">{text.choice}</div>
    <div className="min-h-0 flex-1 overflow-auto" tabIndex={0}>
      <table
        aria-label={sheet.name}
        data-sized=""
        {...text.tableProps}
        className="table-fixed border-separate border-spacing-0 text-[11pt] leading-snug text-black"
        style={{ width, zoom }}
      >
        <colgroup>
          <col style={{ width: NUMBER_WIDTH }} />
          {widths.map((w, i) => (
            <col key={i} style={{ width: w }} />
          ))}
        </colgroup>
        <thead className="sticky top-0 z-20 bg-white">
          <tr>
            <th className={`${HEAD} left-0`} style={{ borderRight: LINE, borderBottom: LINE }} aria-label="行" />
            {sheet.columns.map((name, i) => (
              <th key={name} scope="col" className={HEAD} style={{ borderRight: LINE, borderBottom: LINE }}>
                {name}
                <span
                  aria-hidden="true"
                  title="ドラッグで幅を変える。ダブルクリックでもとの幅に戻す"
                  className="absolute -right-1 top-0 h-full w-2 cursor-col-resize touch-none select-none hover:bg-blue-300"
                  onDoubleClick={() => setWidths((now) => now.map((w, at) => (at === i ? sheet.widths[i] : w)))}
                  onPointerDown={(e) => {
                    e.preventDefault();
                    const resize = (px: number) => setWidths((now) => now.map((w, at) => (at === i ? px / zoom : w)));
                    dragColumn({ within: e.currentTarget, startX: e.clientX, from: widths[i] * zoom, min: 16, onWidth: resize, onEnd: resize });
                  }}
                />
              </th>
            ))}
          </tr>
          {rows.slice(0, frozen).map((row) => (
            <SheetRow key={row.number} row={row} gridLines={sheet.gridLines} text={text.mode} />
          ))}
        </thead>
        <tbody>
          {rows.slice(frozen).map((row) => (
            <SheetRow key={row.number} row={row} gridLines={sheet.gridLines} text={text.mode} />
          ))}
        </tbody>
      </table>
      {rest > 0 && (
        <button
          type="button"
          onClick={() => setLimit(limit + STEP)}
          className="sticky left-0 m-3 rounded-md border border-gray-300 bg-white px-3 py-1.5 text-sm font-medium text-gray-700 hover:bg-gray-50"
        >
          続きを出す（残り{rest}行）
        </button>
      )}
    </div>
    {text.tip}
    </>
  );
}

function SheetRow({ row, gridLines, text }: { row: RowView; gridLines: boolean; text: CellText }) {
  // 1行・折り返すを選んだら、ファイルで決めてある折り返しと行の高さより優先する
  const chosen: CSSProperties = text === 'file' ? {} : { whiteSpace: text === 'line' ? 'nowrap' : 'pre-wrap' };
  return (
    <tr style={{ height: text === 'line' ? undefined : row.height }}>
      <th scope="row" className={`${HEAD} left-0`} style={{ borderRight: LINE, borderBottom: LINE }}>
        {row.number}
      </th>
      {row.cells.map((cell, i) => {
        if (!cell) return null;
        const grid: CSSProperties = gridLines && !cell.style.backgroundColor ? { borderRight: LINE, borderBottom: LINE } : {};
        // Excel と同じく、折り返さない文字は、右のマスが空いていれば重ねて見せる
        const next = row.cells[i + (cell.colSpan ?? 1)];
        const spills = text === 'file' && !cell.style.whiteSpace && !cell.style.textAlign && !!next && !next.text;
        return (
          <td
            key={i}
            colSpan={cell.colSpan}
            rowSpan={cell.rowSpan}
            className={`break-words px-1 py-0.5 ${spills ? 'overflow-visible' : 'overflow-hidden'}`}
            style={{ whiteSpace: 'pre', ...grid, ...cell.style, ...chosen }}
          >
            {cell.href ? (
              <a href={cell.href} target="_blank" rel="noopener noreferrer" className="text-blue-700 underline">
                {cell.text}
              </a>
            ) : (
              cell.text
            )}
          </td>
        );
      })}
    </tr>
  );
}
