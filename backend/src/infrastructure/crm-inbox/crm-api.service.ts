import { BadGatewayException, BadRequestException, ConflictException, HttpException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../persistence/prisma/prisma.service';
import { CryptoService } from '../services/crypto.service';
import { assertSafeOutboundUrl } from '../services/url-safety';

/** CRM で見つけたお客様・案件。ID は CRM のもの。 */
export interface CrmHit {
  externalId: string;
  name: string;
  /** 見分けるために添える1行（所在地・案件の段階など） */
  sub: string | null;
}
export interface CrmDealHit extends CrmHit {
  customer: { externalId: string; name: string };
}

interface Reader {
  id: string;
  url: string;
  key: string;
  tokenEnc: string | null;
}
type Json = Record<string, unknown>;

const TIMEOUT_MS = 15_000;
/** 過去の分を頼む回数の上限（1回で最大 500 件）。 */
const MAX_PAGES = 20;
const WHERE = '会社の「CRM受信箱」';

/** こちらから CRM を読む。鍵は会社に1つで、会社の管理者が入れる。 */
@Injectable()
export class CrmApiService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly crypto: CryptoService,
  ) {}

  /** 使えることを確かめてから残す。 */
  async save(organizationId: string, input: { url: string; key: string }): Promise<void> {
    const row = await this.prisma.crmConnection.findUnique({ where: { organizationId }, select: { id: true } });
    if (!row) throw new NotFoundException('CRM の受信設定がまだありません。先に「受信設定を作成」を押してください');
    const url = originOf(input.url);
    const key = input.key.trim();
    if (!/^[\x21-\x7e]{8,500}$/.test(key)) throw new BadRequestException('APIキーの形式が違います。CRM で発行したキーを、そのまま貼り付けてください');
    try {
      const { rows } = await request(url, key, '/api/data/picker?kind=company');
      if (!Array.isArray(rows)) throw new CrmReplyError(404);
    } catch (error) {
      if (error instanceof CrmReplyError && error.status === 401) {
        throw new BadRequestException('CRM がこのキーを受け付けませんでした。CRM でキーが有効かを確認し、再度貼り付けてください');
      }
      if (error instanceof CrmReplyError) {
        throw new BadRequestException(`このアドレスに CRM が見つかりませんでした（${error.status}）。CRM を開いたときのアドレスを入力してください`);
      }
      throw error;
    }
    await this.prisma.crmConnection.update({
      where: { id: row.id },
      data: { apiUrl: url, apiKeyEnc: this.crypto.encrypt(key), apiError: null },
    });
  }

  async clear(organizationId: string): Promise<void> {
    await this.prisma.crmConnection.updateMany({ where: { organizationId }, data: { apiUrl: null, apiKeyEnc: null, apiError: null } });
  }

  /** as = 見る人のメールアドレス。渡すと、その人が CRM で見られる範囲だけになる。渡さないと、鍵の持ち主の範囲。 */
  async companies(organizationId: string, q: string, as?: string): Promise<CrmHit[]> {
    return (await this.search(organizationId, 'company', q, as)).rows.flatMap((row) => {
      const hit = hitOf(row.id, row.name);
      return hit ? [{ ...hit, sub: textOf(row.prefecture) ?? textOf(row.industry) }] : [];
    });
  }

  /** as を渡すと、その人が担当の案件を先に出す。 */
  async deals(organizationId: string, q: string, as?: string): Promise<CrmDealHit[]> {
    const { rows, name } = await this.search(organizationId, 'card', q, as);
    const same = (person: unknown) => !!name && textOf(person)?.replace(/\s/g, '') === name.replace(/\s/g, '');
    return [...rows.filter((row) => same(row.assignee)), ...rows.filter((row) => !same(row.assignee))].flatMap((row) => {
      const [hit, customer] = [hitOf(row.id, row.title), hitOf(row.companyId, row.companyName)];
      const person = textOf(row.assignee);
      const sub = [textOf(row.stage), person && `担当：${person}`].filter(Boolean).join('・');
      return hit && customer ? [{ ...hit, sub: sub || null, customer }] : [];
    });
  }

  /** このお客様の過去のチャットと議事録を、受け口へ送ってもらう。もう届いているものは二重にならない。 */
  async sendPast(organizationId: string, customerId: string, from: string): Promise<{ queued: number }> {
    const reader = await this.reader(organizationId);
    const path = '/api/data/webhook-destinations';
    const { items } = await this.call(reader, path);
    const token = reader.tokenEnc && this.crypto.decrypt(reader.tokenEnc);
    const place = 'CRM の「外部連携」';
    const to = listOf(items).find((item) => token && String(item.url).endsWith(`/${token}`));
    if (!to) throw new ConflictException(`${place}に、この受信URLがありません。会社の管理者が${WHERE}の URL とキーを CRM に貼り付けてください`);
    if (to.active !== true) throw new ConflictException(`${place}で、送信が停止中です。再開してから、再度取得してください`);
    const companyId = Number(customerId);
    if (to.allCompanies !== true && !listOf(to.companies).some((company) => String(company.id) === customerId)) {
      throw new ConflictException(`${place}の送信対象に、この顧客が含まれていません。CRM で追加してから、再度取得してください`);
    }
    let queued = 0;
    let cursor: string | null = null;
    for (let page = 0; page < MAX_PAGES; page += 1) {
      const reply = await this.call(reader, path, { op: 'backfill', id: to.id, from, companyId, ...(cursor ? { cursor } : {}) });
      queued += Number(reply.queued) || 0;
      cursor = textOf(reply.next);
      if (!cursor) break;
    }
    return { queued };
  }

  private async search(organizationId: string, kind: 'company' | 'card', q: string, as?: string): Promise<{ rows: Json[]; name: string | null }> {
    const params = new URLSearchParams({ kind, ...(q.trim() ? { q: q.trim() } : {}) });
    const reply = await this.call(await this.reader(organizationId), `/api/data/picker?${params}`, undefined, as);
    if (!as) return { rows: listOf(reply.rows), name: null };
    // その人の範囲で返した、と CRM が答えたときだけ使う（対応していない CRM は、鍵の持ち主の範囲＝すべてを返してしまう）
    const seen = (reply.as ?? {}) as Json;
    if (textOf(seen.email)?.toLowerCase() !== as.toLowerCase()) {
      throw new ConflictException('CRM がユーザーごとの表示範囲に未対応です。CRM が対応するまで、追加できるのは会社の管理者だけです');
    }
    if (seen.found !== true) throw new ConflictException(`CRM に ${as} のユーザーがいません。CRM に同じメールアドレスで登録すると、選択できます`);
    return { rows: listOf(reply.rows), name: textOf(seen.name) };
  }

  private async reader(organizationId: string): Promise<Reader> {
    const row = await this.prisma.crmConnection.findUnique({ where: { organizationId } });
    if (!row?.apiUrl || !row.apiKeyEnc) throw new ConflictException(`CRM の APIキーが未登録です。会社の管理者が${WHERE}で登録してください`);
    try {
      return { id: row.id, url: row.apiUrl, key: this.crypto.decrypt(row.apiKeyEnc), tokenEnc: row.tokenEnc };
    } catch {
      throw new ConflictException(`保存した CRM の APIキーを取得できませんでした。会社の管理者が${WHERE}で再設定してください`);
    }
  }

  /** 読めなかった理由を残し、また読めたら消す。 */
  private async call(reader: Reader, path: string, body?: Json, as?: string): Promise<Json> {
    try {
      const reply = await request(reader.url, reader.key, path, body, as);
      await this.note(reader.id, null);
      return reply;
    } catch (error) {
      const known = error instanceof CrmReplyError ? new BadGatewayException(REPLIES[error.status] ?? `CRM がエラーを返しました（${error.status}）`) : error;
      if (known instanceof HttpException && !(error instanceof CrmReplyError && error.status === 403)) await this.note(reader.id, known.message);
      throw known;
    }
  }

  private async note(id: string, apiError: string | null): Promise<void> {
    await this.prisma.crmConnection.updateMany({
      where: { id, ...(apiError === null ? { apiError: { not: null } } : {}) },
      data: { apiError },
    });
  }
}

const REPLIES: Record<number, string> = {
  401: `CRM の APIキーが無効になっています。会社の管理者が${WHERE}で再設定してください`,
  403: `CRM の会社管理者の APIキーが必要です。会社の管理者が${WHERE}で再設定してください`,
  429: 'CRM が混み合っています。しばらく待ってから、再度お試しください',
};

/** CRM は返事をしたが、うまくいかなかった。 */
class CrmReplyError extends Error {
  constructor(readonly status: number) {
    super(`CRM ${status}`);
  }
}

async function request(origin: string, key: string, path: string, body?: Json, as?: string): Promise<Json> {
  try {
    await assertSafeOutboundUrl(origin);
  } catch {
    throw new BadRequestException('このアドレスは使用できません。CRM を開いたときのアドレスを入力してください');
  }
  let response: Response;
  try {
    response = await fetch(`${origin}${path}`, {
      method: body ? 'POST' : 'GET',
      headers: {
        authorization: `Bearer ${key}`,
        accept: 'application/json',
        ...(body ? { 'content-type': 'application/json' } : {}),
        // URL は記録に残るので、メールアドレスはここで渡す
        ...(as ? { 'x-view-as': as } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
      // 転送には付いていかない（鍵を別の所へ渡さないため）
      redirect: 'manual',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (error) {
    const { name, cause } = error as Error & { cause?: { code?: string } };
    throw new BadGatewayException(
      name === 'TimeoutError' ? 'CRM から応答がありませんでした' : `CRM に接続できませんでした（${cause?.code ?? name}）`,
    );
  }
  if (!response.ok) throw new CrmReplyError(response.status);
  const reply: unknown = await response.json().catch(() => null);
  if (!reply || typeof reply !== 'object') throw new CrmReplyError(404);
  return reply as Json;
}

function originOf(value: string): string {
  try {
    const url = new URL(value.trim());
    if (url.protocol === 'https:') return url.origin;
  } catch {
    // 下で断る
  }
  throw new BadRequestException('CRM のアドレスは、https:// から入力してください');
}

const textOf = (value: unknown): string | null => (typeof value === 'string' && value.trim() ? value.trim() : null);
const listOf = (value: unknown): Json[] => (Array.isArray(value) ? value.filter((row) => row && typeof row === 'object') : []);

function hitOf(id: unknown, name: unknown): { externalId: string; name: string } | null {
  const text = textOf(name);
  return (typeof id === 'number' || typeof id === 'string') && text ? { externalId: String(id), name: text } : null;
}
