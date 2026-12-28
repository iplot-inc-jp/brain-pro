import { BlobUploadController } from './blob-upload.controller';

const user = { id: 'u1', email: '' };
const ask = (pathname: string) => ({
  type: 'blob.generate-client-token',
  payload: { pathname, clientPayload: null, multipart: false },
});

describe('直接アップロードの許可', () => {
  const make = (store: unknown) => {
    const access = { assertPrincipalAccess: jest.fn(async () => undefined) };
    const blob = {
      directUpload: () => store,
      isUploadPath: (projectId: string, pathname: string) => pathname.startsWith(`attachments/${projectId}/`),
    };
    return { access, controller: new BlobUploadController(access as any, {} as any, blob as any) };
  };
  // 保管庫の ID だけが決まった形の、使えないトークン
  const store = { access: 'private', token: 'vercel_blob_rw_store1_secret' };

  it('どちらの保管庫へ送るかを、許可と一緒に返す', async () => {
    const { controller, access } = make(store);
    const result: any = await controller.token(user, 'p1', { headers: {} } as any, ask('attachments/p1/a.pdf'));
    expect(result).toMatchObject({ type: 'blob.generate-client-token', access: 'private' });
    expect(result.clientToken).toMatch(/^vercel_blob_client_store1_/);
    expect(access.assertPrincipalAccess).toHaveBeenCalledWith(user, 'p1', 'edit');
  });

  it('ほかのプロジェクトの場所や、決まった場所の外には送らせない', async () => {
    const { controller } = make(store);
    for (const pathname of ['a.pdf', 'attachments/p2/a.pdf', 'external-materials/p1/a.pdf']) {
      await expect(controller.token(user, 'p1', { headers: {} } as any, ask(pathname))).rejects.toThrow('attachments/p1/');
    }
  });

  it('保管庫が無い環境では、サーバー経由で送るよう知らせる', async () => {
    expect(await make(null).controller.token(user, 'p1', {} as any, {})).toEqual({ enabled: false });
  });
});
