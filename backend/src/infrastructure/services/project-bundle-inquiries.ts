import { DecisionStatus, InquiryKind, InquiryPriority, InquiryStatus } from '@prisma/client';
import { parseJstDay } from '../../domain';
import { CONFIDENCES, normalizeSource, toText } from '../../domain/services/record-provenance';
import {
  BundleRow,
  ImportMode,
  ImportTx,
  ImportWarnings,
  ModelInput,
  ModelSpec,
  delegateOf,
  rowRef,
} from './project-bundle-import';
import { dayString, normalizeCodes } from './record-fields';

/**
 * 確認事項・ご意見（inquiry）と決定の記録（decision）の、取り込みファイルでの形。
 *
 * ファイルでは、会議・相手・前の決定・もとの確認事項を名前や番号で書ける（meetingTitle /
 * stakeholderName / supersedesRef / inquiryRef）。取り込みエンジンは id で結ぶので、
 * 取り込む前に名前を id に直し、書き出すときに名前を足す。
 */

type Warn = (key: string, text: string) => void;

// ---- 行の整形 ----------------------------------------------------------------

const plainText = (v: unknown) => (typeof v === 'number' ? String(v) : v);
const requiredText = (v: unknown) => toText(v) ?? undefined;

/** 番号の一覧。文字だけなら「、」「,」や空白で分ける。 */
function codeList(value: unknown): string[] {
  const list = Array.isArray(value) ? value : typeof value === 'string' ? value.split(/[,、，;\s]+/) : [value];
  return normalizeCodes(list.map((v) => toText(v) ?? ''));
}

/** ファイルにある項目だけを決まった形に直す。undefined になった項目は「無かった」ことにする。 */
function tidy(row: BundleRow, fields: Record<string, (value: unknown) => unknown>): BundleRow {
  const out = { ...row };
  for (const [key, fix] of Object.entries(fields)) {
    if (!(key in out)) continue;
    out[key] = fix(out[key]);
    if (out[key] === undefined) delete out[key];
  }
  return out;
}

const oneOf = (field: string, values: readonly string[], warn: Warn) => (value: unknown) => {
  if (value === null || value === '') return null;
  if (values.includes(value as string)) return value;
  warn(field, `${field} の値が正しくない {n} 件は、この項目を取り込みませんでした（${values.join(' / ')}）`);
  return undefined;
};

const day = (field: string, warn: Warn) => (value: unknown) => {
  if (value === null || value === '') return null;
  const at = typeof value === 'string' ? parseJstDay(value) : null;
  if (at) return at.toISOString();
  warn(field, `${field} を日付として認識できない {n} 件は、日付を取り込みませんでした（例: 2026-01-31）`);
  return undefined;
};

const commonFields = (warn: Warn) => ({
  title: requiredText,
  requirementCodes: codeList,
  screenCodes: codeList,
  source: normalizeSource,
  confidence: oneOf('confidence', CONFIDENCES, warn),
  order: (v: unknown) => (Number.isInteger(v) ? v : undefined),
});

const defaultTitle = (data: BundleRow) => {
  data.title ??= data.externalRef ?? '（題名なし）';
  return null;
};

const exportDays =
  (...fields: string[]) =>
  (row: BundleRow): BundleRow => {
    const out = { ...row };
    for (const f of fields) out[f] = dayString((row[f] as Date | null) ?? null);
    return out;
  };

// ---- 形式の説明（JSON Schema） ------------------------------------------------

const nullable = (description: string) => ({ type: ['string', 'null'], description });
const enumOf = (values: Record<string, string>, description: string) => ({
  type: 'string',
  enum: Object.keys(values),
  description,
});
const codes = (description: string) => ({ type: 'array', items: { type: 'string' }, description });

const COMMON_SCHEMA = {
  ref: {
    type: 'string',
    description:
      'Id of this record in the source material. When a row with the same "ref" already exists in the project it is UPDATED (also in mode=merge); only the fields present in the file are overwritten.',
  },
  title: { type: 'string' },
  meetingTitle: nullable(
    'Title of the meeting record (meetingOccurrence.title), looked up in this file first, then in the project. When several meetings share the title, the one held on source.date / decidedAt / answeredAt is used.',
  ),
  requirementCodes: codes('Requirement codes such as "REQ-001".'),
  screenCodes: codes('Screen ids such as "S-01".'),
  source: {
    type: ['object', 'null'],
    description: 'Where this record came from.',
    properties: { title: { type: 'string' }, date: { type: 'string' }, place: { type: 'string' } },
  },
  confidence: { type: ['string', 'null'], enum: [...CONFIDENCES, null] },
  order: { type: 'integer' },
};

// ---- モデルの宣言 --------------------------------------------------------------

export const INQUIRY_RECORD: ModelSpec = {
  model: 'inquiry',
  includeProjectId: true,
  refField: 'externalRef',
  matchById: true,
  fks: [
    { field: 'stakeholderId', required: false },
    { field: 'meetingOccurrenceId', required: false },
  ],
  normalizeRow: (row, warn) =>
    tidy(row, {
      ...commonFields(warn),
      kind: oneOf('kind', Object.keys(InquiryKind), warn),
      priority: oneOf('priority', Object.keys(InquiryPriority), warn),
      status: oneOf('status', Object.keys(InquiryStatus), warn),
      dueDate: day('dueDate', warn),
      answeredAt: day('answeredAt', warn),
      category: toText,
      department: toText,
      person: toText,
      body: plainText,
      reason: plainText,
      assumption: plainText,
      answer: plainText,
      response: plainText,
      declineReason: plainText,
    }),
  prepareCreate: defaultTitle,
  exportRow: exportDays('dueDate', 'answeredAt'),
  rowSchema: {
    ...COMMON_SCHEMA,
    kind: enumOf(
      InquiryKind,
      'QUESTION = question, DOCUMENT_REQUEST = please send a document, DECISION_REQUEST = please decide, FEEDBACK = opinion or request received. Default QUESTION.',
    ),
    body: nullable('Full text of the question or feedback.'),
    reason: nullable('Why we ask.'),
    assumption: nullable('What we assume until answered.'),
    category: nullable('Free category.'),
    department: nullable('Department of the other party.'),
    person: nullable('Person of the other party.'),
    stakeholderName: nullable('Stakeholder name to link, looked up in this file first, then in the project.'),
    priority: enumOf(InquiryPriority, 'Default MEDIUM.'),
    dueDate: nullable('YYYY-MM-DD'),
    status: enumOf(
      InquiryStatus,
      'DRAFT = not sent, WAITING = waiting for an answer, ANSWERED, IN_PROGRESS, PARTIAL = partly done, DONE, DECLINED, NOT_NEEDED. Default DRAFT.',
    ),
    answer: nullable('Answer received.'),
    answeredAt: nullable('YYYY-MM-DD'),
    response: nullable('What we did about it (mainly FEEDBACK).'),
    declineReason: nullable('Why it was declined.'),
  },
};

export const DECISION_RECORD: ModelSpec = {
  model: 'decision',
  includeProjectId: true,
  refField: 'externalRef',
  matchById: true,
  fks: [
    { field: 'meetingOccurrenceId', required: false },
    { field: 'inquiryId', required: false },
  ],
  deferredFks: ['supersedesId'],
  normalizeRow: (row, warn) =>
    tidy(row, {
      ...commonFields(warn),
      status: oneOf('status', Object.keys(DecisionStatus), warn),
      decidedAt: day('decidedAt', warn),
      decidedBy: toText,
      detail: plainText,
      reason: plainText,
      rejected: plainText,
    }),
  prepareCreate: defaultTitle,
  exportRow: exportDays('decidedAt'),
  rowSchema: {
    ...COMMON_SCHEMA,
    detail: nullable('What was decided, in detail.'),
    reason: nullable('Why.'),
    rejected: nullable('Alternatives that were rejected, and why.'),
    decidedBy: nullable('Who decided.'),
    decidedAt: nullable('YYYY-MM-DD'),
    status: enumOf(
      DecisionStatus,
      'ACTIVE = in effect, SUPERSEDED = replaced by a later decision, TENTATIVE. Default ACTIVE. A decision named in another decision\'s supersedesRef becomes SUPERSEDED automatically.',
    ),
    supersedesRef: nullable('"ref" of the previous decision this one replaces.'),
    inquiryRef: nullable('"ref" of the inquiry whose answer led to this decision.'),
  },
};

// ---- 名前 → id（取り込む前） ---------------------------------------------------

interface NameLink {
  /** ファイルに書く項目 */
  name: string;
  /** 結ぶ列 */
  fk: string;
  target: string;
  /** 参照先の、名前を持つ列 */
  key: string;
  what: string;
}

const MEETING_LINK: NameLink = {
  name: 'meetingTitle', fk: 'meetingOccurrenceId', target: 'meetingOccurrence', key: 'title', what: '会議',
};

const NAME_LINKS: Record<string, NameLink[]> = {
  inquiry: [
    MEETING_LINK,
    { name: 'stakeholderName', fk: 'stakeholderId', target: 'stakeholder', key: 'name', what: 'ステークホルダー' },
  ],
  decision: [
    MEETING_LINK,
    { name: 'supersedesRef', fk: 'supersedesId', target: 'decision', key: 'externalRef', what: '前の決定' },
    { name: 'inquiryRef', fk: 'inquiryId', target: 'inquiry', key: 'externalRef', what: '確認事項' },
  ],
};

interface Candidate {
  id: string;
  name: string;
  /** 開催日（会議だけ） */
  day: string | null;
}

/** 空白や全角・半角の違いを無視して比べる。 */
const nameKey = (v: unknown) => (toText(v) ?? '').normalize('NFKC').replace(/\s+/g, '');

const toDay = (v: unknown): string | null => {
  const raw = v instanceof Date ? v.toISOString() : typeof v === 'string' ? v : '';
  return dayString(parseJstDay(raw));
};

/** 名前や番号で書かれた結びつきを id に直した inputs を返す（ほかのモデルはそのまま）。 */
export async function linkRecordsByName(
  tx: ImportTx,
  projectId: string,
  mode: ImportMode,
  inputs: ModelInput[],
  warnings: ImportWarnings,
): Promise<ModelInput[]> {
  if (!inputs.some((i) => NAME_LINKS[i.spec.model])) return inputs;

  const cache = new Map<string, { file: Candidate[]; db: Candidate[] }>();
  const candidates = async ({ target, key }: NameLink) => {
    const cached = cache.get(target);
    if (cached) return cached;
    const input = inputs.find((i) => i.spec.model === target);
    const file = (input?.rows ?? []).flatMap((row) => {
      const ref = rowRef(input!.spec, row);
      const id = toText(row.id) ?? (ref === null ? null : `ref:${ref}`);
      if (!id) return [];
      return [{ id, name: nameKey(key === 'externalRef' ? ref : row[key]), day: toDay(row.heldAt) }];
    });
    // 置換でファイルに無い行はこのあと消えるので、結ぶ先にしない。
    const rows =
      input && mode === 'replace'
        ? []
        : ((await delegateOf(tx, target).findMany({
            where: { projectId },
            select: { id: true, [key]: true, ...(target === 'meetingOccurrence' ? { heldAt: true } : {}) },
          })) as BundleRow[]);
    const db = rows.map((r) => ({ id: r.id as string, name: nameKey(r[key]), day: toDay(r.heldAt) }));
    cache.set(target, { file, db });
    return { file, db };
  };

  /** 名前に合う行。1 つに決まらなければ件数を返す。 */
  const find = async (link: NameLink, row: BundleRow): Promise<string | number> => {
    const { file, db } = await candidates(link);
    const wanted = nameKey(row[link.name]);
    const match = (list: Candidate[]) => list.filter((c) => c.name === wanted);
    const hits = match(file).length > 0 ? match(file) : match(db);
    if (hits.length === 1 || (hits.length > 1 && link.key === 'externalRef')) return hits[0].id;
    for (const at of [normalizeSource(row.source)?.date, row.decidedAt, row.answeredAt]) {
      const sameDay = at ? hits.filter((h) => h.day === toDay(at)) : [];
      if (sameDay.length === 1) return sameDay[0].id;
    }
    return hits.length;
  };

  const linkRow = async (input: ModelInput, raw: BundleRow): Promise<BundleRow> => {
    const row = { ...raw };
    for (const link of NAME_LINKS[input.spec.model]) {
      if (!(link.name in row)) continue;
      const name = toText(row[link.name]);
      const id = toText(row[link.fk]);
      const known = id && Object.values(await candidates(link)).some((list) => list.some((c) => c.id === id));
      if (!known && name) {
        const found = await find(link, row);
        if (typeof found === 'string') {
          row[link.fk] = found;
        } else {
          delete row[link.fk];
          const why = found > 1 ? '同じ題名のものが複数あり、特定できない' : '見つからない';
          warnings.add(
            `link:${input.spec.model}.${link.name}:${name}`,
            (n) => `${input.label}: ${link.what}「${name}」が${why}ため、${n} 件は紐付けずに取り込みました`,
          );
        }
      } else if (!id && !name) {
        row[link.fk] = null;
      }
      delete row[link.name];
    }
    return row;
  };

  const out: ModelInput[] = [];
  for (const input of inputs) {
    if (!NAME_LINKS[input.spec.model]) {
      out.push(input);
      continue;
    }
    const rows: BundleRow[] = [];
    for (const row of input.rows) rows.push(await linkRow(input, row));
    out.push({ ...input, rows: await numberNewRows(tx, projectId, mode, input.spec, rows) });
  }
  return out;
}

/** 並び順の無い新しい行を、ファイルの順で最後に置く（すでにある行の並びは変えない）。 */
async function numberNewRows(
  tx: ImportTx,
  projectId: string,
  mode: ImportMode,
  spec: ModelSpec,
  rows: BundleRow[],
): Promise<BundleRow[]> {
  if (rows.every((r) => Number.isInteger(r.order))) return rows;
  const existing = (await delegateOf(tx, spec.model).findMany({
    where: { projectId },
    select: { id: true, externalRef: true, order: true },
  })) as Array<{ id: string; externalRef: string | null; order: number }>;
  const known = new Set(existing.flatMap((r) => [r.id, `ref:${r.externalRef}`]));
  const orders = [...(mode === 'replace' ? [] : existing), ...rows].map((r) => Number(r.order) || 0);
  let last = Math.max(0, ...orders);
  return rows.map((row) => {
    if (Number.isInteger(row.order)) return row;
    if (known.has(String(row.id)) || known.has(`ref:${rowRef(spec, row)}`)) return row;
    return { ...row, order: ++last };
  });
}

// ---- 決定のつながりの後始末（取り込んだ後） --------------------------------------

/** つながりの輪を外し、次の決定がある決定を「置き換え済み」にそろえる。 */
export async function settleDecisions(
  tx: ImportTx,
  projectId: string,
  warnings: ImportWarnings,
): Promise<void> {
  const table = delegateOf(tx, 'decision');
  const rows = (await table.findMany({
    where: { projectId },
    select: { id: true, title: true, status: true, supersedesId: true },
  })) as Array<{ id: string; title: string; status: string; supersedesId: string | null }>;
  const byId = new Map(rows.map((r) => [r.id, r]));

  const checked = new Set<string>();
  for (const start of rows) {
    const path = new Set<string>();
    let at: (typeof rows)[number] | undefined = start;
    while (at && !checked.has(at.id)) {
      path.add(at.id);
      const next: string | null = at.supersedesId;
      if (next && path.has(next)) {
        const { id, title } = at;
        await table.updateMany({ where: { id }, data: { supersedesId: null } });
        at.supersedesId = null;
        warnings.add(`decision-loop:${id}`, () =>
          next === id
            ? `決定の記録: 「${title}」は、自分自身が「前の決定」になっていたため、紐付けを解除しました`
            : `決定の記録: 「${title}」の「前の決定」は、前後関係が循環するため解除しました`,
        );
      }
      at = at.supersedesId ? byId.get(at.supersedesId) : undefined;
    }
    for (const id of path) checked.add(id);
  }

  const replaced = new Set(rows.map((r) => r.supersedesId));
  const ids = rows.filter((r) => replaced.has(r.id) && r.status !== 'SUPERSEDED').map((r) => r.id);
  if (ids.length > 0) {
    await table.updateMany({ where: { id: { in: ids } }, data: { status: 'SUPERSEDED' } });
  }
}

// ---- id → 名前（書き出し） -----------------------------------------------------

type FindMany = { findMany(args: unknown): Promise<unknown> };

/** 並び（order）の順。同じ値なら ref・題名の順（DB が返す順番は決まっていないため）。 */
const byOrder = (a: BundleRow, b: BundleRow) =>
  Number(a.order) - Number(b.order) ||
  String(a.ref ?? '').localeCompare(String(b.ref ?? '')) ||
  String(a.title).localeCompare(String(b.title));

/** 書き出す行を並び順にそろえ、結びつきの名前（meetingTitle など）を足す。 */
export async function addLinkNames(
  db: object,
  projectId: string,
  byModel: Record<string, BundleRow[]>,
): Promise<void> {
  for (const [model, links] of Object.entries(NAME_LINKS)) {
    const rows = byModel[model];
    if (!rows?.length) continue;
    rows.sort(byOrder);
    for (const { name, fk, target, key } of links) {
      const targets = (await (delegateOf(db as ImportTx, target) as FindMany).findMany({
        where: { projectId },
        select: { id: true, [key]: true },
      })) as BundleRow[];
      const names = new Map(targets.map((t) => [t.id, t[key]]));
      for (const row of rows) row[name] = names.get(row[fk]) ?? null;
    }
  }
}
