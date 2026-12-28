/**
 * 「背景・目的」ページの項目の定義と、JSON（ProjectCharter.details）の扱い。
 * 保存側の同じ定義: backend/src/domain/services/charter-details.ts
 *
 * 昔からある background / purpose / successCriteria（文章）は details に移さず、
 * 「まとめ」の欄としてそのまま編集する。
 */

import type { ProjectCharter, ProjectCharterInput } from './pmbok';
import { splitItems, splitStates } from './split-states';

// ---------------------------------------------------------------------------
// 項目の定義（画面の並び順）
// ---------------------------------------------------------------------------

export interface CharterField<K extends string> {
  key: K;
  label: string;
  /** 見出しの横に添える短い説明 */
  hint?: string;
  /** 空欄に薄く出す例 */
  example: string;
}

type SummaryKey = 'background' | 'purpose' | 'successCriteria';

export const SUMMARY_FIELDS: Record<SummaryKey, { label: string; example: string }> = {
  background: {
    label: '背景のまとめ',
    example: '例：発注は手作業のつなぎ合わせで、ミスと手戻りが続いている。',
  },
  purpose: {
    label: '目的のまとめ',
    example: '例：転記と二重入力をなくし、発注ミスを減らす。',
  },
  successCriteria: {
    label: '成功基準のまとめ',
    example: '例：発注ミスが月2件以下になり、担当者が残業なしで回せている。',
  },
};

export const BACKGROUND_FIELDS = [
  {
    key: 'trigger',
    label: 'きっかけ・経緯',
    example: '例：去年の秋に発注ミスが続き、取引先から改善を求められた。',
  },
  {
    key: 'environment',
    label: '外部環境の変化',
    hint: '市場・法令・取引先',
    example: '例：主な仕入先が、来年度で FAX 注文をやめる。',
  },
  {
    key: 'problem',
    label: '現在の課題と影響',
    example: '例：転記ミスが月10件。直すのに毎月20時間かかっている。',
  },
  {
    key: 'whyNow',
    label: '今取り組む理由',
    hint: '取り組まない場合の影響',
    example: '例：担当者が3月に退職し、今の手順を続けられなくなる。',
  },
] as const satisfies readonly CharterField<string>[];

export const PURPOSE_FIELDS = [
  {
    key: 'strategy',
    label: '会社の方針・経営目標との関連',
    example: '例：中期計画の「事務作業を3割減らす」に当たる。',
  },
  {
    key: 'outcome',
    label: 'このプロジェクトで実現すること',
    example: '例：注文の受付から在庫の引き当てまで、打ち直しなしで終わる。',
  },
] as const satisfies readonly CharterField<string>[];

export const GOAL_FIELDS = [
  { key: 'goal', label: '目標', example: '例：発注ミスを減らす' },
  { key: 'metric', label: '指標', example: '例：月の件数' },
  { key: 'current', label: '現在値', example: '例：10件' },
  { key: 'target', label: '目標値', example: '例：2件' },
  { key: 'due', label: '期限', example: '例：3月末' },
] as const satisfies readonly CharterField<string>[];

export const CRITERION_FIELDS = [
  { key: 'criterion', label: '基準', example: '例：発注ミスが月2件以下' },
  { key: 'method', label: '確認方法', example: '例：毎月の集計表で見る' },
  { key: 'judge', label: '判定者', example: '例：購買部長' },
  { key: 'timing', label: '時期', example: '例：稼働の3か月後' },
] as const satisfies readonly CharterField<string>[];

export const RESOURCE_STATES = [
  { key: 'asis', label: 'ASIS', hint: '現状' },
  { key: 'tobe', label: 'TOBE', hint: '目指す状態' },
  { key: 'gap', label: 'GAP', hint: '不足・差分' },
] as const;

/** 人・もの・金。それぞれ何行でも書ける表にする。 */
export const RESOURCE_FIELDS = [
  {
    key: 'people',
    label: '人',
    hint: '体制・人数・スキル・役割',
    examples: {
      topic: '例：発注の手順',
      asis: '例：発注の手順を知るのは2人だけ。',
      tobe: '例：5人が同じ手順でできる。',
      gap: '例：手順書と、3人分の研修が足りない。',
    },
  },
  {
    key: 'assets',
    label: 'もの',
    hint: '設備・システム・道具・情報',
    examples: {
      topic: '例：在庫と注文の画面',
      asis: '例：在庫は Excel、注文は紙と FAX。',
      tobe: '例：在庫と注文を1つの画面で見る。',
      gap: '例：新しいシステムと、商品データの整理。',
    },
  },
  {
    key: 'money',
    label: '金',
    hint: '費用・売上・投資・予算',
    examples: {
      topic: '例：発注ミスの損失',
      asis: '例：発注ミスの損失が年600万円。',
      tobe: '例：損失を年100万円以下にする。',
      gap: '例：初期費用のうち700万円がまだ予算に無い。',
    },
  },
] as const;

/** スコープの表の列。区分は、実施することか対象外か。 */
export const SCOPE_FIELDS = [
  { key: 'kind', label: '区分', example: '実施' },
  { key: 'item', label: '項目', example: '例：在庫の業務' },
  { key: 'note', label: '内容・理由', example: '例：倉庫2か所。店舗の在庫は来期に検討' },
] as const satisfies readonly CharterField<string>[];
export const SCOPE_KINDS = [
  { value: 'IN', label: '実施' },
  { value: 'OUT', label: '対象外' },
] as const;

export const BUDGET_NOTE = { label: '予算の補足', example: '例：年間の保守費用は、来期の予算に計上する' };

// ---------------------------------------------------------------------------
// 形
// ---------------------------------------------------------------------------

type KeyOf<T extends readonly { key: string }[]> = T[number]['key'];
type Texts<K extends string> = Record<K, string>;
type Row<K extends string> = { id: string } & Texts<K>;

export type CharterGoal = Row<KeyOf<typeof GOAL_FIELDS>>;
/** judgeIds: 判定する人（ステークホルダーの id）。judge は、登録していない相手を書く文字。 */
export type CharterCriterion = Row<KeyOf<typeof CRITERION_FIELDS>> & { judgeIds: string[] };

/** 会社の人・もの・金の1行。gapItemIds: つながる GAP 一覧の項目の id */
export type CharterResourceRow = Row<'topic' | KeyOf<typeof RESOURCE_STATES>> & { gapItemIds: string[] };
export type ResourceKind = KeyOf<typeof RESOURCE_FIELDS>;

/** スコープの1行。requirementIds・gapItemIds: つながる要求と、GAP 一覧の項目の id */
export type CharterScopeItem = Row<KeyOf<typeof SCOPE_FIELDS>> & {
  kind: (typeof SCOPE_KINDS)[number]['value'];
  requirementIds: string[];
  gapItemIds: string[];
};

/** 行で持つ表 */
export type CharterTable = 'goals' | 'criteria' | 'scope' | ResourceKind;

/** 人が表から削除した行。at は、表の何番目にあったか */
export interface CharterDeletedRow {
  table: CharterTable;
  at: number;
  deletedAt: string;
  row: { id: string } & Record<string, unknown>;
}

/** 画面で使う形。書かれていない項目は '' でそろえてある。 */
export interface CharterDetails {
  background: Texts<KeyOf<typeof BACKGROUND_FIELDS>>;
  purpose: Texts<KeyOf<typeof PURPOSE_FIELDS>> & { goals: CharterGoal[] };
  success: { criteria: CharterCriterion[] };
  resources: Record<ResourceKind, CharterResourceRow[]>;
  scope: CharterScopeItem[];
  deleted: CharterDeletedRow[];
}

type TextsPatch<T> = { [K in keyof T]?: string | null };
/** 表の行の変更。id で突き合わせ、渡した列だけ変わる。deleted: true で削除し、false で元に戻す。after は、新しい行を入れる場所（この id の行のすぐ下）。 */
type RowPatch<T extends { id: string }> = { id: string; deleted?: boolean; after?: string } & {
  [K in keyof Omit<T, 'id'>]?: T[K] | null;
};

/** 保存で送る形。渡した項目だけ変わる。 */
export interface CharterDetailsPatch {
  background?: TextsPatch<CharterDetails['background']>;
  purpose?: TextsPatch<Omit<CharterDetails['purpose'], 'goals'>> & { goals?: RowPatch<CharterGoal>[] };
  success?: { criteria?: RowPatch<CharterCriterion>[] };
  resources?: { [K in ResourceKind]?: { rows: RowPatch<CharterResourceRow>[] } };
  scope?: { items?: RowPatch<CharterScopeItem>[] };
}

type Rec = Record<string, unknown>;

const asRecord = (value: unknown): Rec =>
  value && typeof value === 'object' && !Array.isArray(value) ? (value as Rec) : {};
const asText = (value: unknown): string => (typeof value === 'string' ? value : '');
const isFilled = (value: unknown): boolean =>
  Array.isArray(value) ? value.length > 0 : asText(value).trim() !== '';
const asIds = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((id): id is string => typeof id === 'string' && id !== '') : [];

const readTexts = <K extends string>(source: unknown, fields: readonly { key: K }[]) =>
  Object.fromEntries(fields.map(({ key }) => [key, asText(asRecord(source)[key])])) as Texts<K>;

const RESOURCE_COLUMNS = [{ key: 'topic' }, ...RESOURCE_STATES] as const;

/** 人・もの・金の行。前の形（1マスずつの文章）は、種類と同じ名前の id の1行として読む（保存側と同じ）。 */
const readResources = (source: unknown, kind: ResourceKind): CharterResourceRow[] => {
  const former = readTexts(source, RESOURCE_STATES);
  const raws = asRecord(source).rows;
  return [
    ...(Object.values(former).some(isFilled) ? [{ id: kind, ...former }] : []),
    ...(Array.isArray(raws) ? raws : []),
  ].flatMap((raw) => {
    const [row] = readRows([raw], RESOURCE_COLUMNS);
    return row ? [{ ...row, gapItemIds: asIds(asRecord(raw).gapItemIds) }] : [];
  });
};

const readCriteria = (source: unknown): CharterCriterion[] => {
  const ids = new Map((Array.isArray(source) ? source : []).map((raw) => [asRecord(raw).id, asIds(asRecord(raw).judgeIds)]));
  return readRows(source, CRITERION_FIELDS).map((row) => ({ ...row, judgeIds: ids.get(row.id) ?? [] }));
};

const readScope = (source: unknown): CharterScopeItem[] =>
  (Array.isArray(source) ? source : []).flatMap((raw) => {
    const [row] = readRows([raw], SCOPE_FIELDS);
    const { requirementIds, gapItemIds } = asRecord(raw);
    return row ? [{ ...row, kind: row.kind === 'OUT' ? 'OUT' : 'IN', requirementIds: asIds(requirementIds), gapItemIds: asIds(gapItemIds) } as const] : [];
  });

const readTable = (table: CharterTable, rows: unknown): CharterDeletedRow['row'][] => {
  if (table === 'goals') return readRows(rows, GOAL_FIELDS);
  if (table === 'criteria') return readCriteria(rows);
  if (table === 'scope') return readScope(rows);
  return readResources({ rows }, table);
};
export const CHARTER_TABLES: readonly CharterTable[] = ['goals', 'criteria', 'scope', 'people', 'assets', 'money'];

const readDeleted = (source: unknown): CharterDeletedRow[] =>
  (Array.isArray(source) ? source : []).flatMap((raw) => {
    const { table, at, deletedAt, row } = asRecord(raw);
    const name = CHARTER_TABLES.find((key) => key === table);
    const [kept] = name ? readTable(name, [row]) : [];
    return name && kept ? [{ table: name, at: Number(at) || 0, deletedAt: asText(deletedAt), row: kept }] : [];
  });

const readRows = <K extends string>(source: unknown, fields: readonly { key: K }[]) =>
  (Array.isArray(source) ? source : []).flatMap((raw) => {
    const id = asText(asRecord(raw).id);
    return id ? [{ id, ...readTexts(raw, fields) } as Row<K>] : [];
  });

/** 保存されている JSON を画面で使う形にそろえる（null・古い形・壊れた形でも落ちない）。 */
export function normalizeDetails(raw: unknown): CharterDetails {
  const d = asRecord(raw);
  const resources = asRecord(d.resources);
  return {
    background: readTexts(d.background, BACKGROUND_FIELDS),
    purpose: {
      ...readTexts(d.purpose, PURPOSE_FIELDS),
      goals: readRows(asRecord(d.purpose).goals, GOAL_FIELDS),
    },
    success: { criteria: readCriteria(asRecord(d.success).criteria) },
    resources: {
      people: readResources(resources.people, 'people'),
      assets: readResources(resources.assets, 'assets'),
      money: readResources(resources.money, 'money'),
    },
    scope: readScope(asRecord(d.scope).items),
    deleted: readDeleted(d.deleted),
  };
}

// ---------------------------------------------------------------------------
// 送る前・送信中の入力を画面に重ねる
// ---------------------------------------------------------------------------

function applyTexts<T extends object>(now: T, patch: object | undefined): T {
  const changed = Object.entries(patch ?? {}).filter(([, value]) => value !== undefined);
  return { ...now, ...Object.fromEntries(changed.map(([key, value]) => [key, value ?? ''])) };
}

/** 区分は、いつも値があるので数えない。 */
const isWritten = ({ id: _id, kind: _kind, ...cells }: CharterDeletedRow['row']): boolean => Object.values(cells).some(isFilled);

/** 表の変更を重ねる。削除した行は deleted に移し、deleted: false で元の場所に戻す（保存側と同じ）。 */
function applyRows<T extends { id: string }>(
  table: CharterTable,
  now: T[],
  patches: { id: string; deleted?: boolean; after?: string }[] | undefined,
  gone: { deleted: CharterDeletedRow[] },
): T[] {
  return (patches ?? []).reduce((rows, { deleted, after, ...patch }) => {
    const at = rows.findIndex((row) => row.id === patch.id);
    const isIt = (d: CharterDeletedRow) => d.table === table && d.row.id === patch.id;
    const kept = gone.deleted.find(isIt);
    if (deleted !== undefined) gone.deleted = gone.deleted.filter((d) => !isIt(d));
    if (deleted) {
      const row = rows[at] as CharterDeletedRow['row'] | undefined;
      if (row && isWritten(row)) gone.deleted = [...gone.deleted, { table, at, deletedAt: new Date().toISOString(), row }];
      return rows.filter(({ id }) => id !== patch.id);
    }
    if (deleted === false) return kept && at < 0 ? [...rows.slice(0, kept.at), kept.row as unknown as T, ...rows.slice(kept.at)] : rows;
    const place = rows.findIndex((row) => row.id === after) + 1 || rows.length;
    const next = at >= 0 ? rows : [...rows.slice(0, place), readTable(table, [{ id: patch.id }])[0] as unknown as T, ...rows.slice(place)];
    return next.map((row) => (row.id === patch.id ? applyTexts(row, patch) : row));
  }, now);
}

const EMPTY_CHARTER: ProjectCharter = {
  id: '',
  projectId: '',
  background: null,
  purpose: null,
  successCriteria: null,
  scopeIn: null,
  scopeOut: null,
  budgetNote: null,
  approverStakeholderId: null,
  sponsorStakeholderId: null,
  details: null,
  createdAt: '',
  updatedAt: '',
};

export function applyCharterPatch(
  charter: ProjectCharter | null,
  { details: patch, ...columns }: ProjectCharterInput,
): ProjectCharter {
  const next = { ...(charter ?? EMPTY_CHARTER), ...columns };
  if (!patch) return next;
  const now = normalizeDetails(next.details);
  const { goals, ...purposeTexts } = patch.purpose ?? {};
  const gone = { deleted: now.deleted };
  const resources = (kind: ResourceKind) => ({ rows: applyRows(kind, now.resources[kind], patch.resources?.[kind]?.rows, gone) });
  // 画面で使う形は行の並び、保存の形は { rows }。どちらの読み込みも normalizeDetails が受ける
  const details = {
    background: applyTexts(now.background, patch.background),
    purpose: { ...applyTexts(now.purpose, purposeTexts), goals: applyRows('goals', now.purpose.goals, goals, gone) },
    success: { criteria: applyRows('criteria', now.success.criteria, patch.success?.criteria, gone) },
    resources: { people: resources('people'), assets: resources('assets'), money: resources('money') },
    scope: { items: applyRows('scope', now.scope, patch.scope?.items, gone) },
    // 表を重ねるときに書き換わるので、最後に読む
    deleted: gone.deleted,
  };
  return { ...next, details };
}

// ---------------------------------------------------------------------------
// 判定する人
// ---------------------------------------------------------------------------

type Person = { id: string; name: string };

/** 選んだ人の、いまの登録名。登録から消えた人は出さない。 */
export const judgeNames = (judgeIds: readonly string[], people: readonly Person[]): string[] =>
  judgeIds.flatMap((id) => people.find((person) => person.id === id)?.name ?? []);

export const judgeText = (
  { judgeIds, judge }: Pick<CharterCriterion, 'judgeIds' | 'judge'>,
  people: readonly Person[],
): string => [...judgeNames(judgeIds, people), judge].filter(Boolean).join('、');

/** 「田中、監査役」のような文字から、登録されている人を見つける。決められない名前は文字のまま残す。 */
export function parseJudges(text: string, people: readonly Person[]): Pick<CharterCriterion, 'judgeIds' | 'judge'> {
  const judgeIds: string[] = [];
  const rest: string[] = [];
  for (const name of text.split(/[、,，\n]/).map((part) => part.trim()).filter(Boolean)) {
    const found = people.filter((person) => person.name.trim() === name);
    if (found.length !== 1) rest.push(name);
    else if (!judgeIds.includes(found[0].id)) judgeIds.push(found[0].id);
  }
  return { judgeIds, judge: rest.join('、') };
}

// ---------------------------------------------------------------------------
// まとめて書いた文章を、行に分ける
// ---------------------------------------------------------------------------

type ResourceSplit = Pick<CharterResourceRow, 'id' | 'topic'> & Texts<KeyOf<typeof RESOURCE_STATES>> & { after?: string };

/** 人・もの・金の1行を、いま・めざす姿・差 の組に分ける。1つ目は元の行に残し、続きはそのすぐ下に入れる。分けるものが無ければ null。 */
export function splitResourceRow(
  { id, topic, asis, tobe, gap }: CharterResourceRow,
  newId: () => string,
): ResourceSplit[] | null {
  let after = id;
  return (
    splitStates({ asis, tobe, gap })?.map((cells, i) => {
      if (i === 0) return { id, topic, ...cells };
      const row = { id: newId(), after, topic, ...cells };
      after = row.id;
      return row;
    }) ?? null
  );
}

/** 前からある「範囲」「対象外」の文章を、スコープの表の行にする。 */
export function scopeRowsFromText(
  { scopeIn, scopeOut }: Pick<ProjectCharter, 'scopeIn' | 'scopeOut'>,
  newId: () => string,
): Pick<CharterScopeItem, 'id' | 'kind' | 'item'>[] {
  const rows = (kind: CharterScopeItem['kind'], text: string | null) => splitItems(text ?? '').map((item) => ({ id: newId(), kind, item }));
  return [...rows('IN', scopeIn), ...rows('OUT', scopeOut)];
}

// ---------------------------------------------------------------------------
// 記入のようす
// ---------------------------------------------------------------------------

export interface Progress {
  filled: number;
  total: number;
}

const count = (values: unknown[]): Progress => ({
  filled: values.filter((v) => v === true || isFilled(v)).length,
  total: values.length,
});

/** 表は、何か書かれている行が1つでもあれば記入済みとみなす。 */
const hasRows = (rows: { id: string }[]): boolean => rows.some(isWritten);

/** phases: ロードマップのフェーズ（予算を、フェーズごとに持つ） */
export function charterProgress(charter: ProjectCharter | null, phases: readonly { budget: number | null }[] = []) {
  const c = charter ?? EMPTY_CHARTER;
  const d = normalizeDetails(c.details);
  const { goals, ...purposeTexts } = d.purpose;
  return {
    background: count([c.background, ...Object.values(d.background)]),
    purpose: count([c.purpose, ...Object.values(purposeTexts), hasRows(goals)]),
    success: count([c.successCriteria, hasRows(d.success.criteria)]),
    resources: count(
      Object.values(d.resources).flatMap((rows) => RESOURCE_STATES.map(({ key }) => rows.some((row) => isFilled(row[key])))),
    ),
    deciders: count([c.sponsorStakeholderId, c.approverStakeholderId]),
    scope: count(([['IN', c.scopeIn], ['OUT', c.scopeOut]] as const).map(([kind, text]) => isFilled(text) || hasRows(d.scope.filter((row) => row.kind === kind)))),
    budget: count([phases.some(({ budget }) => budget !== null), c.budgetNote]),
  };
}

// ---------------------------------------------------------------------------
// 変更履歴に出す名前
// ---------------------------------------------------------------------------

const COLUMN_LABELS: Record<string, string> = {
  ...Object.fromEntries(Object.entries(SUMMARY_FIELDS).map(([key, f]) => [key, f.label])),
  scopeIn: '範囲',
  scopeOut: '対象外',
  budgetNote: '予算',
  sponsorStakeholderId: 'スポンサー',
  approverStakeholderId: '承認者',
};

const labelsIn = (source: unknown, fields: readonly { key: string; label: string }[]) =>
  fields.filter(({ key }) => key in asRecord(source)).map(({ label }) => label);

/** 変更履歴に残った保存内容から、どの項目を変えたのかを言葉にする。分からなければ ''。 */
export function describeCharterChange(body: string | null): string {
  if (!body) return '';
  let raw: Rec;
  try {
    raw = asRecord(JSON.parse(body));
  } catch {
    // 長い文章は記録が途中で切れている。先頭の項目名だけでも出す。
    raw = { [/^\{"(\w+)"/.exec(body)?.[1] ?? '']: '' };
  }
  const d = asRecord(raw.details);
  const purpose = asRecord(d.purpose);
  return [
    ...Object.keys(raw).flatMap((key) => COLUMN_LABELS[key] ?? []),
    ...labelsIn(d.background, BACKGROUND_FIELDS),
    ...labelsIn(purpose, PURPOSE_FIELDS),
    ...('goals' in purpose ? ['数値目標'] : []),
    ...('criteria' in asRecord(d.success) ? ['成功基準の表'] : []),
    ...('items' in asRecord(d.scope) ? ['スコープの表'] : []),
    ...RESOURCE_FIELDS.flatMap(({ key, label }) => {
      const change = asRecord(asRecord(d.resources)[key]);
      return [...labelsIn(change, RESOURCE_STATES).map((state) => `${label}の${state}`), ...('rows' in change ? [`${label}の表`] : [])];
    }),
  ].join('、');
}
