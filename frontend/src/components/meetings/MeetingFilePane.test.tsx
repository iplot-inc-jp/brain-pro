import { render, screen } from '@testing-library/react';
import ExcelJS from 'exceljs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MeetingDocument } from '@/lib/meeting-documents';
import { MeetingFilePane } from './MeetingFilePane';

const doc = (filename: string, mimeType = '') =>
  ({ id: 'd1', title: '', file: { attachmentId: 'a1', filename, mimeType, size: 1000, url: '/api/attachments/a1/file' } }) as MeetingDocument;

let fetched: string[];
beforeEach(async () => {
  fetched = [];
  const book = new ExcelJS.Workbook();
  book.addWorksheet('一覧').addRow(['見える']);
  const bytes = await book.xlsx.writeBuffer();
  vi.stubGlobal('fetch', vi.fn(async (url: string) => (fetched.push(String(url)), new Response(bytes as ArrayBuffer))));
});
afterEach(() => vi.unstubAllGlobals());

describe('アップロードした資料', () => {
  it('Excel は、ダウンロードしなくてもその場で読める', async () => {
    render(<MeetingFilePane doc={doc('表.xlsx')} />);
    expect(await screen.findByText('見える')).toBeTruthy();
    expect(fetched).toEqual([expect.stringMatching(/\/api\/attachments\/a1\/file$/)]);
    expect(screen.getByRole('link', { name: 'ダウンロード' })).toHaveAttribute('href', expect.stringMatching(/\?download=1$/));
  });

  it('PDF は今までどおり', () => {
    render(<MeetingFilePane doc={doc('提案.pdf')} />);
    expect(screen.getByTitle('提案.pdfの表示').tagName).toBe('IFRAME');
    expect(fetched).toEqual([]);
  });

  it('古い形式は、新しい形式で保存し直すよう伝える', () => {
    render(<MeetingFilePane doc={doc('昔.ppt', 'application/vnd.ms-powerpoint')} />);
    expect(screen.getByText(/古い形式/).textContent).toContain('.pptx');
    expect(fetched).toEqual([]);
  });
});
