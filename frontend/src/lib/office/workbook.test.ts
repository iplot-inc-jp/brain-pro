import ExcelJS from 'exceljs';
import { describe, expect, it } from 'vitest';
import { readCsv, readWorkbook } from './workbook';

async function read(fill: (book: ExcelJS.Workbook) => void) {
  const book = new ExcelJS.Workbook();
  fill(book);
  return readWorkbook((await book.xlsx.writeBuffer()) as ArrayBuffer);
}
const texts = (sheet: Awaited<ReturnType<typeof readWorkbook>>[number]) =>
  sheet.rows.map((r) => r.cells.map((c) => c?.text ?? null));

describe('readWorkbook', () => {
  it('Excel で見えるとおりの文字にする（日付・桁区切り・％・計算式の結果・リンク）', async () => {
    const [sheet] = await read((book) => {
      const s = book.addWorksheet('見積');
      s.addRow(['金額', 1234567, new Date(Date.UTC(2027, 0, 15)), 0.25, { formula: 'B1*2', result: 10 }]);
      s.getCell('B1').numFmt = '#,##0"円"';
      s.getCell('C1').numFmt = 'yyyy/m/d';
      s.getCell('D1').numFmt = '0%';
      s.getCell('A2').value = { text: '資料', hyperlink: 'https://example.com/a' };
      s.getCell('B2').value = { richText: [{ text: '太' }, { text: '字' }] };
      s.getCell('C2').value = { error: '#N/A' };
      s.getCell('D2').value = { text: '開けない', hyperlink: 'javascript:alert(1)' };
      s.getCell('E2').value = true;
    });
    expect(sheet.name).toBe('見積');
    expect(texts(sheet)).toEqual([
      ['金額', '1,234,567円', '2027/1/15', '25%', '10'],
      ['資料', '太字', '#N/A', '開けない', 'TRUE'],
    ]);
    expect(sheet.rows[1].cells[0]?.href).toBe('https://example.com/a');
    expect(sheet.rows[1].cells[3]?.href).toBeUndefined();
  });

  it('結合したセルは1つにまとめ、残りのマスは出さない', async () => {
    const [sheet] = await read((book) => {
      const s = book.addWorksheet('a');
      s.getCell('A1').value = '見出し';
      s.mergeCells('A1:B2');
      s.getCell('C2').value = '右下';
    });
    expect(sheet.rows[0].cells[0]).toMatchObject({ text: '見出し', colSpan: 2, rowSpan: 2 });
    expect(sheet.rows[0].cells[1]).toBeNull();
    expect(sheet.rows[1].cells.slice(0, 2)).toEqual([null, null]);
    expect(sheet.rows[1].cells[2]?.text).toBe('右下');
  });

  it('色・太字・そろえ・折り返し・列の幅・行の高さを引き継ぐ', async () => {
    const [sheet] = await read((book) => {
      const s = book.addWorksheet('a');
      s.getColumn(1).width = 20;
      s.getRow(1).height = 30;
      const cell = s.getCell('A1');
      cell.value = 'x';
      cell.font = { bold: true, size: 14, color: { argb: '001E3A6E' } };
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFFEEAA' } };
      cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
      s.getCell('B1').value = 5;
      s.getCell('C1').value = 'あふれる文字';
    });
    expect(sheet.widths[0]).toBe(145);
    expect(sheet.rows[0].height).toBe(40);
    expect(sheet.rows[0].cells[0]?.style).toMatchObject({
      fontWeight: 700, fontSize: '14pt', color: '#1E3A6E', backgroundColor: '#FFEEAA',
      textAlign: 'center', verticalAlign: 'middle', whiteSpace: 'pre-wrap',
    });
    expect(sheet.rows[0].cells[1]?.style.textAlign).toBe('right'); // 数字は右、文字は左（Excel の既定）
    expect(sheet.rows[0].cells[2]?.style.textAlign).toBeUndefined();
  });

  it('隠してあるシート・列・行は出さず、行と列の番号は Excel のまま', async () => {
    const sheets = await read((book) => {
      const s = book.addWorksheet('見える');
      s.addRows([['A1', 'B1', 'C1'], ['A2', 'B2', 'C2'], ['A3', 'B3', 'C3']]);
      s.getColumn(2).hidden = true;
      s.getRow(2).hidden = true;
      book.addWorksheet('隠し', { state: 'hidden' }).addRow(['x']);
    });
    expect(sheets.map((s) => s.name)).toEqual(['見える']);
    expect(sheets[0].columns).toEqual(['A', 'C']);
    expect(sheets[0].rows.map((r) => r.number)).toEqual([1, 3]);
    expect(texts(sheets[0])).toEqual([['A1', 'C1'], ['A3', 'C3']]);
  });

  it('書式だけが付いた空の行・列は、終わりとみなす。何もないシートも出す', async () => {
    const sheets = await read((book) => {
      const s = book.addWorksheet('a');
      s.getCell('A1').value = 'x';
      s.getCell('A900').numFmt = '0%';
      s.getColumn(300).width = 3;
      book.addWorksheet('空');
    });
    expect(sheets[0].rows).toHaveLength(1);
    expect(sheets[0].columns).toEqual(['A']);
    expect(sheets[1]).toMatchObject({ name: '空', rows: [], columns: [] });
  });

  it('固定してある見出しの行数を返す', async () => {
    const [sheet] = await read((book) => {
      const s = book.addWorksheet('a', { views: [{ state: 'frozen', ySplit: 2 }] });
      s.addRows([['1'], ['2'], ['3']]);
    });
    expect(sheet.frozenRows).toBe(2);
  });
});

describe('readCsv', () => {
  it('引用符・改行・カンマを読み、Shift_JIS も文字化けしない', () => {
    const utf8 = new TextEncoder().encode('\uFEFF名前,メモ\r\n"山田, 太郎","1行目\n""2行目"""\r\n');
    expect(texts(readCsv(utf8.buffer as ArrayBuffer)[0])).toEqual([['名前', 'メモ'], ['山田, 太郎', '1行目\n"2行目"']]);
    const sjis = new Uint8Array([0x93, 0xfa, 0x96, 0x7b, 0x2c, 0x61]); // 日本,a
    expect(texts(readCsv(sjis.buffer as ArrayBuffer)[0])).toEqual([['日本', 'a']]);
  });
});
