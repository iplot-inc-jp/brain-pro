import { createVerify, generateKeyPairSync } from 'node:crypto';
import { loadServiceAccount, parseServiceAccountKey, signServiceAccountAssertion } from './google-service-account';

const { privateKey, publicKey } = generateKeyPairSync('rsa', {
  modulusLength: 2048,
  publicKeyEncoding: { type: 'spki', format: 'pem' },
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
});
const account = { client_email: 'reader@example.iam.gserviceaccount.com', private_key: privateKey };
const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64');

describe('loadServiceAccount', () => {
  it('base64 の鍵 JSON（ipro-bot と同じ形式）から、招待先のアドレスを取り出す', () => {
    expect(loadServiceAccount(encode(account))?.email).toBe(account.client_email);
  });

  it('base64 にしていない JSON をそのまま貼っても読める', () => {
    expect(loadServiceAccount(JSON.stringify(account))?.email).toBe(account.client_email);
  });

  it.each([undefined, '', 'broken', encode({ client_email: 'a@b' })])(
    '未設定・壊れた値（%#）では null を返し、例外で他の機能を巻き込まない',
    (value) => expect(loadServiceAccount(value)).toBeNull(),
  );
});

describe('signServiceAccountAssertion', () => {
  it('Drive の読み取り専用で、1時間だけ有効な署名つきの要求を作る', () => {
    const now = 1_800_000_000;
    const jwt = signServiceAccountAssertion(loadServiceAccount(encode(account))!, now);
    const [header, payload, signature] = jwt.split('.');

    expect(JSON.parse(Buffer.from(payload, 'base64url').toString())).toEqual({
      iss: account.client_email,
      scope: 'https://www.googleapis.com/auth/drive.readonly',
      aud: 'https://oauth2.googleapis.com/token',
      iat: now,
      exp: now + 3600,
    });
    expect(
      createVerify('RSA-SHA256').update(`${header}.${payload}`).verify(publicKey, signature, 'base64url'),
    ).toBe(true);
  });
});

describe('parseServiceAccountKey', () => {
  const key = (over: object = {}) => JSON.stringify({ type: 'service_account', ...account, ...over });
  const ecKey = generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey.export({ type: 'pkcs8', format: 'pem' });

  it('Google Cloud でダウンロードした鍵の中身を読む（前後の空白と BOM は無視する）', () => {
    expect(parseServiceAccountKey(`\uFEFF\n${key()}\n`)).toEqual({ email: account.client_email, privateKey });
  });

  it.each([
    ['JSON ではない', 'SECRET-TEXT', '読み取れません'],
    ['オブジェクトではない', '["SECRET-TEXT"]', '読み取れません'],
    ['null', 'null', '読み取れません'],
    ['OAuth クライアントの JSON', JSON.stringify({ web: { client_secret: 'SECRET-TEXT' } }), 'サービスアカウントのキーではありません'],
    ['アドレスが無い', key({ client_email: undefined }), 'サービスアカウントのキーではありません'],
    ['サービスアカウントではないアドレス', key({ client_email: 'SECRET-TEXT@example.com' }), 'サービスアカウントのキーではありません'],
    ['秘密鍵が壊れている', key({ private_key: '-----BEGIN PRIVATE KEY-----\nSECRET-TEXT\n-----END PRIVATE KEY-----' }), '秘密鍵'],
    ['秘密鍵が RSA ではない', key({ private_key: ecKey }), '秘密鍵'],
  ])('%s → ネクストアクションが分かる文で断り、入力は文に含めない', (_name, input, expected) => {
    let message = '';
    try {
      parseServiceAccountKey(input);
    } catch (e) {
      message = (e as Error).message;
    }
    expect(message).toContain(expected);
    expect(message).not.toContain('SECRET-TEXT');
    expect(message).not.toContain('BEGIN');
  });
});
