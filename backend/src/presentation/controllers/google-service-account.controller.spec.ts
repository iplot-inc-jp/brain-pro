import { generateKeyPairSync } from 'node:crypto';
import { FakePrisma } from '../../infrastructure/services/fake-prisma.for-spec';
import { CryptoService } from '../../infrastructure/services/crypto.service';
import { DriveService } from '../../infrastructure/knowledge/drive.service';
import { GoogleServiceAccountService } from '../../infrastructure/knowledge/google-service-account.service';
import { DriveController } from './drive.controller';
import { GoogleServiceAccountController } from './google-service-account.controller';
import { EDITOR, OTHER_PJ, OUTSIDER, PJ, TestApi, VIEWER, seedPeople, startApi, uid } from './http-app.for-spec';

jest.mock('../../infrastructure/services/url-safety', () => ({
  assertSafeOutboundUrl: async (url: string) => new URL(url),
}));

const ORG = uid(91);
const OTHER_ORG = uid(92);
const ADMIN = uid(21);
const SUPER = uid(22);
const SYSTEM_EMAIL = 'system@example.iam.gserviceaccount.com';
const COMPANY_EMAIL = 'company@example.iam.gserviceaccount.com';
const NEW_EMAIL = 'new@example.iam.gserviceaccount.com';
const ENV = ['GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET', 'GOOGLE_OAUTH_REDIRECT_URI', 'GOOGLE_SA_KEY_B64'];

const privateKey = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({
  type: 'pkcs8',
  format: 'pem',
}) as string;
const keyFor = (email: string) =>
  JSON.stringify({ type: 'service_account', client_email: email, private_key: privateKey });

const FOLDER = 'folder0000000001';
const DOC = 'document00000001';
const SHEET = 'spreadsheet00001';
const PDF = 'pdffile000000001';
const EMPTY = 'folder0000000002';
const APPS = 'application/vnd.google-apps.';
const docUrl = (id: string) => `https://docs.google.com/document/d/${id}/edit`;
const folderUrl = (id: string) => `https://drive.google.com/drive/folders/${id}`;

const realFetch = global.fetch;
let db: FakePrisma;
let api: TestApi;
let google: {
  /** ファイルごとに、読めるアカウント（人は 'user'）を持つ。 */
  files: Record<string, { name: string; mimeType: string; parent?: string; readers: string[] }>;
  tokens: string[];
  tokenStatus: number;
  driveError: { status: number; body: string } | null;
};

/** Google の代わり。トークンはアカウントのアドレスそのもの。 */
async function fakeGoogle(url: URL, init: RequestInit = {}): Promise<Response> {
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
  if (url.host === 'oauth2.googleapis.com') {
    const form = new URLSearchParams(String(init.body));
    const who =
      form.get('grant_type') === 'refresh_token'
        ? 'user'
        : JSON.parse(Buffer.from(form.get('assertion')!.split('.')[1], 'base64url').toString()).iss;
    google.tokens.push(who);
    return google.tokenStatus === 200
      ? json({ access_token: who, expires_in: 3600 })
      : json({ error: 'invalid_grant', error_description: 'Invalid JWT Signature.' }, google.tokenStatus);
  }
  if (google.driveError) return new Response(google.driveError.body, { status: google.driveError.status });
  const who = (init.headers as Record<string, string>).Authorization.replace('Bearer ', '');
  const id = url.pathname.split('/files/')[1];
  if (!id) {
    const parent = /'([^']+)' in parents/.exec(url.searchParams.get('q')!)?.[1];
    return json({
      files: Object.entries(google.files)
        .filter(([, f]) => f.readers.includes(who) && (!parent || f.parent === parent))
        .map(([fileId, f]) => ({ id: fileId, name: f.name, mimeType: f.mimeType })),
    });
  }
  const file = google.files[id];
  return file?.readers.includes(who)
    ? json({ id, name: file.name, mimeType: file.mimeType })
    : json({ error: { message: 'File not found' } }, 404);
}

/** env: 全社共通のアカウント / oauth: 個人のアカウントをつなぐ機能 */
async function start(opts: { env?: boolean; oauth?: boolean; connected?: boolean } = {}) {
  for (const name of ENV) delete process.env[name];
  if (opts.env) process.env.GOOGLE_SA_KEY_B64 = Buffer.from(keyFor(SYSTEM_EMAIL)).toString('base64');
  if (opts.oauth || opts.connected) {
    process.env.GOOGLE_CLIENT_ID = 'id';
    process.env.GOOGLE_CLIENT_SECRET = 'secret';
    process.env.GOOGLE_OAUTH_REDIRECT_URI = 'https://example.com/cb';
  }
  api = await startApi(
    db,
    [GoogleServiceAccountController, DriveController],
    [CryptoService, GoogleServiceAccountService, DriveService],
  );
  if (opts.connected) {
    db.seed('driveConnection', {
      projectId: PJ,
      email: 'person@example.com',
      refreshTokenEnc: new CryptoService().encrypt('refresh'),
    });
  }
}

const route = `organizations/${ORG}/google-service-account`;
const register = (email = COMPANY_EMAIL, user = ADMIN) => api.call(user, 'PUT', route, { keyJson: keyFor(email) });
const check = (url: string, user = EDITOR) => api.call(user, 'POST', `projects/${PJ}/google-check`, { url });
const list = (query = '', user = VIEWER) => api.call(user, 'GET', `projects/${PJ}/drive/files${query}`);

beforeEach(() => {
  db = new FakePrisma();
  seedPeople(db);
  db.seed('projectMember', { projectId: OTHER_PJ, userId: OUTSIDER, accessLevel: 'EDIT' });
  db.seed('user', { id: ADMIN, email: 'admin@example.com', password: 'x' });
  db.seed('user', { id: SUPER, email: 'super@example.com', password: 'x', isSuperAdmin: true });
  db.seed('organizationMember', { organizationId: ORG, userId: ADMIN, role: 'ADMIN' });
  google = {
    files: {
      [FOLDER]: { name: '共有フォルダ', mimeType: `${APPS}folder`, readers: [COMPANY_EMAIL, SYSTEM_EMAIL] },
      [EMPTY]: { name: '空のフォルダ', mimeType: `${APPS}folder`, readers: [COMPANY_EMAIL] },
      [DOC]: { name: '議事録', mimeType: `${APPS}document`, parent: FOLDER, readers: [COMPANY_EMAIL, SYSTEM_EMAIL] },
      [SHEET]: { name: '一覧', mimeType: `${APPS}spreadsheet`, parent: FOLDER, readers: [COMPANY_EMAIL, SYSTEM_EMAIL] },
      [PDF]: { name: '提案書.pdf', mimeType: 'application/pdf', readers: ['user'] },
    },
    tokens: [],
    tokenStatus: 200,
    driveError: null,
  };
  global.fetch = ((input: string | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    return url.hostname === '127.0.0.1' ? realFetch(input, init) : fakeGoogle(url, init);
  }) as typeof fetch;
});
afterEach(() => api?.app.close());
afterAll(() => {
  global.fetch = realFetch;
  for (const name of ENV) delete process.env[name];
});

describe('会社の Google サービスアカウントの登録', () => {
  it('登録が無ければ null を返し、管理できるかを添える', async () => {
    await start();
    expect((await api.call(VIEWER, 'GET', route)).body).toEqual({ account: null, canManage: false });
    expect((await api.call(ADMIN, 'GET', route)).body).toEqual({ account: null, canManage: true });
    expect((await api.call(SUPER, 'GET', route)).body).toEqual({ account: null, canManage: true });
    expect((await api.call(OUTSIDER, 'GET', route)).status).toBe(403);
  });

  it('会社の登録が無いときは、システムのアカウントを返す', async () => {
    await start({ env: true });
    expect((await api.call(VIEWER, 'GET', route)).body.account).toEqual({
      email: SYSTEM_EMAIL,
      source: 'SYSTEM',
      updatedAt: null,
    });
  });

  it('会社の管理者が登録すると、実際に使えるかを Google に確かめてから、暗号化して保存する', async () => {
    await start({ env: true });
    const saved = await register();
    expect(saved.status).toBe(200);
    expect(saved.body).toEqual({
      account: { email: COMPANY_EMAIL, source: 'ORGANIZATION', updatedAt: expect.any(String) },
      canManage: true,
    });
    expect(google.tokens).toEqual([COMPANY_EMAIL]);
    const [row] = await db.organizationGoogleServiceAccount.findMany({});
    expect(row).toMatchObject({ organizationId: ORG, email: COMPANY_EMAIL, createdById: ADMIN });
    expect(JSON.stringify(row)).not.toContain('PRIVATE KEY');
    expect((await api.call(VIEWER, 'GET', route)).body).toEqual({ ...saved.body, canManage: false });
  });

  it('登録し直すと置き換わる（1社に1つ）', async () => {
    await start();
    await register();
    expect((await register(NEW_EMAIL, SUPER)).body.account.email).toBe(NEW_EMAIL);
    expect(await db.organizationGoogleServiceAccount.count({})).toBe(1);
  });

  it('外すとシステムのアカウントに戻る。登録が無いときに外しても失敗にしない', async () => {
    await start({ env: true });
    await register();
    expect((await api.call(ADMIN, 'DELETE', route)).status).toBe(204);
    expect((await api.call(ADMIN, 'DELETE', route)).status).toBe(204);
    expect((await api.call(ADMIN, 'GET', route)).body.account.source).toBe('SYSTEM');
  });

  it('管理者でない人と、別の会社の人は、登録も解除もできない', async () => {
    await start();
    await register();
    for (const user of [EDITOR, OUTSIDER]) {
      expect((await register(NEW_EMAIL, user)).status).toBe(403);
      expect((await api.call(user, 'DELETE', route)).status).toBe(403);
    }
    expect((await api.call(ADMIN, 'PUT', `organizations/${OTHER_ORG}/google-service-account`, { keyJson: keyFor(NEW_EMAIL) })).status).toBe(403);
    expect((await api.call(VIEWER, 'GET', route)).body.account.email).toBe(COMPANY_EMAIL);
  });

  it('無い会社は 404', async () => {
    await start();
    expect((await api.call(SUPER, 'PUT', `organizations/${uid(99)}/google-service-account`, { keyJson: keyFor(NEW_EMAIL) })).status).toBe(404);
  });

  it.each([
    ['読み取れない中身', 'SECRET-TEXT'],
    ['長すぎる中身', 'SECRET-TEXT'.repeat(3000)],
    ['空', ''],
  ])('%s は 400。応答に入力を含めない', async (_name, keyJson) => {
    await start();
    const res = await api.call(ADMIN, 'PUT', route, { keyJson });
    expect(res.status).toBe(400);
    expect(JSON.stringify(res.body)).not.toContain('SECRET-TEXT');
    expect(google.tokens).toEqual([]);
  });

  it.each([
    [400, '受け付けません'],
    [503, '接続できず'],
  ])('Google の答えが %s のときは 400 にして、保存しない', async (status, message) => {
    await start();
    google.tokenStatus = status;
    const res = await register();
    expect(res.status).toBe(400);
    expect(res.body.message).toContain(message);
    expect(await db.organizationGoogleServiceAccount.count({})).toBe(0);
  });
});

describe('google-share-accounts', () => {
  const shared = (user: string, projectId: string) => api.call(user, 'GET', `projects/${projectId}/google-share-accounts`);

  it('会社のアカウントを返し、登録していない会社にはシステムのアカウントを返す', async () => {
    await start({ env: true, connected: true });
    await register();
    expect((await shared(VIEWER, PJ)).body.accounts).toEqual([
      { kind: 'SERVICE_ACCOUNT', email: COMPANY_EMAIL },
      { kind: 'CONNECTED_ACCOUNT', email: 'person@example.com' },
    ]);
    expect((await shared(OUTSIDER, OTHER_PJ)).body.accounts).toEqual([{ kind: 'SERVICE_ACCOUNT', email: SYSTEM_EMAIL }]);
  });
});

describe('google-check（URL を読めるか確かめる）', () => {
  it('会社のアカウントで読めれば、名前と種類を返す', async () => {
    await start();
    await register();
    const res = await check(docUrl(DOC));
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      ok: true,
      name: '議事録',
      mimeType: `${APPS}document`,
      kind: 'document',
      via: 'SERVICE_ACCOUNT',
    });
    expect((await check(folderUrl(FOLDER))).body).toMatchObject({ ok: true, kind: 'folder', name: '共有フォルダ' });
  });

  it('つないだアカウントで読めれば、そちらを使ったと返す', async () => {
    await start({ connected: true });
    await register();
    expect((await check(`https://drive.google.com/file/d/${PDF}/view`)).body).toMatchObject({
      ok: true,
      kind: 'file',
      via: 'CONNECTED_ACCOUNT',
    });
  });

  it('編集できない人は使えない。url が無い要求は 400', async () => {
    await start();
    expect((await check(docUrl(DOC), VIEWER)).status).toBe(403);
    expect((await api.call(EDITOR, 'POST', `projects/${PJ}/google-check`, {})).status).toBe(400);
  });

  it('Google の URL でなければ BAD_URL', async () => {
    await start({ env: true });
    expect((await check('https://example.com/a')).body).toMatchObject({ ok: false, reason: 'BAD_URL' });
  });

  it('読むアカウントが無ければ NO_ACCOUNT', async () => {
    await start();
    const { body } = await check(docUrl(DOC));
    expect(body).toMatchObject({ ok: false, reason: 'NO_ACCOUNT' });
    expect(body.message).toContain('会社の管理者');
  });

  it('共有されていなければ NOT_SHARED と、招待するアドレス', async () => {
    await start();
    await register();
    const { body } = await check(docUrl('unknownfile00001'));
    expect(body).toMatchObject({ ok: false, reason: 'NOT_SHARED' });
    expect(body.message).toContain(COMPANY_EMAIL);
  });

  it('Google Cloud 側で API が使えなければ API_DISABLED', async () => {
    await start();
    await register();
    google.driveError = {
      status: 403,
      body: JSON.stringify({ error: { message: 'Google Drive API has not been used in project 1 before or it is disabled.' } }),
    };
    expect((await check(docUrl(DOC))).body).toMatchObject({ ok: false, reason: 'API_DISABLED' });
  });

  it('そのほかの失敗は ERROR。Google の英語の応答をそのまま見せない', async () => {
    await start();
    await register();
    google.driveError = { status: 500, body: 'backendError' };
    const { body } = await check(docUrl(DOC));
    expect(body).toMatchObject({ ok: false, reason: 'ERROR' });
    expect(body.message).not.toContain('backendError');
  });

  it('システムのアカウントでは、URL で指した1ファイルだけ読める。フォルダは会社の登録が必要', async () => {
    await start({ env: true });
    expect((await check(docUrl(DOC))).body).toMatchObject({ ok: true, via: 'SERVICE_ACCOUNT' });
    for (const url of [folderUrl(FOLDER), `https://drive.google.com/open?id=${FOLDER}`]) {
      const { body } = await check(url);
      expect(body).toMatchObject({ ok: false, reason: 'NO_ACCOUNT' });
      expect(JSON.stringify(body)).not.toContain('共有フォルダ');
    }
  });
});

describe('drive/files（フォルダの中身）', () => {
  it('個人のアカウントをつないでいなくても、会社のアカウントで共有フォルダを開ける', async () => {
    await start();
    await register();
    const byUrl = await list(`?folderUrl=${encodeURIComponent(folderUrl(FOLDER))}`);
    expect(byUrl.status).toBe(200);
    expect(byUrl.body).toMatchObject({
      connected: false,
      email: null,
      via: 'SERVICE_ACCOUNT',
      serviceAccountEmail: COMPANY_EMAIL,
    });
    expect(byUrl.body.files.map((f: { id: string }) => f.id)).toEqual([DOC, SHEET]);
    expect((await list(`?folderId=${FOLDER}`)).body).toEqual(byUrl.body);
  });

  it('フォルダを指定しなければ、一覧は空で、招待するアドレスだけ返す', async () => {
    await start();
    await register();
    expect((await list()).body).toEqual({
      connected: false,
      email: null,
      files: [],
      via: null,
      serviceAccountEmail: COMPANY_EMAIL,
    });
  });

  it('システムのアカウントではフォルダを開かせない（ほかの会社が共有したものが見えてしまうため）', async () => {
    await start({ env: true, oauth: true });
    expect((await list(`?folderId=${FOLDER}`)).body).toEqual({
      connected: false,
      email: null,
      files: [],
      via: null,
      serviceAccountEmail: null,
    });
    expect(google.tokens).toEqual([]);
  });

  it('ほかの会社の登録は使わない', async () => {
    await start({ oauth: true });
    await register();
    const res = await api.call(OUTSIDER, 'GET', `projects/${OTHER_PJ}/drive/files?folderId=${FOLDER}`);
    expect(res.body).toMatchObject({ files: [], serviceAccountEmail: null });
  });

  it('つないだアカウントで開けないフォルダは、会社のアカウントで開く', async () => {
    await start({ connected: true });
    await register();
    expect((await list(`?folderId=${FOLDER}`)).body).toMatchObject({
      connected: true,
      email: 'person@example.com',
      via: 'SERVICE_ACCOUNT',
      files: [{ id: DOC }, { id: SHEET }],
    });
    expect((await list()).body).toMatchObject({ via: 'CONNECTED_ACCOUNT', files: [{ id: PDF }] });
  });

  it('空のフォルダは空で返し、共有されていないフォルダは招待を案内する', async () => {
    await start();
    await register();
    expect((await list(`?folderId=${EMPTY}`)).body).toMatchObject({ via: 'SERVICE_ACCOUNT', files: [] });
    const res = await list('?folderId=unknownfolder001');
    expect(res.status).toBe(400);
    expect(res.body.message).toContain(COMPANY_EMAIL);
  });

  it('フォルダではない URL は 400', async () => {
    await start();
    await register();
    for (const url of [docUrl(DOC), 'https://example.com/', `https://drive.google.com/open?id=${DOC}`]) {
      const res = await list(`?folderUrl=${encodeURIComponent(url)}`);
      expect([url, res.status]).toEqual([url, 400]);
      expect(res.body.message).toContain('フォルダ');
    }
  });

  it('読むアカウントが1つも用意されていなければ 503 のまま', async () => {
    await start();
    expect((await list()).status).toBe(503);
  });
});
