import { KnowledgeIngestionService } from './knowledge-ingestion.service';

/** 取り込みの原本を取る部分だけを動かす（ほかの依存は使わない）。 */
function setup(downloadFile: jest.Mock) {
  const saved: string[] = [];
  const service = Object.assign(Object.create(KnowledgeIngestionService.prototype), {
    drive: { downloadFile, shareAccounts: async () => [{ kind: 'SERVICE_ACCOUNT', email: 'company@example.com' }] },
    blob: { save: async (path: string) => (saved.push(path), { url: 'https://blob.example.com/x' }) },
    logger: { warn: () => undefined },
    fileRepository: { save: async () => undefined },
  });
  const file = {
    id: 'f1',
    projectId: 'p1',
    sourceType: 'DRIVE',
    sourceRef: 'drive-file',
    filename: '議事録',
    mimeType: 'application/vnd.google-apps.document',
    blobUrl: null as string | null,
    update(patch: object) {
      Object.assign(this, patch);
    },
  };
  return { fetchBytes: () => service.fetchBytes(file), file, saved };
}

describe('Google ドライブからの取り込み', () => {
  it('会社のサービスアカウントも使って読む', async () => {
    const download = jest.fn(async () => ({ bytes: Buffer.from('x'), mimeType: 'application/pdf', filename: 'a.pdf' }));
    const { fetchBytes, file, saved } = setup(download);
    expect(await fetchBytes()).toMatchObject({ mimeType: 'application/pdf' });
    expect(download).toHaveBeenCalledWith('p1', 'drive-file', { serviceAccount: 'ORGANIZATION' });
    expect(saved).toEqual(['ingestion/p1/f1/議事録']);
    expect(file.blobUrl).toBe('https://blob.example.com/x');
  });

  it('読めなかったときは、招待するアドレスが分かる文で失敗にする', async () => {
    const { fetchBytes } = setup(jest.fn(async () => Promise.reject(new Error('Drive files.get(meta) に失敗しました（404）: {}'))));
    await expect(fetchBytes()).rejects.toThrow('company@example.com');
  });
});
