import { Injectable, Logger, Optional } from '@nestjs/common';
import { CrmInboxItem, CrmInboxThread, MeetingOccurrence, Prisma } from '@prisma/client';
import { PrismaService } from '../persistence/prisma/prisma.service';
import { chatMessageRows } from '../services/ipro-chat-rows';
import { MeetingTaskDraftQueue } from '../services/meeting-task-draft-queue.service';
import type { CrmMeetingData } from './crm-event';
import { targetProjectId, WITH_SOURCES } from './crm-target';
import { queueTaskDraft } from './crm-task-draft';

/** CRM から作った実会議の出典。sourceRef は CRM の会議 ID。 */
export const CRM_MEETING_SOURCE = 'CRM';

/** 会議を元のプロジェクトに残した理由。 */
export type KeptReason = 'documents' | 'decisions' | 'inquiries' | 'series' | 'edited';

export interface KeptMeeting {
  threadId: string;
  title: string;
  project: { id: string; name: string };
  reasons: KeptReason[];
}

export interface SettleResult {
  failed: number;
  kept: KeptMeeting[];
}

interface Step {
  done: boolean;
  kept: KeptMeeting[];
  /** タスク候補を作る会議 */
  toDraft?: string;
}

type Tx = Prisma.TransactionClient;

/** 1回のトランザクションで写す件数。 */
const BATCH = 500;

/**
 * スレッドの中身を、割り当て先のプロジェクトへ写す・前の割り当て先から外す。
 *
 * 割り当ては先に保存してあり、ここは「実際に写してある先」をそれに近づけるだけなので、
 * 途中で止まっても（pending のまま残る）もう一度呼べば続きから進む。
 */
@Injectable()
export class CrmPlacementService {
  private readonly logger = new Logger(CrmPlacementService.name);

  constructor(
    private readonly prisma: PrismaService,
    @Optional() private readonly drafts?: MeetingTaskDraftQueue,
  ) {}

  /** 1回の呼び出しで使う時間。画面が待てる長さにして、残りは続きの呼び出しに任せる。 */
  get budgetMs(): number {
    return 45_000;
  }

  async settle(threadIds: string[]): Promise<SettleResult> {
    const until = Date.now() + this.budgetMs;
    const queue = [...threadIds];
    const result: SettleResult = { failed: 0, kept: [] };
    while (queue.length > 0 && Date.now() < until) {
      try {
        const step = await this.step(queue[0]);
        result.kept.push(...step.kept);
        if (step.done) queue.shift();
      } catch (error) {
        this.logger.error(`thread ${queue[0]}: ${error instanceof Error ? error.message : String(error)}`);
        result.failed += 1;
        queue.shift();
      }
    }
    return result;
  }

  /** 1スレッドを1回ぶん進める。 */
  async step(threadId: string): Promise<Step> {
    const step = await this.prisma.$transaction((tx) => this.advance(tx, threadId), { maxWait: 10_000, timeout: 60_000 });
    if (step.toDraft) {
      // 「作成待ち」はもう保存してあるので、頼めなくても会議の受け取りは成功にする（画面を開いたときに頼み直す）
      await this.drafts?.start(step.toDraft).catch((error: unknown) => {
        this.logger.error(`task draft ${step.toDraft}: ${error instanceof Error ? error.message : String(error)}`);
      });
    }
    return step;
  }

  private async advance(tx: Tx, threadId: string): Promise<Step> {
    // 更新して行をロックし、同じスレッドの受信・割り当てと順番に進める
    const thread = await tx.crmInboxThread.update({
      where: { id: threadId },
      data: { updatedAt: new Date() },
      include: WITH_SOURCES,
    });
    const target = targetProjectId(thread);
    const moving = thread.placedProjectId !== target;
    const step: Step = { done: true, kept: [] };

    if (moving && thread.placedProjectId) {
      if (thread.kind === 'CHAT') await this.removeChat(tx, thread, thread.placedProjectId);
      else step.kept = await this.removeMeeting(tx, thread);
    }
    let occurrenceId = moving ? null : thread.occurrenceId;
    if (target) {
      if (moving) {
        await tx.crmInboxItem.updateMany({ where: { threadId, placed: true }, data: { placed: false } });
      }
      const items = await tx.crmInboxItem.findMany({ where: { threadId, placed: false }, take: BATCH });
      if (items.length > 0) {
        if (thread.kind === 'CHAT') await this.placeChat(tx, target, items);
        // 人がプロジェクト側で消した会議は、送り直されても作り直さない
        else if (moving || occurrenceId) {
          const placed = await this.placeMeeting(tx, target, thread, occurrenceId, items[0]);
          occurrenceId = placed.id;
          if (placed.changed && (await queueTaskDraft(tx, placed.changed))) step.toDraft = placed.id;
        }
        await tx.crmInboxItem.updateMany({ where: { id: { in: items.map((item) => item.id) } }, data: { placed: true } });
      }
      step.done = items.length < BATCH;
    }
    await tx.crmInboxThread.update({
      where: { id: threadId },
      data: { placedProjectId: target, occurrenceId, pending: !step.done },
    });
    return step;
  }

  // ---- チャット ----

  private async placeChat(tx: Tx, projectId: string, items: CrmInboxItem[]): Promise<void> {
    const rows = items.map((item) =>
      chatMessageRows(
        projectId,
        { eventId: item.eventId, occurredAt: item.occurredAt.toISOString(), data: item.data as Record<string, unknown> },
        'crm',
      ),
    );
    const { platform, externalRoomId } = rows[0].room;
    const roomType = rows.find((row) => row.room.roomType)?.room.roomType;
    const name = rows.find((row) => row.room.name)?.room.name;
    const room = await tx.iproActivityRoom.upsert({
      where: { projectId_platform_externalRoomId: { projectId, platform, externalRoomId } },
      create: { projectId, platform, externalRoomId, roomType, name },
      update: { ...(roomType ? { roomType } : {}), ...(name ? { name } : {}), active: true },
    });

    const messages = rows.map((row) => ({ ...row.message, activityRoomId: room.id }));
    const added = await tx.iproActivityMessage.createMany({ data: messages, skipDuplicates: true });
    await tx.iproActivityDocument.createMany({ data: rows.map((row) => row.document), skipDuplicates: true });
    if (added.count === rows.length) return;

    // すでにある発言のうち、CRM から入れたもので中身が変わったものだけを直す（別の受信元のものには触れない）
    const existing = await tx.iproActivityMessage.findMany({
      where: {
        projectId, platform, externalRoomId, origin: 'crm',
        externalMessageId: { in: messages.map((message) => message.externalMessageId) },
      },
      select: { id: true, externalMessageId: true, receivedEventId: true },
    });
    const placed = new Map(existing.map((row) => [row.externalMessageId, row]));
    for (const { message, document } of rows) {
      const row = placed.get(message.externalMessageId);
      if (!row || row.receivedEventId === message.receivedEventId) continue;
      await tx.iproActivityMessage.update({
        where: { id: row.id },
        data: { ...message, media: message.media ?? Prisma.DbNull, mentions: message.mentions ?? Prisma.DbNull },
      });
      const { source, sourceRef } = document;
      await tx.iproActivityDocument.update({
        where: { projectId_source_sourceRef: { projectId, source, sourceRef } },
        data: document,
      });
    }
  }

  private async removeChat(tx: Tx, thread: CrmInboxThread, projectId: string): Promise<void> {
    const { platform, externalId } = thread;
    if (!platform) return;
    const documents: Prisma.IproActivityDocumentWhereInput = {
      projectId, source: 'chat', platform, roomId: externalId, origin: 'crm',
    };
    const filed = await tx.knowledgeFolderItem.findMany({
      where: { projectId, itemType: 'CHAT' },
      select: { itemId: true },
    });
    if (filed.length > 0) {
      const gone = await tx.iproActivityDocument.findMany({
        where: { ...documents, id: { in: filed.map((row) => row.itemId) } },
        select: { id: true },
      });
      await tx.knowledgeFolderItem.deleteMany({
        where: { projectId, itemType: 'CHAT', itemId: { in: gone.map((row) => row.id) } },
      });
    }
    await tx.iproActivityMessage.deleteMany({ where: { projectId, platform, externalRoomId: externalId, origin: 'crm' } });
    await tx.iproActivityDocument.deleteMany({ where: documents });
    await tx.iproActivityRoom.deleteMany({
      where: { projectId, platform, externalRoomId: externalId, messages: { none: {} } },
    });
  }

  // ---- 会議 ----

  private async placeMeeting(
    tx: Tx,
    projectId: string,
    thread: CrmInboxThread,
    occurrenceId: string | null,
    item: CrmInboxItem,
  ): Promise<{ id: string; changed: MeetingOccurrence | null }> {
    const next = meetingValues(item.data as CrmMeetingData);
    // 前に割り当てたときの会議が残っていれば、それを使う（同じ会議を2つ作らない）
    const current = await tx.meetingOccurrence.findFirst({
      where: occurrenceId
        ? { id: occurrenceId }
        : { projectId, source: CRM_MEETING_SOURCE, sourceRef: thread.externalId },
      orderBy: { createdAt: 'asc' },
      include: { crmRecord: true },
    });
    const sent = { ...next, heldAt: next.heldAt?.toISOString() ?? null };
    if (!current) {
      const created = await tx.meetingOccurrence.create({
        data: { projectId, ...next, source: CRM_MEETING_SOURCE, sourceRef: thread.externalId },
      });
      await tx.crmMeetingRecord.create({ data: { occurrenceId: created.id, sent } });
      return { id: created.id, changed: created };
    }
    const last = lastSent(current.crmRecord);
    const changes = MEETING_FIELDS.filter(
      (field) => same(current[field], last[field]) && !same(current[field], next[field]),
    );
    const changed =
      changes.length > 0
        ? await tx.meetingOccurrence.update({
            where: { id: current.id },
            data: Object.fromEntries(changes.map((field) => [field, next[field]])),
          })
        : null;
    await tx.crmMeetingRecord.upsert({
      where: { occurrenceId: current.id },
      create: { occurrenceId: current.id, sent },
      update: { sent },
    });
    return { id: current.id, changed };
  }

  /** 写した先のプロジェクトで、人が何かを付けたり直したりした会議か。 */
  async isWorkedOn(tx: Tx, thread: CrmInboxThread): Promise<boolean> {
    return ((await this.placedMeeting(tx, thread))?.reasons.length ?? 0) > 0;
  }

  /** 元のプロジェクトで何かが付いている会議は残し、その理由を返す。 */
  private async removeMeeting(tx: Tx, thread: CrmInboxThread): Promise<KeptMeeting[]> {
    const placed = await this.placedMeeting(tx, thread);
    if (!placed) return [];
    const { current, reasons } = placed;
    if (reasons.length > 0) {
      return [{ threadId: thread.id, title: current.title, project: current.project, reasons }];
    }
    await tx.ragDocument.deleteMany({
      where: { projectId: current.projectId, featureType: 'MEETING', sourceKey: `occurrence:${current.id}` },
    });
    await tx.meetingOccurrence.delete({ where: { id: current.id } });
    return [];
  }

  /** 写してある実会議と、それに人が付けたもの・直したもの。 */
  private async placedMeeting(tx: Tx, thread: CrmInboxThread) {
    const current = thread.occurrenceId
      ? await tx.meetingOccurrence.findUnique({
          where: { id: thread.occurrenceId },
          include: {
            crmRecord: true,
            project: { select: { id: true, name: true } },
            _count: { select: { documents: true, decisionRecords: true, inquiries: true } },
          },
        })
      : null;
    if (!current) return null;

    const last = lastSent(current.crmRecord);
    const attached: Record<KeptReason, boolean> = {
      documents: current._count.documents > 0,
      decisions: current._count.decisionRecords > 0,
      inquiries: current._count.inquiries > 0,
      series: current.meetingId !== null,
      edited: !same(current.agenda, null) || MEETING_FIELDS.some((field) => !same(current[field], last[field])),
    };
    return { current, reasons: (Object.keys(attached) as KeptReason[]).filter((reason) => attached[reason]) };
  }
}

interface MeetingValues {
  title: string;
  heldAt: Date | null;
  attendees: string | null;
  minutes: string | null;
  decisions: string | null;
  nextActions: string | null;
}

const MEETING_FIELDS = ['title', 'heldAt', 'attendees', 'minutes', 'decisions', 'nextActions'] as const;

function meetingValues(data: CrmMeetingData): MeetingValues {
  return {
    title: data.title ?? data.seriesName ?? '（題名のない会議）',
    heldAt: data.startedAt ? new Date(data.startedAt) : null,
    attendees: data.attendees?.join('、') || null,
    minutes: data.minutes ?? null,
    decisions: data.decisions ?? null,
    nextActions: data.nextActions ?? null,
  };
}

/** 最後に CRM から入れた値。記録がなければ、入っている値はすべて人が書いたものとみなす。 */
function lastSent(record: { sent: Prisma.JsonValue } | null): Partial<MeetingValues> {
  const sent = (record?.sent ?? {}) as Omit<MeetingValues, 'heldAt'> & { heldAt?: string | null };
  return { ...sent, heldAt: sent.heldAt ? new Date(sent.heldAt) : null };
}

/** 画面で保存しただけで変わるもの（前後の空白・改行の種類・日時の秒）は、違いとみなさない。 */
function same(a: Date | string | null | undefined, b: Date | string | null | undefined): boolean {
  return comparable(a) === comparable(b);
}

function comparable(value: Date | string | null | undefined): string {
  if (value instanceof Date) return value.toISOString().slice(0, 16);
  return (value ?? '').replace(/\r\n/g, '\n').trim();
}
