import { Injectable } from '@nestjs/common';
import { IproWebhookSource, Prisma } from '@prisma/client';
import { PrismaService } from '../persistence/prisma/prisma.service';
import {
  chatMessageRows,
  eventDate,
  optionalString,
  requiredString,
  safeMetadata,
} from './ipro-chat-rows';

export const IPRO_ACTIVITY_EVENT_TYPES = [
  'chat.message.created',
  'document.created',
  'document.updated',
  'recording.created',
  'recording.ready',
  'project.context.created',
  'project.memory.created',
  'tracker.task.created',
  'tracker.task.updated',
] as const;

export type IproActivityEventType = (typeof IPRO_ACTIVITY_EVENT_TYPES)[number];

export interface IproActivityEnvelope {
  specVersion: '1.0';
  eventId: string;
  eventType: IproActivityEventType;
  companyId: string;
  projectIds: number[];
  occurredAt: string;
  data: Record<string, unknown>;
}

interface DocumentProjection {
  source: string;
  sourceRef: string;
  title: string | null;
  content: string;
  platform: string | null;
  roomId: string | null;
  roomName: string | null;
  authorId: string | null;
  authorName: string | null;
  hasMedia: boolean;
  metadata: Prisma.InputJsonValue;
}

const MAX_ERROR_LENGTH = 1000;

@Injectable()
export class IproActivityIngestService {
  constructor(private readonly prisma: PrismaService) {}

  async ingest(
    source: IproWebhookSource,
    envelope: IproActivityEnvelope,
  ): Promise<{ duplicate: boolean }> {
    try {
      return await this.prisma.$transaction(async (tx) => {
        const receipt = await tx.iproWebhookReceipt.createMany({
          data: {
            eventId: envelope.eventId,
            sourceId: source.id,
            projectId: source.projectId,
            eventType: envelope.eventType,
            status: 'received',
            metadata: {
              companyId: envelope.companyId,
              projectIds: envelope.projectIds.slice(0, 100),
            },
          },
          skipDuplicates: true,
        });
        if (receipt.count === 0) {
          // 前回失敗した受信は、再送されたときにやり直す（処理済み・処理中だけを重複とみなす）。
          // 同時に再送されても、行ロックにより status を書き換えられた1件だけが処理する。
          const retried = await tx.iproWebhookReceipt.updateMany({
            where: {
              projectId: source.projectId,
              eventId: envelope.eventId,
              status: 'error',
            },
            data: { status: 'received', error: null, processedAt: null },
          });
          if (retried.count === 0) return { duplicate: true };
        }

        if (envelope.eventType === 'chat.message.created') {
          await this.normalizeChatMessage(tx, source.projectId, envelope);
        } else {
          await this.normalizeDocument(tx, source.projectId, envelope);
        }

        await tx.iproWebhookReceipt.update({
          where: {
            projectId_eventId: {
              projectId: source.projectId,
              eventId: envelope.eventId,
            },
          },
          data: { status: 'processed', processedAt: new Date(), error: null },
        });
        await tx.iproWebhookSource.update({
          where: { id: source.id },
          data: { lastReceivedAt: new Date(), lastError: null },
        });
        return { duplicate: false };
      });
    } catch (error) {
      await this.recordFailure(source, envelope, error);
      throw error;
    }
  }

  private async normalizeChatMessage(
    tx: Prisma.TransactionClient,
    projectId: string,
    envelope: IproActivityEnvelope,
  ): Promise<void> {
    const { room, message, document } = chatMessageRows(projectId, envelope);
    const { platform, externalRoomId, roomType, name } = room;

    const roomRow = await tx.iproActivityRoom.upsert({
      where: {
        projectId_platform_externalRoomId: { projectId, platform, externalRoomId },
      },
      create: room,
      update: {
        ...(roomType !== null ? { roomType } : {}),
        ...(name !== null ? { name } : {}),
        active: true,
      },
    });

    const messageRow = { ...message, activityRoomId: roomRow.id };
    await tx.iproActivityMessage.upsert({
      where: {
        projectId_platform_externalRoomId_externalMessageId: {
          projectId,
          platform,
          externalRoomId,
          externalMessageId: message.externalMessageId,
        },
      },
      create: messageRow,
      update: messageRow,
    });

    await this.upsertDocument(tx, document);
  }

  private async normalizeDocument(
    tx: Prisma.TransactionClient,
    projectId: string,
    envelope: IproActivityEnvelope,
  ): Promise<void> {
    await this.upsertDocument(tx, {
      projectId,
      ...this.projectDocument(envelope),
      occurredAt: eventDate(envelope.occurredAt),
      eventId: envelope.eventId,
    });
  }

  private async upsertDocument(
    tx: Prisma.TransactionClient,
    values: Prisma.IproActivityDocumentUncheckedCreateInput,
  ): Promise<void> {
    const { projectId, source, sourceRef } = values;
    await tx.iproActivityDocument.upsert({
      where: { projectId_source_sourceRef: { projectId, source, sourceRef } },
      create: values,
      update: values,
    });
  }

  private projectDocument(envelope: IproActivityEnvelope): DocumentProjection {
    const data = envelope.data;
    const empty = {
      platform: null,
      roomId: null,
      roomName: null,
      authorId: null,
      authorName: null,
      hasMedia: false,
      metadata: safeMetadata(data),
    };

    if (envelope.eventType === 'document.created' || envelope.eventType === 'document.updated') {
      const id = this.requiredReference(data.documentId, 'documentId');
      const title = optionalString(data.title);
      const content = [title, optionalString(data.url), optionalString(data.contentHash)]
        .filter((value): value is string => Boolean(value))
        .join('\n');
      return { ...empty, source: 'document', sourceRef: id, title, content };
    }
    if (envelope.eventType === 'recording.created' || envelope.eventType === 'recording.ready') {
      const id = this.requiredReference(data.recordingId, 'recordingId');
      const title = optionalString(data.title);
      const content = [
        title,
        optionalString(data.mediaStatus),
        optionalString(data.transcriptStatus),
      ]
        .filter((value): value is string => Boolean(value))
        .join('\n');
      return { ...empty, source: 'recording', sourceRef: id, title, content, hasMedia: true };
    }
    if (
      envelope.eventType === 'project.context.created' ||
      envelope.eventType === 'project.memory.created'
    ) {
      const source =
        envelope.eventType === 'project.context.created' ? 'project_context' : 'project_memory';
      return {
        ...empty,
        source,
        sourceRef: this.requiredReference(data.id, 'id'),
        title: source === 'project_context' ? 'プロジェクトコンテキスト' : 'プロジェクト記憶',
        content: requiredString(data.content, 'content'),
      };
    }

    const tracker = requiredString(data.tracker, 'tracker');
    const externalId = requiredString(data.externalId, 'externalId');
    const title = optionalString(data.title);
    const status = optionalString(data.status);
    return {
      ...empty,
      source: 'tracker_task',
      sourceRef: `${tracker}:${externalId}`,
      title,
      content: [title, status].filter((value): value is string => Boolean(value)).join('\n'),
      platform: tracker,
    };
  }

  private async recordFailure(
    source: IproWebhookSource,
    envelope: IproActivityEnvelope,
    error: unknown,
  ): Promise<void> {
    const message = this.errorMessage(error);
    await Promise.allSettled([
      this.prisma.iproWebhookReceipt.upsert({
        where: {
          projectId_eventId: {
            projectId: source.projectId,
            eventId: envelope.eventId,
          },
        },
        create: {
          eventId: envelope.eventId,
          sourceId: source.id,
          projectId: source.projectId,
          eventType: envelope.eventType,
          status: 'error',
          error: message,
          processedAt: new Date(),
          metadata: {
            companyId: envelope.companyId,
            projectIds: envelope.projectIds.slice(0, 100),
          },
        },
        update: { status: 'error', error: message, processedAt: new Date() },
      }),
      this.prisma.iproWebhookSource.update({
        where: { id: source.id },
        data: { lastError: message },
      }),
    ]);
  }

  private errorMessage(error: unknown): string {
    const value = error instanceof Error ? error.message : String(error);
    return value.slice(0, MAX_ERROR_LENGTH);
  }

  private requiredReference(value: unknown, field: string): string {
    if ((typeof value !== 'string' && typeof value !== 'number') || String(value).length === 0) {
      throw new Error(`Invalid ${field}`);
    }
    return String(value);
  }
}
