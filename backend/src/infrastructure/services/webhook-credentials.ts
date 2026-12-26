import { createHash, randomBytes } from 'node:crypto';

/** 外から受け取る Webhook の、URL に入れる token と署名の鍵。どちらも発行したときにだけ見せる。 */
export function issueWebhookCredentials(): { token: string; secret: string } {
  return {
    token: randomBytes(32).toString('base64url'),
    secret: randomBytes(32).toString('base64url'),
  };
}

/** DB に置くのは token そのものではなく、これ。 */
export function hashWebhookToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

/** 相手に渡す URL。PUBLIC_BASE_URL がない環境では /api から始まるパスになる。 */
export function webhookReceiverUrl(path: string, token: string): string {
  const baseUrl = (process.env.PUBLIC_BASE_URL ?? '').replace(/\/+$/, '');
  return `${baseUrl}/api/webhooks/${path}/${token}`;
}
