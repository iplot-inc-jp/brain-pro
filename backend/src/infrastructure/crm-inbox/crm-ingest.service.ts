import { Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../persistence/prisma/prisma.service';
import type { CrmContentEvent } from './crm-event';
import { CrmPlacementService, targetProjectId } from './crm-placement.service';

/** Prisma のエラー: 一意制約の重複・書き込みの競合。 */
const COLLISIONS = ['P2002', 'P2034'];
const MAX_ATTEMPTS = 4;

/** 届いた1件を受信箱に置き、割り当て先が決まっていればそのプロジェクトへ写す。 */
@Injectable()
export class CrmIngestService {
  private readonly logger = new Logger(CrmIngestService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly placement: CrmPlacementService,
  ) {}

  async receive(connectionId: string, event: CrmContentEvent): Promise<{ duplicate: boolean }> {
    const { threadId, duplicate, pending } = await this.storeOnce(connectionId, event);
    if (pending) {
      // 中身はもう受信箱にあるので、写すのに失敗しても受け取りは成功にする（次の受信か、画面を開いたときに続ける）
      await this.placement.step(threadId).catch((error: unknown) => {
        this.logger.error(`thread ${threadId}: ${error instanceof Error ? error.message : String(error)}`);
      });
    }
    return { duplicate };
  }

  /** 新しい部屋の発言が同時に届いて作成がぶつかったら、できあがったものに足す形でやり直す。 */
  private async storeOnce(connectionId: string, event: CrmContentEvent) {
    for (let attempt = 1; ; attempt += 1) {
      try {
        return await this.prisma.$transaction((tx) => this.store(tx, connectionId, event), {
          maxWait: 8_000,
          timeout: 20_000,
        });
      } catch (error) {
        if (attempt >= MAX_ATTEMPTS || !COLLISIONS.includes((error as { code?: string }).code ?? '')) throw error;
      }
    }
  }

  private async store(tx: Prisma.TransactionClient, connectionId: string, event: CrmContentEvent) {
    const { company: sender, occurredAt, itemId, eventId } = event;
    // upsert は行をロックするので、同時に届いたものはここから順番に進む
    const company = await tx.crmCompany.upsert({
      where: { connectionId_externalId: { connectionId, externalId: sender.externalId } },
      create: {
        connectionId,
        externalId: sender.externalId,
        name: sender.name ?? `お客様 ${sender.externalId}`,
        lastAt: occurredAt,
      },
      update: sender.name ? { name: sender.name } : {},
    });
    if (company.lastAt < occurredAt) {
      await tx.crmCompany.update({ where: { id: company.id }, data: { lastAt: occurredAt } });
    }

    const { key, platform, externalId, title } = event.thread;
    // companyId は、前のお客様と比べたいので最後に書く
    const stored = await tx.crmInboxThread.upsert({
      where: { connectionId_key: { connectionId, key } },
      create: {
        connectionId, companyId: company.id, kind: event.kind, key, platform, externalId, title,
        deals: event.deals, lastAt: occurredAt,
      },
      update: { deals: event.deals, ...(title ? { title } : {}) },
    });
    const itemKey = { threadId_externalId: { threadId: stored.id, externalId: itemId } };
    const known = await tx.crmInboxItem.findUnique({ where: itemKey, select: { eventId: true, data: true } });
    // もう受け取ったものの送り直し。遅れて届くこともあるので、部屋のお客様もここでは変えない
    if (known?.eventId === eventId) return { threadId: stored.id, duplicate: true, pending: stored.pending };

    // 会議は、送られてこなかった項目を前の値のまま残す
    const data = (event.kind === 'MEETING' && known
      ? { ...(known.data as Prisma.JsonObject), ...event.data }
      : event.data) as Prisma.InputJsonObject;
    await tx.crmInboxItem.upsert({
      where: itemKey,
      create: { threadId: stored.id, externalId: itemId, eventId, occurredAt, data },
      update: { eventId, occurredAt, data, placed: false },
    });

    const customerChanged = stored.customerChanged || stored.companyId !== company.id;
    const target = targetProjectId({ ...stored, customerChanged, company });
    const pending = target !== null || stored.placedProjectId !== null;
    await tx.crmInboxThread.update({
      where: { id: stored.id },
      data: {
        companyId: company.id,
        customerChanged,
        pending,
        itemCount: known ? stored.itemCount : stored.itemCount + 1,
        lastAt: event.kind === 'MEETING' || occurredAt > stored.lastAt ? occurredAt : stored.lastAt,
      },
    });
    return { threadId: stored.id, duplicate: false, pending };
  }
}
