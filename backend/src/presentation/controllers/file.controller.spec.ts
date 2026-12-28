import { ConfigService } from '@nestjs/config';
import { APP_GUARD } from '@nestjs/core';
import { JwtModule, JwtService } from '@nestjs/jwt';
import * as fs from 'node:fs';
import { TOKEN_SERVICE } from '../../domain';
import { ApiKeyService } from '../../infrastructure/services/api-key.service';
import { BlobStorageService } from '../../infrastructure/services/blob-storage.service';
import { FakePrisma } from '../../infrastructure/services/fake-prisma.for-spec';
import { FileDeliveryService } from '../../infrastructure/services/file-delivery.service';
import { FILE_TICKET_SECONDS, FileTicketService } from '../../infrastructure/services/file-ticket.service';
import { JwtTokenService } from '../../infrastructure/services/jwt-token.service';
import { UserApiTokenService } from '../../infrastructure/services/user-api-token.service';
import { JwtAuthGuard } from '../guards/jwt-auth.guard';
import { AttachmentController } from './attachment.controller';
import { FileController } from './file.controller';
import { EDITOR, OUTSIDER, PJ, TestApi, VIEWER, seedPeople, startApi, uid } from './http-app.for-spec';

const A = uid(301);
const PUBLIC_BLOB = 'https://store1.public.blob.vercel-storage.com/screens/x/a.png';

/** 本物の認証ガードを付けて、受け渡し口を HTTP で呼ぶ。 */
describe('ファイルの受け渡し口', () => {
  let db: FakePrisma;
  let api: TestApi;
  let base: string;
  let jwt: JwtService;
  const upstream = jest.fn();
  const realFetch = global.fetch;

  const attach = (patch: Record<string, unknown> = {}, id = A) =>
    db.seed('attachment', {
      id, projectId: PJ, filename: '定例資料 12月.pdf', mimeType: 'application/pdf', kind: 'PDF', folder: null,
      url: `/api/attachments/${id}/file`, data: Buffer.from('0123456789'), blobUrl: null, ...patch,
    });
  const login = (userId: string) => ({ authorization: `Bearer ${jwt.sign({ sub: userId, email: 'a@example.com' })}` });
  const open = (path: string, headers: Record<string, string> = {}) =>
    realFetch(`${base}/${path}`, { headers, redirect: 'manual' });
  const ticketOf = async (userId: string): Promise<string> => {
    const res = await realFetch(`${base}/auth/file-ticket`, { method: 'POST', headers: login(userId) });
    expect(res.status).toBe(200);
    return ((await res.json()) as { ticket: string }).ticket;
  };

  beforeEach(async () => {
    db = new FakePrisma();
    seedPeople(db);
    const jwtModule = JwtModule.register({ secret: 'login-secret', signOptions: { expiresIn: '7d' } });
    api = await startApi(
      db,
      [FileController, AttachmentController],
      [
        ...(jwtModule.providers ?? []),
        JwtService,
        { provide: ConfigService, useValue: { get: () => 'login-secret' } },
        { provide: TOKEN_SERVICE, useClass: JwtTokenService },
        { provide: APP_GUARD, useClass: JwtAuthGuard },
        ApiKeyService,
        { provide: UserApiTokenService, useValue: { resolve: async () => ({ userId: EDITOR, scopeOrgId: null }) } },
        BlobStorageService,
        FileDeliveryService,
        FileTicketService,
      ],
    );
    base = await api.app.getUrl();
    jwt = api.app.get(JwtService);
    upstream.mockReset();
    global.fetch = upstream as unknown as typeof fetch;
  });
  afterEach(async () => {
    global.fetch = realFetch;
    await api.app.close();
  });

  it('ログインも券も無ければ開けない', async () => {
    attach();
    expect((await open(`attachments/${A}/file`)).status).toBe(401);
    expect((await open(`attachments/${A}/file?t=broken`)).status).toBe(401);
  });

  it('そのプロジェクトを見られる人は、ログインでも券でも開ける', async () => {
    attach();
    for (const res of [
      await open(`attachments/${A}/file`, login(VIEWER)),
      await open(`attachments/${A}/file?t=${await ticketOf(VIEWER)}`),
    ]) {
      expect(res.status).toBe(200);
      expect(await res.text()).toBe('0123456789');
      expect(res.headers.get('content-type')).toBe('application/pdf');
      expect(res.headers.get('content-disposition')).toMatch(/^inline;/);
      expect(res.headers.get('cache-control')).toBe('private, no-cache');
      expect(res.headers.get('referrer-policy')).toBe('no-referrer');
    }
  });

  it('見られない人には、無いときと同じ 404 を返す', async () => {
    attach();
    const missing = uid(999);
    for (const suffix of [{}, { t: await ticketOf(OUTSIDER) }]) {
      const query = 't' in suffix ? `?t=${suffix.t}` : '';
      const headers = query ? {} : login(OUTSIDER);
      const [hidden, none] = [
        await open(`attachments/${A}/file${query}`, headers),
        await open(`attachments/${missing}/file${query}`, headers),
      ];
      expect([hidden.status, none.status]).toEqual([404, 404]);
      const [a, b] = [(await hidden.json()) as any, (await none.json()) as any];
      expect([a.code, a.message.replace(A, '')]).toEqual([b.code, b.message.replace(missing, '')]);
    }
  });

  it('同じ会社の人でも、プロジェクトに登録されていなければ開けない', async () => {
    attach();
    const colleague = uid(14);
    db.seed('user', { id: colleague, email: 'c@example.com', password: 'x' });
    db.seed('organizationMember', { organizationId: uid(91), userId: colleague, role: 'MEMBER' });
    expect((await open(`attachments/${A}/file`, login(colleague))).status).toBe(404);
    expect((await open(`attachments/${A}/file?t=${await ticketOf(colleague)}`)).status).toBe(404);
  });

  it('券が生きていても、メンバーから外れたら開けない', async () => {
    attach();
    const ticket = await ticketOf(VIEWER);
    expect((await open(`attachments/${A}/file?t=${ticket}`)).status).toBe(200);
    await db.projectMember.deleteMany({ where: { userId: VIEWER } });
    await db.organizationMember.deleteMany({ where: { userId: VIEWER } });
    expect((await open(`attachments/${A}/file?t=${ticket}`)).status).toBe(404);
  });

  it('券はログインの代わりにならず、ログインの JWT は券の代わりにならない', async () => {
    attach();
    const ticket = await ticketOf(EDITOR);
    expect((await open(`attachments/${A}/file`, { authorization: `Bearer ${ticket}` })).status).toBe(401);
    // 券で開けるのはファイルの中身だけ
    expect((await open(`projects/${PJ}/attachments?t=${ticket}`)).status).toBe(401);
    expect((await realFetch(`${base}/auth/file-ticket?t=${ticket}`, { method: 'POST' })).status).toBe(401);
    // ログイン用の鍵で kind つきの JWT を作っても通らない
    const forged = jwt.sign({ sub: EDITOR, email: '', kind: 'file' });
    expect((await open(`attachments/${A}/file`, { authorization: `Bearer ${forged}` })).status).toBe(401);
    expect((await open(`attachments/${A}/file?t=${forged}`)).status).toBe(401);
    const session = login(EDITOR).authorization.slice('Bearer '.length);
    expect((await open(`attachments/${A}/file?t=${session}`)).status).toBe(401);
  });

  it('期限の切れた券では開けない', async () => {
    attach();
    const ticket = await ticketOf(VIEWER);
    const now = Date.now();
    const clock = jest.spyOn(Date, 'now').mockReturnValue(now + (FILE_TICKET_SECONDS + 5) * 1000);
    try {
      expect((await open(`attachments/${A}/file?t=${ticket}`)).status).toBe(401);
    } finally {
      clock.mockRestore();
    }
  });

  it('範囲を絞ったトークンからは、券を作れない', async () => {
    const payload = Buffer.from(JSON.stringify({ kind: 'user-api', sub: EDITOR, jti: 't' })).toString('base64url');
    const res = await realFetch(`${base}/auth/file-ticket`, { method: 'POST', headers: { authorization: `Bearer x.${payload}.x` } });
    expect(res.status).toBe(403);
  });

  it('download を付けると、元のファイル名で保存になる', async () => {
    attach();
    const res = await open(`attachments/${A}/file?download=1`, login(VIEWER));
    expect(res.headers.get('content-disposition')).toBe(
      `attachment; filename="download"; filename*=UTF-8''${encodeURIComponent('定例資料 12月.pdf')}`,
    );
  });

  it.each(['text/html', 'image/svg+xml', 'application/xhtml+xml', 'text/javascript', ''])(
    '%s は、画面で開かせずに保存にする',
    async (mimeType) => {
      attach({ mimeType });
      const res = await open(`attachments/${A}/file`, login(VIEWER));
      expect(res.headers.get('content-disposition')).toMatch(/^attachment;/);
      expect(res.headers.get('x-content-type-options')).toBe('nosniff');
    },
  );

  it('一部だけの読み出しと、変わっていないときの 304 に答える', async () => {
    attach();
    const part = await open(`attachments/${A}/file`, { ...login(VIEWER), range: 'bytes=2-4' });
    expect([part.status, await part.text(), part.headers.get('content-range')]).toEqual([206, '234', 'bytes 2-4/10']);
    expect((await open(`attachments/${A}/file`, { ...login(VIEWER), range: 'bytes=50-' })).status).toBe(416);

    const etag = part.headers.get('etag')!;
    expect((await open(`attachments/${A}/file`, { ...login(VIEWER), 'if-none-match': etag })).status).toBe(304);
    // 304 も、見られない人には返さない
    expect((await open(`attachments/${A}/file`, { ...login(OUTSIDER), 'if-none-match': etag })).status).toBe(404);
  });

  it.each([
    { folder: 'LINE・Slack', blobUrl: 'private-blob:external-materials/p/i/a.pdf' },
    { folder: 'LINE・Slack', blobUrl: null },
    { folder: '名前を変えた', blobUrl: 'private-blob:external-materials/p/i/a.pdf' },
    { folder: null, url: 'private-blob:external-materials/p/i/a.pdf' },
  ])('チャットから取り込んだ原本は、見られる人にも渡さない（%o）', async (patch) => {
    attach(patch);
    expect((await open(`attachments/${A}/file`, login(EDITOR))).status).toBe(404);
  });

  it('以前の公開の保管庫にあるファイルは、転送せずに中身を流す', async () => {
    attach({ data: null, blobUrl: PUBLIC_BLOB, mimeType: 'image/png' });
    upstream.mockResolvedValue(new Response('png!', { headers: { 'content-length': '4', 'content-type': 'text/html' } }));
    const res = await open(`attachments/${A}/file`, login(VIEWER));
    expect([res.status, await res.text()]).toEqual([200, 'png!']);
    expect(res.headers.get('location')).toBeNull();
    // 種類は、保管庫の返事ではなく登録したものを使う
    expect(res.headers.get('content-type')).toBe('image/png');
    expect(upstream).toHaveBeenCalledWith(PUBLIC_BLOB, expect.objectContaining({ redirect: 'manual' }));

    upstream.mockClear();
    expect((await open(`attachments/${A}/file`, login(OUTSIDER))).status).toBe(404);
    expect(upstream).not.toHaveBeenCalled();
  });

  it('動画の頭出しは、4MB ずつ保管庫へ取りに行く', async () => {
    attach({ data: null, blobUrl: PUBLIC_BLOB, mimeType: 'video/mp4' });
    upstream.mockResolvedValue(new Response('part', { status: 206, headers: { 'content-range': 'bytes 5-8/900', 'content-length': '4' } }));
    const res = await open(`attachments/${A}/file`, { ...login(VIEWER), range: 'bytes=5-' });
    expect(res.status).toBe(206);
    expect(res.headers.get('content-range')).toBe('bytes 5-8/900');
    expect(upstream.mock.calls[0][1].headers.range).toBe(`bytes=5-${5 + 4 * 1024 * 1024 - 1}`);
  });

  it('本体の無い添付は 404', async () => {
    attach({ data: null });
    expect((await open(`attachments/${A}/file`, login(VIEWER))).status).toBe(404);
    attach({ data: null, blobUrl: PUBLIC_BLOB }, uid(302));
    upstream.mockResolvedValue(new Response('no', { status: 404 }));
    expect((await open(`attachments/${uid(302)}/file`, login(VIEWER))).status).toBe(404);
  });

  it('画面の画像・スクリーンショット・ナレッジ文書・取り込みの原本も、同じ確認を通る', async () => {
    const id = uid(400);
    const file = fs.mkdtempSync(`${process.cwd()}/uploads-spec-`);
    const uploadDir = process.env.UPLOAD_DIR;
    process.env.UPLOAD_DIR = file;
    try {
      fs.writeFileSync(`${file}/a.png`, 'png');
      const row = { id, projectId: PJ, blobUrl: `file://${file}/a.png`, mimeType: 'image/png' };
      db.seed('screenImage', { ...row, filename: 'a.png', screenId: uid(401) });
      db.seed('pageScreenshot', { ...row, slug: '/orders', caption: '', source: 'UPLOAD', filePath: null });
      db.seed('knowledgeDocument', { ...row, title: 'a', sourceType: 'UPLOAD', ingestionFileId: null });
      db.seed('ingestionFile', { ...row, filename: 'a.png', sourceType: 'UPLOAD', batchId: uid(402) });
      for (const kind of ['screen-images', 'page-screenshots', 'knowledge-documents', 'ingestion-files']) {
        const [seen, hidden, nobody] = await Promise.all([
          open(`${kind}/${id}/file`, login(VIEWER)),
          open(`${kind}/${id}/file`, login(OUTSIDER)),
          open(`${kind}/${id}/file`),
        ]);
        expect([kind, seen.status, hidden.status, nobody.status]).toEqual([kind, 200, 404, 401]);
        expect(await seen.text()).toBe('png');
      }
    } finally {
      fs.rmSync(file, { recursive: true });
      if (uploadDir === undefined) delete process.env.UPLOAD_DIR;
      else process.env.UPLOAD_DIR = uploadDir;
    }
  });
});
