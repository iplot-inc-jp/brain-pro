import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { put } from '@vercel/blob/client';
import { uploadProjectFile } from './upload';

vi.mock('@vercel/blob/client', () => ({ put: vi.fn() }));

const file = new File(['x'], '見積.pdf', { type: 'application/pdf' });
let permit: object;
const sent: Array<[string, any]> = [];

beforeEach(() => {
  sent.length = 0;
  permit = { clientToken: 'vercel_blob_client_x', access: 'private' };
  vi.mocked(put).mockReset().mockResolvedValue({ url: 'https://s.private.blob.vercel-storage.com/attachments/p1/a.pdf' } as never);
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit) => {
    sent.push([url.replace(/^.*\/api/, ''), JSON.parse(String(init.body))]);
    return Response.json(url.endsWith('/upload-token') ? permit : { id: 'a1' });
  }));
});
afterEach(() => vi.unstubAllGlobals());

describe('ファイルのアップロード', () => {
  it('プロジェクトの場所へ、サーバーが決めた保管庫に送って登録する', async () => {
    expect(await uploadProjectFile('p1', file, { taskId: 't1' })).toEqual({ id: 'a1' });
    expect(vi.mocked(put).mock.calls[0]).toEqual([
      'attachments/p1/見積.pdf', file, { access: 'private', token: 'vercel_blob_client_x', contentType: 'application/pdf' },
    ]);
    expect(sent[0]).toEqual(['/projects/p1/blob/upload-token', expect.objectContaining({ payload: expect.objectContaining({ pathname: 'attachments/p1/見積.pdf' }) })]);
    expect(sent[1]).toEqual(['/projects/p1/attachments/register-blob', expect.objectContaining({ taskId: 't1', filename: '見積.pdf' })]);
  });

  it('直接送れない環境では、サーバー経由で送る', async () => {
    permit = { enabled: false };
    const viaServer = vi.fn(async () => ({ id: 'a2' }));
    expect(await uploadProjectFile('p1', file, {}, viaServer)).toEqual({ id: 'a2' });
    expect(put).not.toHaveBeenCalled();
  });
});
