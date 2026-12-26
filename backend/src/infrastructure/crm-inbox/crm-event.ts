import { Prisma } from '@prisma/client';

/**
 * CRM から届いた JSON を確かめて、保存できる形にする。
 * 外から来るものなので、知っている項目だけを取り出し、長さ・URL・保存できない文字をここで片づける。
 */

export type CrmChatData = {
  platform: string;
  roomId: string;
  messageId: string;
  roomName: string | null;
  roomType: string | null;
  userId: string | null;
  userName: string | null;
  text: string | null;
  media?: Prisma.InputJsonValue;
  mentions?: Prisma.InputJsonValue;
};

/** 項目がない = CRM が触れていない（前の値を残す）/ null = 空になった */
export type CrmMeetingData = {
  meetingId: string;
  title?: string | null;
  startedAt?: string | null;
  endedAt?: string | null;
  attendees?: string[] | null;
  minutes?: string | null;
  decisions?: string | null;
  nextActions?: string | null;
  url?: string | null;
  seriesName?: string | null;
};

/** 案件は ID で見分ける。名前は変わることも、重なることもある。 */
export interface CrmDealRef {
  externalId: string;
  name: string | null;
}

export interface CrmContentEvent {
  kind: 'CHAT' | 'MEETING';
  eventId: string;
  company: { externalId: string; name: string | null };
  /** null = CRM が触れていない（前の案件を残す）/ 空 = 案件なし */
  deals: CrmDealRef[] | null;
  occurredAt: Date;
  thread: { key: string; platform: string | null; externalId: string; title: string | null };
  itemId: string;
  data: CrmChatData | CrmMeetingData;
}

export type CrmEvent = { kind: 'PING'; eventId: string } | CrmContentEvent;

const MAX = { eventId: 300, id: 200, platform: 50, name: 300, person: 100, url: 2000, message: 20_000, minutes: 200_000 };
const MAX_LIST = 200;
const MAX_DEALS = 20;
const MAX_JSON = 16_384;
const EARLIEST = Date.UTC(1990, 0, 1);
const LATEST = Date.UTC(2200, 0, 1);

type Json = Record<string, unknown>;

/** 形が違うものは null。 */
export function parseCrmEvent(value: unknown): CrmEvent | null {
  if (!isObject(value) || value.specVersion !== '1.0' || !isObject(value.data)) return null;
  const eventId = idOf(value.eventId, MAX.eventId);
  if (!eventId) return null;
  if (value.eventType === 'ping') return { kind: 'PING', eventId };

  // customer がないものは、前の形（companyId・companyName）
  const customer = isObject(value.customer) ? value.customer : { id: value.companyId, name: value.companyName };
  const companyId = idOf(customer.id);
  const occurredAt = dateOf(value.occurredAt);
  const { data } = value;
  const deals = value.deals ?? null;
  if (!companyId || !occurredAt || (deals !== null && !Array.isArray(deals))) return null;

  const common = {
    eventId,
    company: { externalId: companyId, name: nameOf(customer.name) },
    deals: deals && dealsOf(deals),
    occurredAt,
  };
  if (value.eventType === 'chat.message.created') {
    const chat = chatData(data as Json);
    return chat && {
      ...common,
      kind: 'CHAT',
      thread: {
        key: JSON.stringify(['chat', chat.platform, chat.roomId]),
        platform: chat.platform,
        externalId: chat.roomId,
        title: chat.roomName,
      },
      itemId: chat.messageId,
      data: chat,
    };
  }
  if (value.eventType === 'meeting.minutes.upserted') {
    const meeting = meetingData(data as Json);
    return meeting && {
      ...common,
      kind: 'MEETING',
      thread: {
        key: JSON.stringify(['meeting', meeting.meetingId]),
        platform: null,
        externalId: meeting.meetingId,
        title: meeting.title ?? meeting.seriesName ?? null,
      },
      itemId: meeting.meetingId,
      data: meeting,
    };
  }
  return null;
}

function dealsOf(values: unknown[]): CrmDealRef[] {
  const deals = new Map<string, CrmDealRef>();
  for (const value of values) {
    const externalId = isObject(value) ? idOf(value.id) : null;
    if (externalId && !deals.has(externalId)) deals.set(externalId, { externalId, name: nameOf((value as Json).name) });
  }
  return Array.from(deals.values()).slice(0, MAX_DEALS);
}

function chatData(data: Json): CrmChatData | null {
  const platform = idOf(data.platform, MAX.platform);
  const roomId = idOf(data.roomId);
  const messageId = idOf(data.messageId);
  if (!platform || !roomId || !messageId) return null;
  const media = Array.isArray(data.media) ? data.media.slice(0, 50).map(mediaOf).filter(isObject) : [];
  const mentions = cleanJson(data.mentions);
  return {
    platform,
    roomId,
    messageId,
    roomName: nameOf(data.roomName),
    roomType: nameOf(data.roomType),
    userId: nameOf(data.userId),
    userName: nameOf(data.userName),
    text: bodyOf(data.text, MAX.message),
    ...(media.length > 0 ? { media: media as Prisma.InputJsonValue } : {}),
    ...(mentions != null && JSON.stringify(mentions).length <= MAX_JSON
      ? { mentions: mentions as Prisma.InputJsonValue }
      : {}),
  };
}

const MEETING_FIELDS: { [K in Exclude<keyof CrmMeetingData, 'meetingId'>]-?: (value: unknown) => CrmMeetingData[K] } = {
  title: nameOf,
  startedAt: (value) => dateOf(value)?.toISOString() ?? null,
  endedAt: (value) => dateOf(value)?.toISOString() ?? null,
  attendees: (value) =>
    Array.isArray(value) ? value.slice(0, MAX_LIST).map((name) => nameOf(name, MAX.person)).filter(isText) : null,
  minutes: (value) => bodyOf(value, MAX.minutes),
  decisions: (value) => bodyOf(value, MAX.minutes),
  nextActions: (value) => bodyOf(value, MAX.minutes),
  url: urlOf,
  seriesName: nameOf,
};

function meetingData(data: Json): CrmMeetingData | null {
  const meetingId = idOf(data.meetingId);
  if (!meetingId) return null;
  const sent = Object.entries(MEETING_FIELDS)
    .filter(([field]) => data[field] !== undefined)
    .map(([field, read]) => [field, (read as (value: unknown) => unknown)(data[field])]);
  return { meetingId, ...Object.fromEntries(sent) };
}

function mediaOf(value: unknown): Json | null {
  if (!isObject(value)) return null;
  const file = { name: nameOf(value.name), mimeType: nameOf(value.mimeType), url: urlOf(value.url) };
  const known = Object.entries(file).filter(([, field]) => field !== null);
  return known.length > 0 ? Object.fromEntries(known) : null;
}

function isObject(value: unknown): value is Json {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function isText(value: string | null): value is string {
  return !!value;
}

/** ID は書き換えると別のものになるので、直さずに受け取らない。数で来たものは文字にする。 */
function idOf(value: unknown, max = MAX.id): string | null {
  const id = typeof value === 'number' && Number.isFinite(value) ? String(value) : value;
  if (typeof id !== 'string' || !id.trim() || id.length > max || cleanText(id) !== id) return null;
  return id;
}

function dateOf(value: unknown): Date | null {
  if (typeof value !== 'string') return null;
  const time = Date.parse(value);
  return time >= EARLIEST && time < LATEST ? new Date(time) : null;
}

/** 名前など1行のもの。 */
function nameOf(value: unknown, max = MAX.name): string | null {
  if (typeof value !== 'string') return null;
  return cut(cleanText(value).replace(/\s+/g, ' ').trim(), max) || null;
}

/** 本文。空白だけなら null。 */
function bodyOf(value: unknown, max: number): string | null {
  const raw = Array.isArray(value) ? value.filter((line) => typeof line === 'string').join('\n') : value;
  if (typeof raw !== 'string') return null;
  const text = cleanText(raw);
  if (!text.trim()) return null;
  return text.length > max ? `${cut(text, max)}\n…（長いため、ここまでを取り込みました）` : text;
}

function urlOf(value: unknown): string | null {
  if (typeof value !== 'string' || value.length > MAX.url) return null;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.href : null;
  } catch {
    return null;
  }
}

/** Postgres に保存できない文字（NUL・片割れだけのサロゲート）を除き、改行をそろえる。 */
function cleanText(value: string): string {
  return value
    .replace(/\u0000/g, '')
    .replace(/\r\n?/g, '\n')
    .replace(/[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g, '\ufffd');
}

/** 絵文字の途中で切らない。 */
function cut(value: string, max: number): string {
  return value.slice(0, max).replace(/[\ud800-\udbff]$/, '');
}

function cleanJson(value: unknown, depth = 0): unknown {
  if (typeof value === 'string') return cleanText(value);
  if (typeof value === 'number' || typeof value === 'boolean') return value;
  if (depth > 5 || !value) return null;
  if (Array.isArray(value)) return value.slice(0, MAX_LIST).map((item) => cleanJson(item, depth + 1));
  if (typeof value !== 'object') return null;
  return Object.fromEntries(
    Object.entries(value).slice(0, 50).map(([key, item]) => [cleanText(key), cleanJson(item, depth + 1)]),
  );
}
