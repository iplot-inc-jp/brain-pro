import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import ExcelJS from 'exceljs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MeetingDocument } from '@/lib/meeting-documents';

vi.mock('@/lib/liveblocks.config', () => ({ RoomProvider: () => null }));
vi.mock('@liveblocks/react', () => ({ ClientSideSuspense: () => null }));
vi.mock('@liveblocks/react-tiptap', () => ({ useLiveblocksExtension: () => null }));
vi.mock('@liveblocks/react-tiptap/styles.css', () => ({}));
vi.mock('@/components/presence/RoomConnectionGuard', () => ({ RoomConnectionGuard: () => null }));

import MeetingDocPane from './MeetingDocPane';

const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const doc = {
  id: 'd1', projectId: 'p1', meetingId: 'm1', kind: 'GOOGLE_DOC', title: '課題の表',
  googleDocUrl: 'https://docs.google.com/spreadsheets/d/abc/edit', order: 0, roomId: 'r',
  googleTabs: { kind: 'spreadsheet', tabs: [{ id: '0', title: '一覧', index: 0, level: 0 }, { id: '7', title: '前提', index: 1, level: 0 }] },
} as MeetingDocument;

let connected: boolean;
let file: () => Response;
beforeEach(async () => {
  connected = true;
  const book = new ExcelJS.Workbook();
  book.addWorksheet('一覧').addRow(['項目の中身']);
  book.addWorksheet('前提').addRow(['前提の中身']);
  const bytes = (await book.xlsx.writeBuffer()) as ArrayBuffer;
  file = () => new Response(bytes, { headers: { 'Content-Type': XLSX } });
  vi.stubGlobal('fetch', vi.fn(async (input: string) => {
    const url = String(input);
    if (url.endsWith('/google-file')) return file();
    if (url.endsWith('/google-tabs')) return Response.json(doc);
    if (url.includes('share-accounts')) return Response.json({ accounts: [] });
    return Response.json({ connected, email: null, authUrl: 'https://accounts.example/auth' });
  }));
});
afterEach(() => vi.unstubAllGlobals());

const show = (gtab: string | null = null) =>
  render(<MeetingDocPane doc={doc} canEdit onSaveGoogleUrl={async () => undefined} gtab={gtab} onSelectTab={() => undefined} />);

describe('Google の資料', () => {
  it('Google の画面で見られないときは、Brain Pro が読んだ中身に切り替えられる', async () => {
    show('7');
    expect(screen.getByTitle('課題の表').tagName).toBe('IFRAME');
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'この画面で読む' }));
    expect(await screen.findByText('前提の中身')).toBeTruthy(); // 選んでいたシートを開く
    expect(screen.queryByTitle('課題の表')).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Google の画面' }));
    expect(screen.getByTitle('課題の表').tagName).toBe('IFRAME');
  });

  it('読めなかったときは、サーバーが返した理由をそのまま出す', async () => {
    file = () => Response.json({ message: 'この資料は共有されていません' }, { status: 400 });
    show();
    await userEvent.setup().click(await screen.findByRole('button', { name: 'この画面で読む' }));
    expect((await screen.findByRole('alert')).textContent).toContain('この資料は共有されていません');
  });

  it('Google から読む手段がないときは、切り替えを出さない', async () => {
    connected = false;
    show();
    await waitFor(() => expect(screen.getByRole('button', { name: /Google Driveと連携/ })).toBeTruthy());
    expect(screen.queryByRole('button', { name: 'この画面で読む' })).toBeNull();
  });
});
