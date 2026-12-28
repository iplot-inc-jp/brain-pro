import { createPrivateKey, createSign } from 'node:crypto';
import { ValidationError } from '../../../domain';

/**
 * Google のサービスアカウント（人ではなくシステム用のアカウント）。
 *
 * 会議の資料などを読むとき、利用者は Google 側の「共有」でこのアドレスを閲覧者に追加する。
 * 鍵は会社ごとに画面から登録する。登録の無い会社では環境変数 GOOGLE_SA_KEY_B64
 * （鍵 JSON を base64 にしたもの。ipro-bot と同じ形式）のアカウントを使う。
 */
export interface GoogleServiceAccount {
  email: string;
  privateKey: string;
}

const TOKEN_ENDPOINT = 'https://oauth2.googleapis.com/token';
const TOKEN_TIMEOUT_MS = 15_000;
const DRIVE_READONLY = 'https://www.googleapis.com/auth/drive.readonly';

/** 未設定・壊れた値なら null（この機能だけを無効にし、他の Google 連携は動かす）。 */
export function loadServiceAccount(raw: string | undefined): GoogleServiceAccount | null {
  const value = raw?.trim();
  if (!value) return null;
  try {
    const json = value.startsWith('{') ? value : Buffer.from(value, 'base64').toString('utf8');
    const parsed = JSON.parse(json) as { client_email?: string; private_key?: string };
    if (!parsed.client_email || !parsed.private_key) return null;
    return { email: parsed.client_email, privateKey: parsed.private_key };
  } catch {
    return null;
  }
}

/**
 * 画面で貼られた鍵ファイル（JSON）を読む。使えないものは、次にすることが分かる文で断る。
 * 入力には秘密鍵が入っているので、元の例外の文（入力の一部を含むことがある）は使わない。
 */
export function parseServiceAccountKey(keyJson: string): GoogleServiceAccount {
  let parsed: { type?: unknown; client_email?: unknown; private_key?: unknown } | null = null;
  try {
    parsed = JSON.parse(keyJson.trim());
  } catch {
    // 下でまとめて断る
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new ValidationError(
      'キーファイルの内容を読み取れません。Google Cloud でダウンロードした JSON ファイルの内容を、最初の { から最後の } まで貼り付けてください',
    );
  }
  const { type, client_email: email, private_key: privateKey } = parsed;
  if (
    type !== 'service_account' ||
    typeof email !== 'string' ||
    !/^[^\s@]+@[a-z0-9.-]+\.gserviceaccount\.com$/i.test(email) ||
    typeof privateKey !== 'string'
  ) {
    throw new ValidationError(
      'サービスアカウントのキーではありません。Google Cloud の「サービスアカウント」の「キー」で作成した JSON ファイルを使用してください',
    );
  }
  if (!isRsaPrivateKey(privateKey)) {
    throw new ValidationError(
      'キーファイルの秘密鍵を読み取れません。Google Cloud で新しいキー（JSON）を作成し、その内容を貼り付けてください',
    );
  }
  return { email, privateKey };
}

function isRsaPrivateKey(pem: string): boolean {
  try {
    return createPrivateKey(pem).asymmetricKeyType === 'rsa';
  } catch {
    return false;
  }
}

/** アクセストークンと引き換えるための署名つき JWT（RFC 7523）。 */
export function signServiceAccountAssertion(
  account: GoogleServiceAccount,
  nowSeconds = Math.floor(Date.now() / 1000),
): string {
  const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');
  const body = [
    encode({ alg: 'RS256', typ: 'JWT' }),
    encode({
      iss: account.email,
      scope: DRIVE_READONLY,
      aud: TOKEN_ENDPOINT,
      iat: nowSeconds,
      exp: nowSeconds + 3600,
    }),
  ].join('.');
  return `${body}.${createSign('RSA-SHA256').update(body).sign(account.privateKey, 'base64url')}`;
}

/** Google がアクセストークンを出さなかった。rejected = 鍵そのものが受け付けられない（つなぎ直しても直らない）。 */
export class ServiceAccountTokenError extends Error {
  constructor(
    message: string,
    readonly rejected: boolean,
  ) {
    super(message);
  }
}

/** 鍵をアクセストークンと引き換える。宛先は固定（鍵ファイルの token_uri は見ない）。 */
export async function requestServiceAccountToken(
  account: GoogleServiceAccount,
): Promise<{ value: string; expiresAt: number }> {
  let status = 0;
  let body: { access_token?: string; expires_in?: number; error?: unknown } = {};
  try {
    const res = await fetch(TOKEN_ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
        assertion: signServiceAccountAssertion(account),
      }).toString(),
      redirect: 'error',
      signal: AbortSignal.timeout(TOKEN_TIMEOUT_MS),
    });
    status = res.status;
    body = await res.json();
  } catch {
    // つながらない・応答が JSON ではない。下でまとめて失敗にする
  }
  if (status !== 200 || !body.access_token) {
    const code = typeof body.error === 'string' && /^[a-z_]{1,40}$/.test(body.error) ? body.error : '応答なし';
    throw new ServiceAccountTokenError(
      `サービスアカウントの認証に失敗しました（${status}）: ${code}`,
      status >= 400 && status < 500 && status !== 429,
    );
  }
  return { value: body.access_token, expiresAt: Date.now() + ((body.expires_in ?? 3600) - 60) * 1000 };
}
