import { render, screen } from '@testing-library/react';
import ExcelJS from 'exceljs';
import { afterEach, expect, it, vi } from 'vitest';
import { AttachmentLightbox } from './AttachmentLightbox';

afterEach(() => vi.unstubAllGlobals());

it('Excel などの添付も、ダウンロードせずに全画面で読める', async () => {
  const book = new ExcelJS.Workbook();
  book.addWorksheet('一覧').addRow(['中身']);
  const bytes = (await book.xlsx.writeBuffer()) as ArrayBuffer;
  vi.stubGlobal('fetch', vi.fn(async () => new Response(bytes)));
  render(
    <AttachmentLightbox items={[{ attachmentId: 'a1', mimeType: '', filename: '表.xlsx' }]} index={0} onIndexChange={() => undefined} onClose={() => undefined} />,
  );
  expect(await screen.findByText('中身')).toBeTruthy();
});
