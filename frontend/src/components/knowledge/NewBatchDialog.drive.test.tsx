import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NewBatchDialog } from './NewBatchDialog';

const FOLDER = 'https://drive.google.com/drive/folders/abc';
const SA = 'brainpro@example.iam.gserviceaccount.com';
let calls: { method: string; path: string; query: URLSearchParams; body: any }[];
/** drive/files の応答。クエリごとに変える */
let driveFiles: (query: URLSearchParams) => { status?: number; body: unknown };

beforeEach(() => {
  calls = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      const u = new URL(url);
      const path = u.pathname.replace('/api/', '');
      calls.push({ method: init?.method ?? 'GET', path, query: u.searchParams, body: init?.body ? JSON.parse(String(init.body)) : null });
      const reply = (status: number, body: unknown) => ({ ok: status < 400, status, json: async () => body, text: async () => JSON.stringify(body) });
      if (path.endsWith('/drive/files')) {
        const { status = 200, body } = driveFiles(u.searchParams);
        return reply(status, body);
      }
      if (path.endsWith('/drive/auth-url')) return reply(503, { message: '未設定' });
      if (path.endsWith('/ingestion-batches')) return reply(201, { id: 'b1' });
      return reply(200, []);
    }),
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const open = async () => {
  const onCreated = vi.fn();
  render(<NewBatchDialog open onClose={() => undefined} projectId="p1" settings={null} onCreated={onCreated} />);
  await userEvent.click(await screen.findByRole('tab', { name: /Google Drive/ }));
  return onCreated;
};

describe('Google Drive からの取り込み', () => {
  it('招待用アカウントだけのときは、共有したフォルダの URL を開いて選べる', async () => {
    driveFiles = (q) =>
      q.get('folderUrl') === FOLDER
        ? { body: { connected: false, email: null, via: 'SERVICE_ACCOUNT', serviceAccountEmail: SA, files: [{ id: 'f1', name: '定例.pdf', mimeType: 'application/pdf' }, { id: 'd1', name: '12月', isFolder: true }] } }
        : q.get('folderId') === 'd1'
          ? { body: { connected: false, email: null, via: 'SERVICE_ACCOUNT', serviceAccountEmail: SA, files: [{ id: 'f2', name: '議事録.docx' }] } }
          : { body: { connected: false, email: null, via: null, serviceAccountEmail: SA, files: [] } };
    const onCreated = await open();
    expect(await screen.findByText(SA)).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText('フォルダのURL'), FOLDER);
    await userEvent.click(screen.getByRole('button', { name: '開く' }));
    await userEvent.click(await screen.findByLabelText(/定例\.pdf/));
    // 中のフォルダにも進める
    await userEvent.click(screen.getByRole('button', { name: /12月/ }));
    await userEvent.click(await screen.findByLabelText(/議事録\.docx/));
    await userEvent.click(screen.getByRole('button', { name: '取り込みを開始' }));
    await waitFor(() => expect(onCreated).toHaveBeenCalledWith('b1'));
    const files = calls.find((c) => c.method === 'POST' && c.path.endsWith('/ingestion-batches'))!.body.files;
    expect(files.map((f: any) => [f.sourceType, f.sourceRef])).toEqual([['DRIVE', 'f1'], ['DRIVE', 'f2']]);
  });

  it('共有されていないフォルダは、理由を出して URL を直せる', async () => {
    driveFiles = (q) =>
      q.get('folderUrl')
        ? { status: 400, body: { message: 'このフォルダは共有されていません' } }
        : { body: { connected: false, email: null, via: null, serviceAccountEmail: SA, files: [] } };
    await open();
    await userEvent.type(await screen.findByLabelText('フォルダのURL'), FOLDER);
    await userEvent.click(screen.getByRole('button', { name: '開く' }));
    expect(await screen.findByText(/このフォルダは共有されていません/)).toBeInTheDocument();
    expect(screen.getByLabelText('フォルダのURL')).toHaveValue(FOLDER);
  });

  it('何も設定が無いときは、設定の場所を案内する', async () => {
    driveFiles = () => ({ status: 503, body: { message: '未設定' } });
    await open();
    expect(await screen.findByRole('link', { name: 'Google連携を設定する' })).toHaveAttribute(
      'href',
      '/dashboard/projects/p1/integrations#google',
    );
  });
});
