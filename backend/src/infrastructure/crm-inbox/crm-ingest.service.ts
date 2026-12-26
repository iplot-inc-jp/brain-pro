import { Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../persistence/prisma/prisma.service';
import type { CrmContentEvent, CrmDealRef } from './crm-event';
import { CrmPlacementService } from './crm-placement.service';
import { followed, targetProjectId, WITH_SOURCES } from './crm-target';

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
    // companyId と案件は、前のものと比べたいので最後に書く
    const { id: threadId } = await tx.crmInboxThread.upsert({
      where: { connectionId_key: { connectionId, key } },
      create: { connectionId, companyId: company.id, kind: event.kind, key, platform, externalId, title, lastAt: occurredAt },
      update: title ? { title } : {},
    });
    const stored = (await tx.crmInboxThread.findUnique({ where: { id: threadId }, include: WITH_SOURCES }))!;
    const itemKey = { threadId_externalId: { threadId, externalId: itemId } };
    const known = await tx.crmInboxItem.findUnique({ where: itemKey, select: { eventId: true, data: true } });
    // もう受け取ったものの送り直し。遅れて届くこともあるので、部屋のお客様と案件もここでは変えない
    if (known?.eventId === eventId) return { threadId, duplicate: true, pending: stored.pending };

    // 会議は、送られてこなかった項目を前の値のまま残す
    const data = (event.kind === 'MEETING' && known
      ? { ...(known.data as Prisma.JsonObject), ...event.data }
      : event.data) as Prisma.InputJsonObject;
    await tx.crmInboxItem.upsert({
      where: itemKey,
      create: { threadId, externalId: itemId, eventId, occurredAt, data },
      update: { eventId, occurredAt, data, placed: false },
    });

    const deals = event.deals && (await this.storeDeals(tx, connectionId, company.id, event.deals));
    const links = { from: stored.dealLinks, to: deals ? deals.map((deal) => ({ dealId: deal.id, deal })) : stored.dealLinks };
    const gone = links.from.filter((link) => !links.to.some((next) => next.dealId === link.dealId));
    const added = links.to.filter((link) => !links.from.some((last) => last.dealId === link.dealId));
    if (gone.length > 0) {
      await tx.crmThreadDeal.deleteMany({ where: { threadId, dealId: { in: gone.map((link) => link.dealId) } } });
    }
    if (added.length > 0) {
      await tx.crmThreadDeal.createMany({ data: added.map(({ dealId }) => ({ threadId, dealId })), skipDuplicates: true });
    }

    const next = { ...stored, company, dealLinks: links.to };
    const customerMoved = stored.companyId !== company.id;
    // 案件が足されただけ・入る先が前と同じなら、確かめることはない
    const after = followed(next).projectId;
    const dealMoved = gone.length > 0 && (after === null || after !== followed(stored).projectId);
    next.customerChanged ||= customerMoved;
    next.dealChanged ||= dealMoved;
    if (
      (customerMoved || gone.length > 0 || added.length > 0) &&
      targetProjectId(next) !== stored.placedProjectId &&
      (await this.placement.isWorkedOn(tx, stored))
    ) {
      // プロジェクトで手を加えた会議を移すと、元と新しい先の2つに分かれる。そのまま残し、人に確かめてもらう
      next.projectId = stored.placedProjectId;
      next.dealChanged ||= !customerMoved;
    }

    const pending = targetProjectId(next) !== null || stored.placedProjectId !== null;
    await tx.crmInboxThread.update({
      where: { id: threadId },
      data: {
        companyId: company.id,
        ...(event.deals ? { deals: event.deals.map((deal) => deal.name).filter((name) => name !== null) } : {}),
        projectId: next.projectId,
        customerChanged: next.customerChanged,
        dealChanged: next.dealChanged,
        pending,
        itemCount: known ? stored.itemCount : stored.itemCount + 1,
        lastAt: event.kind === 'MEETING' || occurredAt > stored.lastAt ? occurredAt : stored.lastAt,
      },
    });
    return { threadId, duplicate: false, pending };
  }

  /** 案件を ID で覚える。名前と、どのお客様のものかは、届くたびに新しくする（プロジェクトの割り当ては変えない）。 */
  private async storeDeals(tx: Prisma.TransactionClient, connectionId: string, companyId: string, refs: CrmDealRef[]) {
    const deals: Array<{ id: string; projectId: string | null }> = [];
    // upsert は行をロックする。いつも同じ順にして、同時に届いたものどうしが互いに待ち合わないようにする
    for (const { externalId, name } of [...refs].sort((a, b) => (a.externalId < b.externalId ? -1 : 1))) {
      deals.push(
        await tx.crmDeal.upsert({
          where: { connectionId_externalId: { connectionId, externalId } },
          create: { connectionId, companyId, externalId, name: name ?? '名前のない案件' },
          update: { companyId, ...(name ? { name } : {}) },
        }),
      );
    }
    return deals;
  }
}
