import { BadRequestException } from '@nestjs/common';
import { EntityNotFoundError } from '../../domain';
import { AttachmentRegisterService } from './attachment-register.service';

const UPLOADED = 'https://x.public.blob.vercel-storage.com/attachments/p1/a.pdf';

/** 保管庫にあるのは、p1 にアップロードした a.pdf だけ */
const blob = {
  findUpload: jest.fn(async (projectId: string, url: string) =>
    projectId === 'p1' && url === UPLOADED ? { url: 'private-file:attachments/p1/a.pdf', size: 456 } : null,
  ),
} as any;

function makePrisma(existing?: any, inProject = true, shot: any = null) {
  const scope = () => ({ count: jest.fn(async () => (inProject ? 1 : 0)) });
  return {
    pageScreenshot: { findFirst: jest.fn(async () => shot) },
    projectPhase: scope(),
    task: scope(),
    businessFlow: scope(),
    informationType: scope(),
    attachment: {
      findFirst: jest.fn(async () => existing ?? null),
      count: jest.fn(async () => 0),
      create: jest.fn(async ({ data }: any) => ({ ...data })),
    },
  } as any;
}

describe('AttachmentRegisterService', () => {
  const input = {
    projectId: 'p1',
    blobUrl: UPLOADED,
    filename: 'a.pdf',
    mimeType: 'application/pdf',
    size: 123,
  };

  it('同じ blobUrl が既存ならそれを返す（冪等・create しない）', async () => {
    const prisma = makePrisma({ id: 'old1', blobUrl: 'private-file:attachments/p1/a.pdf', data: null });
    const svc = new AttachmentRegisterService(prisma, blob);
    const r = await svc.register(input);
    expect(r).toEqual({ id: 'old1' }); // 保管庫の場所と本体は返さない
    expect(prisma.attachment.create).not.toHaveBeenCalled();
  });

  it('未登録なら data=null・blobUrl・kind推定・url で作成', async () => {
    const prisma = makePrisma(null);
    const svc = new AttachmentRegisterService(prisma, blob);
    await svc.register(input);
    const arg = prisma.attachment.create.mock.calls[0][0].data;
    expect(arg.blobUrl).toBe('private-file:attachments/p1/a.pdf');
    expect(arg.size).toBe(456); // 送られてきた大きさではなく、保管庫にある実物の大きさ
    expect(arg.data).toBeNull();
    expect(arg.kind).toBe('PDF');
    expect(arg.url).toBe(`/api/attachments/${arg.id}/file`);
    expect(arg.projectId).toBe('p1');
  });

  it('image/* は IMAGE、その他は FILE', async () => {
    const prisma = makePrisma(null);
    const svc = new AttachmentRegisterService(prisma, blob);
    await svc.register({ ...input, mimeType: 'image/png' });
    expect(prisma.attachment.create.mock.calls[0][0].data.kind).toBe('IMAGE');
    await svc.register({ ...input, mimeType: 'application/zip' });
    expect(prisma.attachment.create.mock.calls[1][0].data.kind).toBe('FILE');
  });

  it('scope FK（taskId 等）を引き継ぐ', async () => {
    const prisma = makePrisma(null);
    const svc = new AttachmentRegisterService(prisma, blob);
    await svc.register({ ...input, taskId: 't9', flowId: 'f3' });
    const arg = prisma.attachment.create.mock.calls[0][0].data;
    expect(arg.taskId).toBe('t9');
    expect(arg.flowId).toBe('f3');
    expect(arg.phaseId).toBeNull();
  });

  it.each(['phaseId', 'taskId', 'flowId', 'informationTypeId'])(
    '別プロジェクトの %s には紐づけない',
    async (key) => {
      const prisma = makePrisma(null, false);
      const svc = new AttachmentRegisterService(prisma, blob);
      await expect(svc.register({ ...input, [key]: 'other' })).rejects.toThrow(EntityNotFoundError);
      expect(prisma.attachment.create).not.toHaveBeenCalled();
    },
  );

  it.each([
    ['よそのサイト', 'https://evil.example.com/attachments/p1/a.pdf'],
    ['ほかのプロジェクトのファイル', 'https://x.public.blob.vercel-storage.com/attachments/p2/a.pdf'],
    ['保存用の目印そのもの', 'private-file:attachments/p2/a.pdf'],
    ['LINE・Slack の原本', 'private-blob:external-materials/p1/i/a.pdf'],
    ['手元のファイル', 'file:///etc/passwd'],
    ['ほかのプロジェクトのスクリーンショット', '/api/page-screenshots/other/file'],
  ])('%s は登録しない', async (_name, blobUrl) => {
    const prisma = makePrisma(null);
    const svc = new AttachmentRegisterService(prisma, blob);
    await expect(svc.register({ ...input, blobUrl })).rejects.toThrow(BadRequestException);
    expect(prisma.attachment.create).not.toHaveBeenCalled();
  });

  it('スクリーンショットは、受け渡し口の場所を渡すと、元の画像を指す添付になる', async () => {
    const prisma = makePrisma(null, true, { blobUrl: 'private-file:screenshots/p1/a.png', size: 9 });
    const svc = new AttachmentRegisterService(prisma, blob);
    const made = await svc.register({
      ...input,
      mimeType: 'image/png',
      blobUrl: 'https://api.example.com/api/page-screenshots/s1/file?t=xxx',
    });
    expect(prisma.pageScreenshot.findFirst.mock.calls[0][0].where).toEqual({ id: 's1', projectId: 'p1' });
    expect(prisma.attachment.create.mock.calls[0][0].data).toMatchObject({ blobUrl: 'private-file:screenshots/p1/a.png', size: 9 });
    expect(made).not.toHaveProperty('blobUrl');
  });
});
