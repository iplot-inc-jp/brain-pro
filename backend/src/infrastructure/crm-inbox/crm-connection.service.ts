import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { CrmConnection } from '@prisma/client';
import { PrismaService } from '../persistence/prisma/prisma.service';
import { CryptoService } from '../services/crypto.service';
import { hashWebhookToken, issueWebhookCredentials, webhookReceiverUrl } from '../services/webhook-credentials';

export interface CrmConnectionStatus {
  connected: boolean;
  active: boolean;
  lastReceivedAt: Date | null;
  lastError: string | null;
  createdAt: Date | null;
  /** こちらから CRM を読む設定。null = まだ入れていない（鍵は返さない）。 */
  api: { url: string; error: string | null } | null;
}

/** CRM に貼る2つ。 */
export interface CrmConnectionKeys {
  receiverUrl: string;
  secret: string;
}

export interface IssuedCrmConnection extends CrmConnectionStatus, CrmConnectionKeys {}

const NOT_CONNECTED: CrmConnectionStatus = {
  connected: false, active: false, lastReceivedAt: null, lastError: null, createdAt: null, api: null,
};
/** 続けて届くたびに同じ行を書き換えない。 */
const TOUCH_EVERY_MS = 5_000;

/** 会社に1つの、CRM からの受け口。 */
@Injectable()
export class CrmConnectionService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly crypto: CryptoService,
  ) {}

  async status(organizationId: string): Promise<CrmConnectionStatus> {
    const row = await this.prisma.crmConnection.findUnique({ where: { organizationId } });
    return row ? toStatus(row) : NOT_CONNECTED;
  }

  async create(organizationId: string, userId: string): Promise<IssuedCrmConnection> {
    if (await this.prisma.crmConnection.findUnique({ where: { organizationId }, select: { id: true } })) {
      throw new ConflictException('受信設定は作成済みです。URL とキーは「URL とキーを表示」で確認できます');
    }
    const issued = this.issue();
    const row = await this.prisma.crmConnection.create({
      data: { organizationId, createdById: userId, ...issued.stored },
    });
    return { ...toStatus(row), ...issued.shown };
  }

  /** 今の URL と鍵。 */
  async keys(organizationId: string): Promise<CrmConnectionKeys> {
    const row = await this.require(organizationId);
    const again = '「URL とキーを再発行」を押すと、新しい URL とキーが表示されます';
    if (!row.tokenEnc) throw new ConflictException(`この受信URLは保存されていないため、表示できません。${again}`);
    try {
      return {
        receiverUrl: webhookReceiverUrl('crm', this.crypto.decrypt(row.tokenEnc)),
        secret: this.crypto.decrypt(row.secretEnc),
      };
    } catch {
      throw new ConflictException(`保存した URL とキーを取得できませんでした。${again}`);
    }
  }

  /** 受信箱の中身と割り当てはそのままで、URL と鍵だけを替える。 */
  async rotate(organizationId: string): Promise<IssuedCrmConnection> {
    await this.require(organizationId);
    const issued = this.issue();
    const row = await this.prisma.crmConnection.update({
      where: { organizationId },
      data: { ...issued.stored, lastError: null },
    });
    return { ...toStatus(row), ...issued.shown };
  }

  async setActive(organizationId: string, active: boolean): Promise<CrmConnectionStatus> {
    await this.require(organizationId);
    return toStatus(await this.prisma.crmConnection.update({ where: { organizationId }, data: { active } }));
  }

  /** 受信箱ごと消す。プロジェクトへ写したチャットと会議は残る。 */
  async remove(organizationId: string): Promise<void> {
    await this.require(organizationId);
    await this.prisma.crmConnection.delete({ where: { organizationId } });
  }

  // ---- 受信 ----

  /** URL の token から受け口を引く。止めてあるときと、鍵を読めないときは null。 */
  async findByToken(token: string): Promise<{ id: string; secret: string } | null> {
    const row = await this.prisma.crmConnection.findUnique({ where: { tokenHash: hashWebhookToken(token) } });
    if (!row?.active) return null;
    let secret: string;
    try {
      secret = this.crypto.decrypt(row.secretEnc);
    } catch {
      return null;
    }
    // URL を残すようにする前に作った受け口も、届いたときに残して表示できるようにする
    if (!row.tokenEnc) {
      await this.prisma.crmConnection.updateMany({ where: { id: row.id }, data: { tokenEnc: this.crypto.encrypt(token) } });
    }
    return { id: row.id, secret };
  }

  async recordReceived(id: string): Promise<void> {
    await this.prisma.crmConnection.updateMany({
      where: {
        id,
        OR: [
          { lastReceivedAt: null },
          { lastReceivedAt: { lt: new Date(Date.now() - TOUCH_EVERY_MS) } },
          { lastError: { not: null } },
        ],
      },
      data: { lastReceivedAt: new Date(), lastError: null },
    });
  }

  async recordError(id: string, reason: string): Promise<void> {
    await this.prisma.crmConnection.updateMany({
      where: { id, OR: [{ lastError: null }, { lastError: { not: reason } }] },
      data: { lastError: reason },
    });
  }

  private async require(organizationId: string): Promise<CrmConnection> {
    const row = await this.prisma.crmConnection.findUnique({ where: { organizationId } });
    if (!row) throw new NotFoundException('CRM の受信設定がまだありません');
    return row;
  }

  private issue() {
    const { token, secret } = issueWebhookCredentials();
    return {
      stored: { tokenHash: hashWebhookToken(token), tokenEnc: this.crypto.encrypt(token), secretEnc: this.crypto.encrypt(secret) },
      shown: { receiverUrl: webhookReceiverUrl('crm', token), secret },
    };
  }
}

function toStatus(row: CrmConnection): CrmConnectionStatus {
  const { active, lastReceivedAt, lastError, createdAt, apiUrl, apiKeyEnc, apiError } = row;
  const api = apiUrl && apiKeyEnc ? { url: apiUrl, error: apiError } : null;
  return { connected: true, active, lastReceivedAt, lastError, createdAt, api };
}
