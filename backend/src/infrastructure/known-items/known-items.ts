import { originalValues } from '../operation-history/deleted';
import { inProject } from '../operation-history/schema';
import type { PrismaService } from '../persistence/prisma/prisma.service';

/**
 * AI が候補を出すとき、「もう登録されて進んでいるもの」「人が前に削除したもの」を見分けるための部品。
 * いまある行と削除した行に K1, K2… の番号を付けて AI に渡し、同じ内容の候補には番号を返させる。
 * 名前がそのまま同じものは、AI が番号を付け忘れても、こちらで見分ける。
 */
type Row = Record<string, unknown>;
export type KnownState = 'ACTIVE' | 'DONE' | 'DELETED';

export interface KnownItem {
  /** AI に渡す番号（K1 など） */
  ref: string;
  model: KnownModel;
  id: string;
  name: string;
  state: KnownState;
  /** 画面と AI に見せる状態（例: 対応中、2026-12-21に人が削除） */
  status: string;
}
/** 候補を探して見つかった、登録済み・削除済みの項目 */
export type KnownMatch = Omit<KnownItem, 'ref'> & { reason: string | null };

/** API の説明に使う文 */
export const KNOWN_DESCRIPTION =
  '登録済み・削除済みと同じだったので、新しい候補に入れなかったもの。state は ACTIVE（進行中）/ DONE（終わった）/ DELETED（前に削除）、status は画面に出す状態、reason は AI の判断の根拠';

interface Spec {
  /** 名前を作る列。並べた順に、間へ glue を入れてつなぐ */
  name: string[];
  glue?: string;
  status?: string;
  labels?: Record<string, string>;
  done?: string[];
}
const text = (value: unknown) => (typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '');

const SPECS = {
  risk: {
    name: ['event'], status: 'lifecycle', done: ['CLOSED'],
    labels: { IDENTIFIED: '特定済', ANALYZED: '分析済', RESPONDING: '対応中', MONITORING: '監視中', OCCURRED: '発生', CLOSED: '終了' },
  },
  task: {
    name: ['title'], status: 'status', done: ['RESOLVED', 'CLOSED'],
    labels: { OPEN: '未着手', IN_PROGRESS: '進行中', RESOLVED: '完了', CLOSED: '完了' },
  },
  requirement: {
    name: ['title'], status: 'status', done: ['IMPLEMENTED', 'VERIFIED'],
    labels: { DRAFT: '下書き', REVIEW: 'レビュー中', APPROVED: '承認済', IMPLEMENTED: '実装済', VERIFIED: '検証済' },
  },
  kpi: { name: ['name'], status: 'status', done: ['ARCHIVED'], labels: { DRAFT: '下書き', ACTIVE: '運用中', ARCHIVED: '終了' } },
  gapItem: { name: ['businessArea', 'gapDescription'], glue: ': ', status: 'status', done: ['RESOLVED'], labels: { OPEN: '未解消', RESOLVED: '解消済' } },
  inquiry: {
    name: ['title'], status: 'status', done: ['DONE', 'DECLINED', 'NOT_NEEDED'],
    labels: {
      DRAFT: '未送付', WAITING: '回答待ち', ANSWERED: '回答あり', IN_PROGRESS: '対応中', PARTIAL: '一部対応',
      DONE: '対応済', DECLINED: '見送り', NOT_NEEDED: '不要',
    },
  },
  decision: { name: ['title'], status: 'status', done: ['SUPERSEDED'], labels: { ACTIVE: '有効', SUPERSEDED: '置換済', TENTATIVE: '仮' } },
  issueNode: { name: ['label'] },
  knowledgeNode: { name: ['label'] },
  table: { name: ['name'] },
  apiEndpoint: { name: ['method', 'path'], glue: ' ' },
  role: { name: ['name'] },
  dataObject: { name: ['name'] },
  stakeholder: { name: ['name'] },
  system: { name: ['name'] },
  informationType: { name: ['name'] },
  constraint: { name: ['title'] },
  glossaryTerm: { name: ['name'] },
  screen: { name: ['name'] },
  meeting: { name: ['name'] },
  businessFlow: { name: ['name'] },
  roadmapPhase: { name: ['name'] },
} satisfies Record<string, Spec>;
export type KnownModel = keyof typeof SPECS;
export const KNOWN_MODELS = Object.keys(SPECS) as KnownModel[];
export const isKnownModel = (model: string): model is KnownModel => model in SPECS;

const MAX_LIVE = 300;
const MAX_DELETED = 100;
const MAX_NAME = 160;

const japanDay = (value: unknown) =>
  value instanceof Date || typeof value === 'string' ? new Date(new Date(value).getTime() + 9 * 3_600_000).toISOString().slice(0, 10) : '';

export function toKnownItems(model: KnownModel, rows: readonly Row[]): KnownItem[] {
  const spec: Spec = SPECS[model];
  return rows
    .flatMap((row) => {
      const own = originalValues(model, row);
      const name = spec.name.map((key) => text(own[key])).filter(Boolean).join(spec.glue ?? ' ').slice(0, MAX_NAME);
      if (!name) return [];
      const value = String(own[spec.status ?? ''] ?? '');
      const state: KnownState = row.isDeleted ? 'DELETED' : spec.done?.includes(value) ? 'DONE' : 'ACTIVE';
      const status =
        state === 'DELETED' ? `${japanDay(row.deletedAt)}に${row.deletedById ? '人が' : 'APIから'}削除` : (spec.labels?.[value] ?? '登録済');
      return [{ model, id: String(own.id), name, state, status }];
    })
    .map((item, i) => ({ ref: `K${i + 1}`, ...item }));
}

/** いまある行と、新しいほうから順に削除した行を読む */
export async function readKnown(prisma: PrismaService, model: KnownModel, where: object): Promise<KnownItem[]> {
  const [live, deleted] = await Promise.all([
    tableOf(prisma, model).findMany({ where, select: columns(model), orderBy: { createdAt: 'desc' }, take: MAX_LIVE }),
    deletedRows(prisma, model, where),
  ]);
  return toKnownItems(model, [...live, ...deleted]);
}

/** 削除した行だけを読む。いまある行は、別の形で AI に渡しているとき */
export const readGone = async (prisma: PrismaService, model: KnownModel, where: object): Promise<KnownItem[]> =>
  toKnownItems(model, await deletedRows(prisma, model, where));

export type DeletedItem = Pick<KnownItem, 'model' | 'id' | 'name' | 'status'> & { deletedAt: Date; byPerson: boolean };

/** プロジェクトの中の、削除した行の一覧。新しい順 */
export async function readDeleted(prisma: PrismaService, projectId: string, models: readonly KnownModel[]): Promise<DeletedItem[]> {
  const lists = await Promise.all(
    models.map(async (model) => {
      const rows = await deletedRows(prisma, model, inProject(model, projectId));
      return rows.flatMap((row) =>
        toKnownItems(model, [row]).map(({ id, name, status }) => ({ model, id, name, status, deletedAt: row.deletedAt as Date, byPerson: !!row.deletedById })),
      );
    }),
  );
  return lists.flat().sort((a, b) => b.deletedAt.getTime() - a.deletedAt.getTime());
}

const tableOf = (prisma: PrismaService, model: KnownModel) => prisma[model] as unknown as { findMany(args: object): Promise<Row[]> };
const columns = (model: KnownModel) => {
  const spec: Spec = SPECS[model];
  return Object.fromEntries(['id', ...spec.name, ...(spec.status ? [spec.status] : [])].map((key) => [key, true]));
};
const deletedRows = (prisma: PrismaService, model: KnownModel, where: object) =>
  tableOf(prisma, model).findMany({
    where: { ...where, isDeleted: true },
    select: { ...columns(model), isDeleted: true, deletedAt: true, deletedById: true },
    orderBy: { deletedAt: 'desc' },
    take: MAX_DELETED,
  });

/** AI に渡す文。もとのプロンプトの「登録済みは出さない」より後に置き、番号で返させる */
export function knownSection(noun: string, items: readonly KnownItem[]): string[] {
  if (items.length === 0) return [];
  return [
    '',
    `# 登録済み・削除済みの${noun}`,
    ...items.map((item) => `${item.ref} [${item.status}] ${item.name}`),
    '',
    `上の${noun}と同じ内容の候補が見つかったときは、省かずに、ほかの候補と同じ配列へ {"sameAs": "K番号", "reason": "そう判断した根拠を40字以内"} だけを入れてください。`,
    '- 言い回しが違っても、指している内容が同じなら同じとみなす。',
    '- 「人が削除」は、人が不要と判断したもの。言い換えて新しい候補にしない。',
    '- 今回の内容に出てこない項目は、sameAs で返さない。',
    '- 新しい候補には sameAs を付けない。sameAs だけの項目は、件数の上限に数えない。',
  ];
}

/** 名前の見比べに使う形。空白・句読点・全角半角の違いを無視する */
const plain = (value: unknown) => text(value).normalize('NFKC').toLowerCase().replace(/[\s、。，．,.・「」『』（）()]/g, '');

/** AI の返事を、新しい候補と、登録済み・削除済みの項目に分ける */
export function splitKnown<T>(raw: readonly T[], items: readonly KnownItem[], nameOf: (item: T) => unknown): { fresh: T[]; known: KnownMatch[] } {
  const byRef = new Map(items.map((item) => [item.ref, item]));
  const byName = new Map<string, KnownItem>();
  // 同じ名前が、いまもあって前にも消されているときは、いまあるほうを優先する
  for (const item of [...items].sort((a, b) => Number(b.state === 'DELETED') - Number(a.state === 'DELETED'))) byName.set(plain(item.name), item);

  const found = new Map<KnownItem, string | null>();
  const names = new Set<string>();
  const fresh: T[] = [];
  for (const item of raw) {
    const { sameAs, reason } = (typeof item === 'object' && item !== null ? item : {}) as { sameAs?: unknown; reason?: unknown };
    const name = plain(nameOf(item));
    const pointed = byRef.get(text(sameAs).toUpperCase());
    const hit = byName.get(name || plain(pointed?.name)) ?? pointed;
    if (hit) {
      found.set(hit, found.get(hit) || (sameAs ? text(reason).slice(0, 200) : '') || null);
      continue;
    }
    if (name && names.has(name)) continue;
    names.add(name);
    if (name) fresh.push(item);
  }
  const known = items.flatMap((item) => (found.has(item) ? [{ model: item.model, id: item.id, name: item.name, state: item.state, status: item.status, reason: found.get(item) ?? null }] : []));
  return { fresh, known };
}
