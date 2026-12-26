import { Prisma } from '@prisma/client';

/** 受け取った発言1つ。payload の形は ipro-db の chat.message.created と同じ。 */
export interface ChatMessageEvent {
  eventId: string;
  occurredAt: string;
  data: Record<string, unknown>;
}

export type ActivityOrigin = 'crm' | null;

export interface ChatMessageRows {
  room: {
    projectId: string;
    platform: string;
    externalRoomId: string;
    roomType: string | null;
    name: string | null;
  };
  /** activityRoomId は、部屋の行を作ってから足す。 */
  message: Omit<Prisma.IproActivityMessageUncheckedCreateInput, 'activityRoomId'>;
  document: Prisma.IproActivityDocumentUncheckedCreateInput;
}

/** 発言1つを、チャット履歴と文書検索が読む行（部屋・発言・検索用の文書）にする。 */
export function chatMessageRows(
  projectId: string,
  event: ChatMessageEvent,
  origin: ActivityOrigin = null,
): ChatMessageRows {
  const { data, eventId } = event;
  const platform = requiredString(data.platform, 'platform');
  const roomId = requiredString(data.roomId, 'roomId');
  const messageId = requiredString(data.messageId, 'messageId');
  const roomName = optionalString(data.roomName);
  const roomType = optionalString(data.roomType);
  const authorId = optionalString(data.userId);
  const authorName = optionalString(data.userName);
  const content = optionalString(data.text);
  const media = optionalJson(data.media);
  const mentions = optionalJson(data.mentions);
  const hasMedia = Array.isArray(data.media)
    ? data.media.length > 0
    : data.media !== undefined && data.media !== null;
  const sentAt = eventDate(event.occurredAt);
  const from = origin ? { origin } : {};

  return {
    room: { projectId, platform, externalRoomId: roomId, roomType, name: roomName },
    message: {
      projectId,
      platform,
      externalRoomId: roomId,
      externalMessageId: messageId,
      roomType,
      authorId,
      authorName,
      content,
      ...(media !== undefined ? { media } : {}),
      ...(mentions !== undefined ? { mentions } : {}),
      hasMedia,
      sentAt,
      receivedEventId: eventId,
      ...from,
    },
    document: {
      projectId,
      source: 'chat',
      sourceRef: `${platform}:${roomId}:${messageId}`,
      platform,
      roomId,
      roomName,
      authorId,
      authorName,
      title: roomName,
      content: content ?? '',
      hasMedia,
      occurredAt: sentAt,
      eventId,
      metadata: safeMetadata(data),
      ...from,
    },
  };
}

export function requiredString(value: unknown, field: string): string {
  if (typeof value !== 'string' || !value.trim()) {
    throw new Error(`Invalid ${field}`);
  }
  return value;
}

export function optionalString(value: unknown): string | null {
  return typeof value === 'string' ? value : null;
}

export function safeMetadata(data: Record<string, unknown>): Prisma.InputJsonValue {
  const json = JSON.stringify(data);
  if (json.length <= 32_768) return JSON.parse(json) as Prisma.InputJsonValue;
  return { truncated: true };
}

export function eventDate(value: string): Date {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) throw new Error('Invalid occurredAt');
  return date;
}

function optionalJson(value: unknown): Prisma.InputJsonValue | undefined {
  if (value === undefined || value === null) return undefined;
  return JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;
}
