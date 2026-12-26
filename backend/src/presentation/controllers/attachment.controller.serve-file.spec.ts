import { AttachmentController } from './attachment.controller';

const setup = (row: Record<string, unknown>) => {
  const prisma = {
    attachment: {
      findUnique: jest.fn(async () => ({
        id: 'a1',
        folder: null,
        filename: '定例資料 12月.pptx',
        mimeType: 'application/vnd.ms-powerpoint',
        data: null,
        blobUrl: null,
        url: null,
        ...row,
      })),
    },
  };
  const headers: Record<string, string> = {};
  const res = {
    setHeader: (name: string, value: string) => (headers[name] = value),
    redirect: jest.fn(),
    send: jest.fn(),
  };
  return { controller: new AttachmentController(prisma as any, {} as any), res, headers };
};
const BLOB = 'https://store.public.blob.vercel-storage.com/x/a-1.pptx';

describe('添付ファイルの配信', () => {
  it('ふだんは、その場で開ける形で返す', async () => {
    const { controller, res, headers } = setup({ data: Buffer.from('x') });
    await controller.serveFile('a1', res as any);
    expect(headers['Content-Disposition']).toMatch(/^inline;/);
    expect(res.send).toHaveBeenCalled();
  });

  it('download を付けると、元のファイル名で保存になる', async () => {
    const { controller, res, headers } = setup({ data: Buffer.from('x') });
    await controller.serveFile('a1', res as any, '1');
    expect(headers['Content-Disposition']).toBe(
      `attachment; filename="download"; filename*=UTF-8''${encodeURIComponent('定例資料 12月.pptx')}`,
    );
  });

  it('保存先が Blob のときは、保存用の URL へ送る', async () => {
    const opened = setup({ blobUrl: BLOB });
    await opened.controller.serveFile('a1', opened.res as any);
    expect(opened.res.redirect).toHaveBeenCalledWith(302, BLOB);

    const saved = setup({ blobUrl: BLOB });
    await saved.controller.serveFile('a1', saved.res as any, '1');
    expect(saved.res.redirect).toHaveBeenCalledWith(302, `${BLOB}?download=1`);
  });
});
