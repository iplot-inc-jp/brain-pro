import { generateKeyPairSync } from 'node:crypto';
import { DriveService } from './drive.service';
import { GoogleServiceAccountService } from './google-service-account.service';

jest.mock('../services/url-safety', () => ({
  assertSafeOutboundUrl: async (url: string) => new URL(url),
}));

const { privateKey } = generateKeyPairSync('rsa', {
  modulusLength: 2048,
  publicKeyEncoding: { type: 'spki', format: 'pem' },
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
});
const SA_EMAIL = 'reader@example.iam.gserviceaccount.com';
const COMPANY_EMAIL = 'company@example.iam.gserviceaccount.com';
const keyJson = (email: string) => JSON.stringify({ client_email: email, private_key: privateKey });
const ENV = ['GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET', 'GOOGLE_OAUTH_REDIRECT_URI', 'GOOGLE_SA_KEY_B64'];

/**
 * serviceAccount: 環境変数の、全社共通のアカウント / company: 会社が登録したアカウント
 * readable: ファイルを読めるアクセストークン（つないだ人=user / 全社共通=sa / 会社=company）
 */
function setup(opts: {
  oauth?: boolean;
  connected?: boolean;
  serviceAccount?: boolean;
  company?: boolean;
  readable: string[];
}) {
  for (const key of ENV) delete process.env[key];
  if (opts.oauth !== false) {
    process.env.GOOGLE_CLIENT_ID = 'id';
    process.env.GOOGLE_CLIENT_SECRET = 'secret';
    process.env.GOOGLE_OAUTH_REDIRECT_URI = 'https://example.com/cb';
  }
  if (opts.serviceAccount) {
    process.env.GOOGLE_SA_KEY_B64 = Buffer.from(keyJson(SA_EMAIL)).toString('base64');
  }
  const used: string[] = [];
  const issued: string[] = [];
  global.fetch = jest.fn(async (url: string, init: RequestInit) => {
    if (String(url).startsWith('https://oauth2.googleapis.com/token')) {
      const form = new URLSearchParams(String(init.body));
      const claims = form.get('assertion')?.split('.')[1];
      const token = !claims
        ? 'user'
        : JSON.parse(Buffer.from(claims, 'base64url').toString()).iss === SA_EMAIL
          ? 'sa'
          : 'company';
      issued.push(token);
      return new Response(JSON.stringify({ access_token: token, expires_in: 3600 }));
    }
    const token = (init.headers as Record<string, string>).Authorization.replace('Bearer ', '');
    used.push(token);
    if (!opts.readable.includes(token)) return new Response('not found', { status: 404 });
    if (String(url).includes('fields=')) {
      return new Response(JSON.stringify({ name: '定例資料', mimeType: 'application/vnd.google-apps.presentation' }));
    }
    return new Response('slides');
  }) as never;
  const connection = opts.connected ? { email: 'user@example.com', refreshTokenEnc: 'x' } : null;
  // 鍵を登録し直すと keyEnc が変わる。
  const company = { organizationId: 'o1', email: COMPANY_EMAIL, keyEnc: 'key-1', updatedAt: new Date() };
  const prisma = {
    driveConnection: { findFirst: async () => connection },
    project: { findUnique: async () => ({ organizationId: 'o1' }) },
    organizationGoogleServiceAccount: { findUnique: async () => (opts.company ? { ...company } : null) },
  } as never;
  const crypto = {
    decrypt: (value: string) => {
      if (value === 'broken') throw new Error('Unsupported state or unable to authenticate data');
      return value.startsWith('key-') ? keyJson(COMPANY_EMAIL) : 'refresh';
    },
  } as never;
  const service = new DriveService(prisma, crypto, new GoogleServiceAccountService(prisma, crypto));
  return { service, used, issued, company };
}

afterAll(() => ENV.forEach((key) => delete process.env[key]));

describe('DriveService: サービスアカウントでの読み取り', () => {
  it('接続したアカウントで読めないファイルは、招待されたサービスアカウントで読む', async () => {
    const { service, used } = setup({ connected: true, serviceAccount: true, readable: ['sa'] });
    const file = await service.downloadFile('p1', 'f1', { serviceAccount: 'ANY' });
    expect(file.filename).toBe('定例資料.pptx');
    expect(used).toEqual(['user', 'sa', 'sa']);
  });

  it('Google Drive を接続していなくても、サービスアカウントだけで読める', async () => {
    const { service } = setup({ oauth: false, serviceAccount: true, readable: ['sa'] });
    await expect(service.downloadFile('p1', 'f1', { serviceAccount: 'ANY' })).resolves.toMatchObject({
      filename: '定例資料.pptx',
    });
  });

  it('許可していない呼び出しでは、サービスアカウントを使わない', async () => {
    const { service, used } = setup({ connected: true, serviceAccount: true, readable: ['sa'] });
    await expect(service.downloadFile('p1', 'f1')).rejects.toThrow('404');
    expect(used).toEqual(['user']);
  });

  it('ナレッジ取り込みでは、会社が登録したアカウントだけを使う（全社共通のアカウントは使わない）', async () => {
    const own = setup({ oauth: false, serviceAccount: true, company: true, readable: ['company'] });
    await expect(own.service.downloadFile('p1', 'f1', { serviceAccount: 'ORGANIZATION' })).resolves.toMatchObject({
      filename: '定例資料.pptx',
    });
    const none = setup({ oauth: false, serviceAccount: true, readable: ['sa'] });
    await expect(none.service.downloadFile('p1', 'f1', { serviceAccount: 'ORGANIZATION' })).rejects.toThrow('未構成');
    expect(none.issued).toEqual([]);
  });

  it('会社が登録したアカウントがあれば、全社共通のアカウントより先に使う', async () => {
    const { service, used } = setup({ serviceAccount: true, company: true, readable: ['sa', 'company'] });
    await service.downloadFile('p1', 'f1', { serviceAccount: 'ANY' });
    expect(used).toEqual(['company', 'company']);
  });

  it('アクセストークンは使い回し、鍵が登録し直されたら取り直す', async () => {
    const { service, issued, company } = setup({ company: true, readable: ['company'] });
    const read = () => service.downloadFile('p1', 'f1', { serviceAccount: 'ANY' });
    await read();
    await read();
    expect(issued).toEqual(['company']);
    company.keyEnc = 'key-2';
    await read();
    expect(issued).toEqual(['company', 'company']);
  });

  it('保存した鍵を復号できないときは、全社共通のアカウントに黙って切り替えず、登録し直しを案内する', async () => {
    const { service, used, company } = setup({ serviceAccount: true, company: true, readable: ['sa'] });
    company.keyEnc = 'broken';
    await expect(service.downloadFile('p1', 'f1', { serviceAccount: 'ANY' })).rejects.toThrow(
      'サービスアカウントの鍵を読み出せません',
    );
    expect(used).toEqual([]);
  });

  it('どちらでも読めなければ、共有されていないことが分かる失敗にする', async () => {
    const { service } = setup({ connected: false, serviceAccount: true, readable: [] });
    await expect(service.downloadFile('p1', 'f1', { serviceAccount: 'ANY' })).rejects.toThrow('404');
  });
});

describe('DriveService.shareAccounts', () => {
  it('招待するアカウントを、サービスアカウントを先頭にして返す', async () => {
    const { service } = setup({ connected: true, serviceAccount: true, readable: [] });
    expect(await service.shareAccounts('p1')).toEqual([
      { kind: 'SERVICE_ACCOUNT', email: SA_EMAIL },
      { kind: 'CONNECTED_ACCOUNT', email: 'user@example.com' },
    ]);
  });

  it('どちらも無ければ空で返す', async () => {
    const { service } = setup({ readable: [] });
    expect(await service.shareAccounts('p1')).toEqual([]);
  });
});
