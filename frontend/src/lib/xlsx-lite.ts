// 表 1 枚の Excel（.xlsx）を書く・読むための小さな部品。
// 書き出しは文字だけ（数式は入れない）。読み込みは各シートの表示に近い文字を返す。

import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';

export interface SheetColumn {
  header: string;
  /** 列の幅（半角文字の数） */
  width: number;
}

export interface SheetSpec {
  name: string;
  /** 表の上に置く題名など（1 行目は大きい字） */
  heading?: string[];
  columns: SheetColumn[];
  rows: string[][];
}

export interface ReadSheet {
  name: string;
  rows: string[][];
}

const MAIN_NS = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const REL_NS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
/** Excel の 1 セルに入る文字数 */
const CELL_LIMIT = 32767;

const escapeXml = (s: string) =>
  s
    // XML に書けない制御文字があると、Excel がファイルを開けない
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

function columnName(index: number): string {
  let name = '';
  for (let n = index + 1; n > 0; n = Math.floor((n - 1) / 26)) {
    name = String.fromCharCode(65 + ((n - 1) % 26)) + name;
  }
  return name;
}

// cellXfs の番号
const STYLE = { heading: 1, note: 2, header: 3, cell: 4 };

const STYLES_XML = `${XML}<styleSheet xmlns="${MAIN_NS}">
<fonts count="4"><font><sz val="10"/><name val="Yu Gothic"/></font><font><b/><sz val="14"/><name val="Yu Gothic"/></font><font><sz val="9"/><color rgb="FF6B7280"/><name val="Yu Gothic"/></font><font><b/><sz val="10"/><color rgb="FFFFFFFF"/><name val="Yu Gothic"/></font></fonts>
<fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF050F3E"/></patternFill></fill></fills>
<borders count="2"><border/><border>${['left', 'right', 'top', 'bottom'].map((s) => `<${s} style="thin"><color rgb="FFD1D5DB"/></${s}>`).join('')}</border></borders>
<cellStyleXfs count="1"><xf/></cellStyleXfs>
<cellXfs count="5"><xf/><xf fontId="1" applyFont="1"/><xf fontId="2" applyFont="1"/><xf fontId="3" fillId="2" borderId="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment vertical="center" wrapText="1"/></xf><xf numFmtId="49" borderId="1" applyNumberFormat="1" applyBorder="1" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf></cellXfs>
<cellStyles count="1"><cellStyle name="標準" xfId="0" builtinId="0"/></cellStyles>
</styleSheet>`;

export function buildXlsx({ name, heading = [], columns, rows }: SheetSpec): Uint8Array {
  const sheetName = name.replace(/[\\/?*[\]:]/g, '').slice(0, 31) || 'Sheet1';
  const headerRow = heading.length > 0 ? heading.length + 2 : 1;
  const lastColumn = columnName(columns.length - 1);

  const row = (at: number, cells: string[], style: number) =>
    `<row r="${at}">${cells
      .map(
        (text, i) =>
          `<c r="${columnName(i)}${at}" s="${style}" t="inlineStr"><is><t xml:space="preserve">${escapeXml(
            text.slice(0, CELL_LIMIT),
          )}</t></is></c>`,
      )
      .join('')}</row>`;

  const sheet = `${XML}<worksheet xmlns="${MAIN_NS}"><sheetPr><pageSetUpPr fitToPage="1"/></sheetPr><sheetViews><sheetView workbookViewId="0" showGridLines="0"><pane ySplit="${headerRow}" topLeftCell="A${
    headerRow + 1
  }" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols>${columns
    .map((c, i) => `<col min="${i + 1}" max="${i + 1}" width="${c.width}" customWidth="1"/>`)
    .join('')}</cols><sheetData>${heading
    .map((text, i) => row(i + 1, [text], i === 0 ? STYLE.heading : STYLE.note))
    .join('')}${row(headerRow, columns.map((c) => c.header), STYLE.header)}${rows
    .map((cells, i) => row(headerRow + 1 + i, cells, STYLE.cell))
    .join('')}</sheetData><autoFilter ref="A${headerRow}:${lastColumn}${
    headerRow + rows.length
  }"/><pageMargins left="0.4" right="0.4" top="0.5" bottom="0.5" header="0.3" footer="0.3"/><pageSetup paperSize="9" orientation="landscape" fitToWidth="1" fitToHeight="0"/><headerFooter><oddFooter>&amp;C&amp;P / &amp;N</oddFooter></headerFooter></worksheet>`;

  const quoted = `'${sheetName.replace(/'/g, "''")}'`;
  const files: Record<string, string> = {
    '[Content_Types].xml': `${XML}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>`,
    '_rels/.rels': `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${REL_NS}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    'xl/workbook.xml': `${XML}<workbook xmlns="${MAIN_NS}" xmlns:r="${REL_NS}"><sheets><sheet name="${escapeXml(
      sheetName,
    )}" sheetId="1" r:id="rId1"/></sheets><definedNames><definedName name="_xlnm._FilterDatabase" localSheetId="0" hidden="1">${escapeXml(
      `${quoted}!$A$${headerRow}:$${lastColumn}$${headerRow + rows.length}`,
    )}</definedName><definedName name="_xlnm.Print_Titles" localSheetId="0">${escapeXml(
      `${quoted}!$${headerRow}:$${headerRow}`,
    )}</definedName></definedNames></workbook>`,
    'xl/_rels/workbook.xml.rels': `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${REL_NS}/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="${REL_NS}/styles" Target="styles.xml"/></Relationships>`,
    'xl/styles.xml': STYLES_XML,
    'xl/worksheets/sheet1.xml': sheet,
  };
  return zipSync(Object.fromEntries(Object.entries(files).map(([path, text]) => [path, strToU8(text)])));
}

// ---- 読み込み -----------------------------------------------------------------

/** 展開後の大きさの上限（1 ファイル）。壊れたファイルで画面が固まるのを防ぐ。 */
const PART_LIMIT = 60_000_000;

const tags = (node: Document | Element, name: string) => Array.from(node.getElementsByTagNameNS('*', name));

/** <si> / <is> の文字。ふりがな（rPh）は含めない。 */
function richText(node: Element): string {
  return tags(node, 't')
    .filter((t) => (t.parentNode as Element).localName !== 'rPh')
    .map((t) => t.textContent ?? '')
    .join('');
}

function columnIndex(ref: string): number {
  let n = 0;
  for (const ch of /^[A-Z]+/.exec(ref)?.[0] ?? '') n = n * 26 + ch.charCodeAt(0) - 64;
  return n - 1;
}

/** 日付の表示形式か（色や条件の [ ]、文字の " " は見ない）。 */
const isDateFormat = (code: string) => /[ymd年月日]/i.test(code.replace(/\[[^\]]*\]|"[^"]*"|\\./g, ''));

const serialToDay = (serial: number) =>
  new Date(Math.floor(serial - 25569) * 86_400_000).toISOString().slice(0, 10);

export function readXlsx(data: Uint8Array): ReadSheet[] {
  let parts: Record<string, Uint8Array>;
  try {
    parts = unzipSync(data, {
      filter: (f) => /^xl\/(workbook|styles|sharedStrings)\.xml$|^xl\/_rels\/|^xl\/worksheets\/[^/]+\.xml$/.test(f.name) && f.originalSize < PART_LIMIT,
    });
  } catch {
    throw new Error('Excel ファイル（.xlsx）として読み込めませんでした。旧形式（.xls）は .xlsx で保存し直してください');
  }
  const xml = (path: string): Document | null =>
    parts[path] ? new DOMParser().parseFromString(strFromU8(parts[path]), 'application/xml') : null;

  const workbook = xml('xl/workbook.xml');
  const rels = xml('xl/_rels/workbook.xml.rels');
  if (!workbook || !rels) throw new Error('Excel ファイル（.xlsx）として読み込めませんでした');

  const shared = tags(xml('xl/sharedStrings.xml') ?? workbook, 'si').map(richText);
  const styles = xml('xl/styles.xml');
  const formats = new Map(
    (styles ? tags(styles, 'numFmt') : []).map((f) => [f.getAttribute('numFmtId'), f.getAttribute('formatCode') ?? '']),
  );
  const dateStyles = (styles ? tags(styles, 'cellXfs').flatMap((x) => tags(x, 'xf')) : []).map((xf) => {
    const id = xf.getAttribute('numFmtId') ?? '0';
    const n = Number(id);
    if (formats.has(id)) return isDateFormat(formats.get(id)!);
    return (n >= 14 && n <= 17) || n === 22 || (n >= 27 && n <= 36) || (n >= 50 && n <= 58);
  });
  const targets = new Map(tags(rels, 'Relationship').map((r) => [r.getAttribute('Id'), r.getAttribute('Target') ?? '']));

  const cellText = (c: Element): string => {
    const type = c.getAttribute('t');
    if (type === 'inlineStr') return richText(c);
    const value = tags(c, 'v')[0]?.textContent ?? '';
    if (type === 's') return shared[Number(value)] ?? '';
    if (type === 'e') return '';
    const isNumber = value !== '' && (type === null || type === 'n');
    if (isNumber && dateStyles[Number(c.getAttribute('s') ?? 0)] && Number(value) >= 1) return serialToDay(Number(value));
    return value;
  };

  return tags(workbook, 'sheet').flatMap((s) => {
    const id = Array.from(s.attributes).find((a) => a.localName === 'id' && a.name !== 'id')?.value ?? null;
    const target = targets.get(id);
    const doc = target ? xml(target.startsWith('/') ? target.slice(1) : `xl/${target}`) : null;
    if (!doc) return [];
    const rows = tags(doc, 'row').map((r) => {
      const cells: string[] = [];
      for (const c of tags(r, 'c')) {
        const at = columnIndex(c.getAttribute('r') ?? '');
        cells[at >= 0 ? at : cells.length] = cellText(c).trim();
      }
      return Array.from(cells, (v) => v ?? '');
    });
    return [{ name: s.getAttribute('name') ?? '', rows: rows.filter((r) => r.some(Boolean)) }];
  });
}

/** ブラウザで保存する。 */
export function downloadXlsx(filename: string, spec: SheetSpec): void {
  const url = URL.createObjectURL(
    new Blob([buildXlsx(spec) as BlobPart], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }),
  );
  const a = document.createElement('a');
  a.href = url;
  a.download = `${filename.replace(/[\\/:*?"<>|]/g, '_')}.xlsx`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
