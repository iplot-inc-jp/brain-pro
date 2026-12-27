import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import ExcelJS from 'exceljs';
import { describe, expect, it, vi } from 'vitest';
import { resetCellText } from '@/lib/cell-text';
import { OfficeViewer } from './office-viewer';

const xlsx = async (fill: (book: ExcelJS.Workbook) => void) => {
  const book = new ExcelJS.Workbook();
  fill(book);
  return (await book.xlsx.writeBuffer()) as ArrayBuffer;
};
const show = (load: () => Promise<{ bytes: ArrayBuffer; kind: 'slides' | 'document' | 'sheet' }>) =>
  render(<OfficeViewer title="資料" load={load} />);

describe('OfficeViewer', () => {
  it('Excel はシートを切り替えて読め、大きさも変えられる', async () => {
    const bytes = await xlsx((book) => {
      book.addWorksheet('見積').addRows([['項目', '金額'], ['設計', 1200]]);
      book.addWorksheet('前提').addRow(['税抜き']);
    });
    const load = vi.fn(async () => ({ bytes, kind: 'sheet' as const }));
    show(load);
    expect(screen.getByRole('status').textContent).toContain('開いています');
    const table = await screen.findByRole('table', { name: '見積' });
    expect(within(table).getByRole('cell', { name: '設計' })).toBeTruthy();
    expect(within(table).getByRole('columnheader', { name: 'B' })).toBeTruthy();
    expect(within(table).getByRole('rowheader', { name: '2' })).toBeTruthy();

    const user = userEvent.setup();
    await user.click(screen.getByRole('tab', { name: '前提' }));
    expect(screen.getByRole('table', { name: '前提' }).textContent).toContain('税抜き');
    expect(screen.getByRole('tab', { name: '前提' })).toHaveAttribute('aria-selected', 'true');

    await user.click(screen.getByRole('button', { name: '拡大' }));
    expect(screen.getByRole('button', { name: /^100% に戻す/ }).textContent).toBe('125%');
    await user.click(screen.getByRole('button', { name: /^100% に戻す/ }));
    expect(screen.getByRole('button', { name: /^100% に戻す/ }).textContent).toBe('100%');
    expect(load).toHaveBeenCalledTimes(1);
  });

  it('Excel の長い文字を、元のまま・1行・折り返すから選べる', async () => {
    localStorage.clear();
    resetCellText();
    const bytes = await xlsx((book) => {
      const cell = book.addWorksheet('一覧').getCell('A1');
      cell.value = 'とても長い説明';
      cell.alignment = { wrapText: true };
    });
    show(async () => ({ bytes, kind: 'sheet' }));
    const wrapping = () => screen.getByRole('cell', { name: 'とても長い説明' }).style.whiteSpace;
    await screen.findByRole('table', { name: '一覧' });
    const asInFile = wrapping();
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: '1行' }));
    expect(wrapping()).toBe('nowrap');
    await user.click(screen.getByRole('button', { name: '折り返す' }));
    expect(wrapping()).toBe('pre-wrap');
    await user.click(screen.getByRole('button', { name: '元のまま' }));
    expect(wrapping()).toBe(asInFile);
  });

  it('行が多い表は少しずつ出す。何もないシートも、壊れたように見せない', async () => {
    const bytes = await xlsx((book) => {
      book.addWorksheet('多い').addRows(Array.from({ length: 450 }, (_, i) => [`行${i + 1}`]));
      book.addWorksheet('空');
    });
    show(async () => ({ bytes, kind: 'sheet' }));
    await screen.findByRole('table', { name: '多い' });
    expect(screen.queryByText('行301')).toBeNull();
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: /続きを出す（残り150行）/ }));
    expect(screen.getByText('行450')).toBeTruthy();
    await user.click(screen.getByRole('tab', { name: '空' }));
    expect(screen.getByText('このシートには何もありません。')).toBeTruthy();
  });

  it('開けなかったときは理由を出し、もう一度試せる', async () => {
    const bytes = await xlsx((book) => void book.addWorksheet('a').addRow(['開けた']));
    const load = vi.fn().mockRejectedValueOnce(new Error('共有されていません')).mockResolvedValue({ bytes, kind: 'sheet' });
    show(load);
    expect((await screen.findByRole('alert')).textContent).toContain('共有されていません');
    await userEvent.setup().click(screen.getByRole('button', { name: 'もう一度開く' }));
    expect(await screen.findByText('開けた')).toBeTruthy();
  });

  it('中身が壊れているときは、ダウンロードを案内する', async () => {
    show(async () => ({ bytes: new Uint8Array([0x50, 0x4b, 3, 4, 9, 9]).buffer, kind: 'sheet' }));
    await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('ダウンロード'));
  });

  it.each(['slides', 'document', 'sheet'] as const)('パスワードつきの資料（%s）は、そう伝える', async (kind) => {
    show(async () => ({ bytes: new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0]).buffer, kind }));
    expect((await screen.findByRole('alert')).textContent).toContain('パスワード');
  });
});
