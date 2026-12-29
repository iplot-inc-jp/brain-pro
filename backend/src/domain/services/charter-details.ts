/**
 * 「背景・目的」ページの小項目（ProjectCharter.details）の形と、まとめ方。
 *
 * details は JSON 1列に次をまとめて持つ。
 *  - background: 背景の小項目（きっかけ / 外部環境 / 困りごと / なぜ今）
 *  - purpose:    目的の小項目（会社の方針 / 実現すること）と、測れる目標の表
 *  - success:    成功基準の表。判定する人は、ステークホルダーの id（judgeIds）と、
 *                登録していない相手を書く文字（judge）の両方で持てる
 *  - resources:  会社としての 人・もの・金。それぞれ何行でも持て、1行に ASIS → TOBE → GAP と、
 *                つながる GAP 一覧の項目（gapItemIds）が並ぶ。前は1マスずつの文章だったので、
 *                その形（{ asis, tobe, gap }）は、種類と同じ名前の id の1行として読む
 *  - scope:      スコープの表。1行に、実施することか対象外か（kind）と、項目・内容と理由。
 *                つながる要求（requirementIds）と GAP 一覧の項目（gapItemIds）も持てる
 *  - lists:      まとめと小項目を、1件1行で書くリスト。項目ごとに列が決まっている。
 *                文章（background.trigger など）から移すときは、行を足して、文章を空にする
 *  - deleted:    人が表から削除した行。表には出さず、ここに残す（元に戻せる）
 *
 * 昔からある background / purpose / successCriteria（文章）は元の列のまま残す。
 * ここではその文章を書き換えない（リストに移すかどうかは、人が決める）。
 *
 * 画面側の同じ定義: frontend/src/lib/charter-details.ts
 */

// ---- 形 --------------------------------------------------------------------

export const CHARTER_BACKGROUND_KEYS = [
  'trigger',
  'environment',
  'problem',
  'whyNow',
] as const;
export const CHARTER_PURPOSE_KEYS = ['strategy', 'outcome'] as const;
export const CHARTER_GOAL_KEYS = [
  'goal',
  'metric',
  'current',
  'target',
  'due',
] as const;
export const CHARTER_CRITERION_KEYS = [
  'criterion',
  'method',
  'judge',
  'timing',
] as const;
export const CHARTER_RESOURCE_KEYS = ['people', 'assets', 'money'] as const;
export const CHARTER_STATE_KEYS = ['asis', 'tobe', 'gap'] as const;
export const CHARTER_RESOURCE_ROW_KEYS = ['topic', ...CHARTER_STATE_KEYS] as const;
/** IN=実施すること / OUT=対象外 */
export const CHARTER_SCOPE_KINDS = ['IN', 'OUT'] as const;
export const CHARTER_SCOPE_KEYS = ['kind', 'item', 'note'] as const;
/** まとめと小項目のリスト。timing=時期、topic=区分、item=内容、note=影響や効果 */
export const CHARTER_LISTS = {
  backgroundSummary: ['topic', 'item'],
  trigger: ['timing', 'item'],
  environment: ['topic', 'item', 'note'],
  problem: ['item', 'note'],
  whyNow: ['item', 'note'],
  purposeSummary: ['topic', 'item'],
  strategy: ['item', 'note'],
  outcome: ['item', 'note'],
  successSummary: ['topic', 'item'],
} as const;
export type CharterList = keyof typeof CHARTER_LISTS;
export const CHARTER_LIST_NAMES = Object.keys(CHARTER_LISTS) as CharterList[];

type Texts<K extends string> = Partial<Record<K, string>>;
type Row<K extends string> = { id: string } & Record<K, string>;

export type CharterGoal = Row<(typeof CHARTER_GOAL_KEYS)[number]>;
/** judgeIds: 判定する人（ステークホルダーの id）。だれもいないときは項目ごと持たない。 */
export type CharterCriterion = Row<(typeof CHARTER_CRITERION_KEYS)[number]> & {
  judgeIds?: string[];
};

/** gapItemIds: つながる GAP 一覧の項目の id。1つもないときは項目ごと持たない。 */
export type CharterResourceRow = Row<(typeof CHARTER_RESOURCE_ROW_KEYS)[number]> & {
  gapItemIds?: string[];
};

/** スコープの1行。つながる要求・GAP が1つもないときは、その項目ごと持たない。 */
export type CharterScopeItem = Row<(typeof CHARTER_SCOPE_KEYS)[number]> & {
  kind: (typeof CHARTER_SCOPE_KINDS)[number];
  requirementIds?: string[];
  gapItemIds?: string[];
};

/** リストの1行。項目ごとに決めた列だけを持つ。 */
export type CharterListRow = { id: string; item: string } & Texts<
  'topic' | 'timing' | 'note'
>;

/** 表の行の形。texts=文字の列、ids=ほかの一覧の id を並べて持つ列（of は、その一覧の名前）。 */
interface RowShape {
  texts: readonly string[];
  ids?: readonly { key: string; of: string }[];
  /** 決まった値だけを取る列。知らない値は、先頭の値として読む */
  choices?: Record<string, readonly string[]>;
}
const RESOURCE_ROW: RowShape = {
  texts: CHARTER_RESOURCE_ROW_KEYS,
  ids: [{ key: 'gapItemIds', of: 'GapItem' }],
};
/** 行で持つ表。 */
const TABLES = {
  goals: { texts: CHARTER_GOAL_KEYS },
  criteria: {
    texts: CHARTER_CRITERION_KEYS,
    ids: [{ key: 'judgeIds', of: 'Stakeholder' }],
  },
  scope: {
    texts: CHARTER_SCOPE_KEYS,
    choices: { kind: CHARTER_SCOPE_KINDS },
    ids: [
      { key: 'requirementIds', of: 'Requirement' },
      { key: 'gapItemIds', of: 'GapItem' },
    ],
  },
  people: RESOURCE_ROW,
  assets: RESOURCE_ROW,
  money: RESOURCE_ROW,
  ...(Object.fromEntries(
    CHARTER_LIST_NAMES.map((name): [string, RowShape] => [
      name,
      { texts: CHARTER_LISTS[name] },
    ]),
  ) as Record<CharterList, RowShape>),
} satisfies Record<string, RowShape>;
export type CharterTable = keyof typeof TABLES;
const TABLE_NAMES = Object.keys(TABLES) as CharterTable[];

/** 人が表から削除した行。at は、表の何番目にあったか。 */
export interface CharterDeletedRow {
  table: CharterTable;
  at: number;
  deletedAt: string;
  row: { id: string } & Record<string, unknown>;
}

/** 保存する形。空の項目は持たない（表の行だけは空の列も '' で持つ）。 */
export interface CharterDetails {
  background?: Texts<(typeof CHARTER_BACKGROUND_KEYS)[number]>;
  purpose?: Texts<(typeof CHARTER_PURPOSE_KEYS)[number]> & {
    goals?: CharterGoal[];
  };
  success?: { criteria?: CharterCriterion[] };
  resources?: Partial<
    Record<
      (typeof CHARTER_RESOURCE_KEYS)[number],
      { rows: CharterResourceRow[] }
    >
  >;
  scope?: { items: CharterScopeItem[] };
  lists?: Partial<Record<CharterList, CharterListRow[]>>;
  deleted?: CharterDeletedRow[];
}

/** 件数・AI文脈の計算に使う、憲章の行（必要な列だけ）。 */
export interface CharterTexts {
  background?: string | null;
  purpose?: string | null;
  successCriteria?: string | null;
  scopeIn?: string | null;
  scopeOut?: string | null;
  details?: unknown;
}

// ---- 共通の小道具 ------------------------------------------------------------

type Rec = Record<string, unknown>;

const asRecord = (value: unknown): Rec =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Rec)
    : {};

const asText = (value: unknown): string =>
  typeof value === 'string'
    ? value
    : typeof value === 'number'
      ? String(value)
      : '';

const isBlank = (value: unknown): boolean => asText(value).trim() === '';

/** 記入済みの項目だけを取り出す。 */
function pickTexts(source: unknown, keys: readonly string[]): Rec {
  const record = asRecord(source);
  return Object.fromEntries(
    keys
      .filter((key) => !isBlank(record[key]))
      .map((key) => [key, asText(record[key])]),
  );
}

/** id の並び。文字でない値と重なりは落とす。 */
const asIds = (value: unknown): string[] =>
  Array.isArray(value)
    ? Array.from(
        new Set(
          value.filter((v): v is string => typeof v === 'string' && !isBlank(v)),
        ),
      )
    : [];

function toRow(source: Rec, id: string, shape: RowShape): Rec {
  const textOf = (key: string) => {
    const allowed = shape.choices?.[key];
    const text = asText(source[key]);
    return allowed && !allowed.includes(text) ? allowed[0] : text;
  };
  const ids = (shape.ids ?? []).flatMap(({ key }) => {
    const values = asIds(source[key]);
    return values.length ? [[key, values]] : [];
  });
  return {
    id,
    ...Object.fromEntries(shape.texts.map((key) => [key, textOf(key)])),
    ...Object.fromEntries(ids),
  };
}

/** id のある行だけを、決めた列にそろえて取り出す。 */
function pickRows(source: unknown, shape: RowShape): Rec[] {
  if (!Array.isArray(source)) return [];
  return source.flatMap((raw) => {
    const row = asRecord(raw);
    return isBlank(row.id) ? [] : [toRow(row, asText(row.id), shape)];
  });
}

/** 何か書いてある行か。区分のように、いつも値がある列は数えない。 */
const hasContent = (row: Rec, shape: RowShape = { texts: [] }): boolean =>
  Object.entries(row).some(
    ([key, value]) =>
      key !== 'id' &&
      !shape.choices?.[key] &&
      (Array.isArray(value) ? value.length > 0 : !isBlank(value)),
  );

/** 残してある、削除した行。知らない表や、番号の無い行は落とす。 */
function pickDeleted(source: unknown): CharterDeletedRow[] {
  if (!Array.isArray(source)) return [];
  return source.flatMap((raw) => {
    const { table, at, deletedAt, row } = asRecord(raw);
    const name = TABLE_NAMES.find((key) => key === table);
    const [kept] = name ? pickRows([row], TABLES[name]) : [];
    if (!name || !kept) return [];
    return [
      {
        table: name,
        at: typeof at === 'number' && at >= 0 ? at : 0,
        deletedAt: asText(deletedAt),
        row: kept as CharterDeletedRow['row'],
      },
    ];
  });
}

/**
 * 人・もの・金の1種類分の変更を、行の並びにする。
 * 前の形（1マスずつの文章）は、種類と同じ名前の id の行への変更として扱い、全部空になったら行ごと消す。
 */
function resourceChanges(now: Rec[], raw: unknown, id: string): unknown[] {
  const source = asRecord(raw);
  const rows = Array.isArray(source.rows) ? source.rows : [];
  const cells = Object.fromEntries(
    CHARTER_STATE_KEYS.filter((key) => source[key] !== undefined).map((key) => [
      key,
      asText(source[key]),
    ]),
  );
  const row = now.find((r) => r.id === id);
  if (Object.keys(cells).length === 0) return rows;
  if (hasContent({ ...row, ...cells })) return [{ id, ...cells }, ...rows];
  return row ? [{ id, deleted: true }, ...rows] : rows;
}

/** 空のかたまりを落として組み立てる。何も残らなければ null。 */
function build(parts: {
  background: Rec;
  purpose: Rec;
  tables: Record<CharterTable, Rec[]>;
  deleted: CharterDeletedRow[];
}): CharterDetails | null {
  const { goals, criteria, scope } = parts.tables;
  const purpose = { ...parts.purpose, ...(goals.length ? { goals } : {}) };
  const resources = Object.fromEntries(
    CHARTER_RESOURCE_KEYS.filter((key) => parts.tables[key].length > 0).map(
      (key) => [key, { rows: parts.tables[key] }],
    ),
  );
  const lists = Object.fromEntries(
    CHARTER_LIST_NAMES.filter((key) => parts.tables[key].length > 0).map(
      (key) => [key, parts.tables[key]],
    ),
  );
  const details = {
    ...(Object.keys(parts.background).length
      ? { background: parts.background }
      : {}),
    ...(Object.keys(purpose).length ? { purpose } : {}),
    ...(criteria.length ? { success: { criteria } } : {}),
    ...(Object.keys(resources).length ? { resources } : {}),
    ...(scope.length ? { scope: { items: scope } } : {}),
    ...(Object.keys(lists).length ? { lists } : {}),
    ...(parts.deleted.length ? { deleted: parts.deleted } : {}),
  };
  return Object.keys(details).length ? (details as CharterDetails) : null;
}

/** 表の、保存の形（か変更の形）での中身。 */
const rowsIn = (details: Rec, table: CharterTable): unknown =>
  table === 'goals'
    ? asRecord(details.purpose).goals
    : table === 'criteria'
      ? asRecord(details.success).criteria
      : table === 'scope'
        ? asRecord(details.scope).items
        : isResource(table)
          ? asRecord(details.resources)[table]
          : asRecord(details.lists)[table];

const isResource = (table: CharterTable): boolean =>
  CHARTER_RESOURCE_KEYS.some((key) => key === table);

/**
 * details を部品ごとに変換する。3つの公開関数はどれもこの1本を通る。
 * 削除した行の並び（deleted）は、mergeRows が書き換えることがあるので、表のあとで読む。
 */
function transform(
  current: unknown,
  other: unknown,
  mergeTexts: (now: Rec, other: Rec, keys: readonly string[]) => Rec,
  mergeRows: (
    now: Rec[],
    other: unknown,
    shape: RowShape,
    table: CharterTable,
  ) => Rec[],
  deleted: () => CharterDeletedRow[] = () =>
    pickDeleted(asRecord(current).deleted),
): CharterDetails | null {
  const now = asRecord(current);
  const next = asRecord(other);
  const texts = (a: unknown, b: unknown, keys: readonly string[]) =>
    mergeTexts(pickTexts(a, keys), asRecord(b), keys);
  const rows = (table: CharterTable) => {
    const shape = TABLES[table];
    if (!isResource(table))
      return mergeRows(
        pickRows(rowsIn(now, table), shape),
        rowsIn(next, table),
        shape,
        table,
      );
    const saved = pickRows(resourceChanges([], rowsIn(now, table), table), shape);
    return mergeRows(
      saved,
      resourceChanges(saved, rowsIn(next, table), table),
      shape,
      table,
    );
  };
  const tables = Object.fromEntries(
    TABLE_NAMES.map((table) => [table, rows(table)]),
  ) as Record<CharterTable, Rec[]>;

  return build({
    background: texts(now.background, next.background, CHARTER_BACKGROUND_KEYS),
    purpose: texts(now.purpose, next.purpose, CHARTER_PURPOSE_KEYS),
    tables,
    deleted: deleted(),
  });
}

// ---- 公開する関数 ------------------------------------------------------------

/** 決めた形だけを残す。列が増える前のデータ（null）や壊れた値は null。 */
export function normalizeCharterDetails(raw: unknown): CharterDetails | null {
  return transform(
    raw,
    undefined,
    (now) => now,
    (now) => now,
  );
}

/** 1つの表の行。前の形で保存されていても、同じ形で返す。 */
export const charterRows = (
  details: unknown,
  table: CharterTable,
): Array<{ id: string } & Record<string, unknown>> => {
  const known = asRecord(normalizeCharterDetails(details));
  const rows = rowsIn(known, table);
  return ((isResource(table) ? asRecord(rows).rows : rows) ?? []) as never;
};

/**
 * 保存: 渡した項目だけを変える。
 *  - 文章: null / 空文字でその項目を空にする。渡さない項目はそのまま。
 *  - 表: id で突き合わせ、渡した列だけを変える。id が無い（または一致しない）行は末尾に足す。
 *        after に id を渡すと、その行のすぐ下に入れる。
 *        消すのは deleted: true を付けた行だけ。消した行は deleted に残り、deleted: false で元に戻る。
 * 2人が別々の項目を同時に直しても、互いの入力を消さないための決まり。
 */
export function mergeCharterDetails(
  current: unknown,
  patch: unknown,
  newId: () => string,
  now: () => Date = () => new Date(),
): CharterDetails | null {
  let deleted = pickDeleted(asRecord(current).deleted);
  const forget = (table: CharterTable, id: string) => {
    deleted = deleted.filter((d) => d.table !== table || d.row.id !== id);
  };
  return transform(
    current,
    patch,
    (saved, change, keys) => {
      const next = { ...saved };
      for (const key of keys) {
        if (change[key] === undefined) continue;
        if (isBlank(change[key])) delete next[key];
        else next[key] = asText(change[key]);
      }
      return next;
    },
    (saved, change, shape, table) => {
      if (!Array.isArray(change)) return saved;
      let next = saved;
      for (const raw of change) {
        const row = asRecord(raw);
        const id = asText(row.id);
        const at = id === '' ? -1 : next.findIndex((r) => r.id === id);
        const kept = deleted.find((d) => d.table === table && d.row.id === id);
        if (row.deleted === true) {
          if (at < 0) continue;
          const gone = next[at] as CharterDeletedRow['row'];
          next = next.filter((r) => r.id !== id);
          forget(table, id);
          if (hasContent(gone, shape))
            deleted = [
              ...deleted,
              { table, at, deletedAt: now().toISOString(), row: gone },
            ];
        } else if (row.deleted === false) {
          if (!kept) continue;
          forget(table, id);
          if (at < 0)
            next = [...next.slice(0, kept.at), kept.row, ...next.slice(kept.at)];
        } else if (at >= 0) {
          const changed = Object.fromEntries(
            [...shape.texts, ...(shape.ids ?? []).map(({ key }) => key)]
              .filter((key) => row[key] !== undefined)
              .map((key) => [key, row[key]]),
          );
          next = next.map((r) =>
            r.id === id ? toRow({ ...r, ...changed }, id, shape) : r,
          );
        } else {
          const added = toRow(row, id || newId(), shape);
          const before = next.findIndex((r) => r.id === asText(row.after));
          next =
            before < 0
              ? [...next, added]
              : [...next.slice(0, before + 1), added, ...next.slice(before + 1)];
        }
      }
      return next;
    },
    () => deleted,
  );
}

/** 取り込み（追加）: 記入済みの項目は変えず、空いている項目と、まだ無い行だけを足す。人が削除した行は戻さない。 */
export function fillEmptyCharterDetails(
  current: unknown,
  incoming: unknown,
): CharterDetails | null {
  const deleted = pickDeleted(asRecord(current).deleted);
  return transform(
    current,
    incoming,
    (now, other, keys) => pickTexts({ ...pickTexts(other, keys), ...now }, keys),
    (now, other, shape, table) => {
      const incoming = pickRows(other, shape).filter(
        (row) => !deleted.some((d) => d.table === table && d.row.id === row.id),
      );
      const isFormerCell = (id: unknown) =>
        CHARTER_RESOURCE_KEYS.some((key) => key === id);
      return [
        // 前の形（1マスずつ）から来た行だけは、空いているマスも埋める
        ...now.map((row) => {
          const same = incoming.find((r) => r.id === row.id);
          return same && isFormerCell(row.id)
            ? { ...same, ...Object.fromEntries(Object.entries(row).filter(([, value]) => !isBlank(value) || Array.isArray(value))) }
            : row;
        }),
        ...incoming.filter((row) => !now.some((r) => r.id === row.id)),
      ];
    },
  );
}

// ---- ほかの一覧とのつながり -----------------------------------------------------

/** 表の行を、表ごとに書き換える。 */
function mapRows(
  details: CharterDetails,
  change: (row: Rec, shape: RowShape) => Rec,
): CharterDetails | null {
  const rows = (table: CharterTable) => {
    const saved = isResource(table)
      ? asRecord(rowsIn(details as Rec, table)).rows
      : rowsIn(details as Rec, table);
    return ((saved as Rec[] | undefined) ?? []).map((row) =>
      change(row, TABLES[table]),
    );
  };
  return normalizeCharterDetails({
    ...details,
    purpose: { ...details.purpose, goals: rows('goals') },
    success: { criteria: rows('criteria') },
    scope: { items: rows('scope') },
    resources: Object.fromEntries(
      CHARTER_RESOURCE_KEYS.map((key) => [key, { rows: rows(key) }]),
    ),
  });
}

const idKeys = (shape: RowShape, of: string): string[] =>
  (shape.ids ?? []).filter((ids) => ids.of === of).map(({ key }) => key);

/** 表の行につながっている、ほかの一覧の項目の id。 */
function collectIds(rawDetails: unknown, of: string): string[] {
  const found: unknown[] = [];
  const details = normalizeCharterDetails(rawDetails);
  if (details)
    mapRows(details, (row, shape) => {
      for (const key of idKeys(shape, of)) found.push(...asIds(row[key]));
      return row;
    });
  return asIds(found);
}

/** 取り込み: つながっている項目の id を、取り込み先の id に読み替える。対応する項目がなければ外す。 */
function replaceIds(
  rawDetails: unknown,
  of: string,
  ids: ReadonlyMap<string, string>,
): CharterDetails | null {
  const details = normalizeCharterDetails(rawDetails);
  return (
    details &&
    mapRows(details, (row, shape) => ({
      ...row,
      ...Object.fromEntries(
        idKeys(shape, of).map((key) => [
          key,
          asIds(row[key]).flatMap((id) => ids.get(id) ?? []),
        ]),
      ),
    }))
  );
}

type Ids = ReadonlyMap<string, string>;
/** 表の中で選ばれている、ステークホルダーの id。 */
export const charterPersonIds = (details: unknown) =>
  collectIds(details, 'Stakeholder');
export const replaceCharterPersonIds = (details: unknown, ids: Ids) =>
  replaceIds(details, 'Stakeholder', ids);
/** スコープと、人・もの・金の行につながっている、GAP 一覧の項目の id。 */
export const charterGapItemIds = (details: unknown) =>
  collectIds(details, 'GapItem');
export const replaceCharterGapItemIds = (details: unknown, ids: Ids) =>
  replaceIds(details, 'GapItem', ids);
/** スコープの行につながっている、要求の id。 */
export const charterRequirementIds = (details: unknown) =>
  collectIds(details, 'Requirement');
export const replaceCharterRequirementIds = (details: unknown, ids: Ids) =>
  replaceIds(details, 'Requirement', ids);

/** 背景・目的・成功基準のうち、文章・小項目・リストのどれかが書かれている数（0〜3）。 */
export function countCharterBlocks(charter: CharterTexts | null): number {
  if (!charter) return 0;
  const details = normalizeCharterDetails(charter.details);
  const { goals = [], ...purposeTexts } = details?.purpose ?? {};
  const listed = (...names: CharterList[]) =>
    names.some((name) => details?.lists?.[name]?.some((row) => hasContent(row)));
  return [
    !isBlank(charter.background) ||
      !!details?.background ||
      listed('backgroundSummary', ...CHARTER_BACKGROUND_KEYS),
    !isBlank(charter.purpose) ||
      Object.keys(purposeTexts).length > 0 ||
      listed('purposeSummary', ...CHARTER_PURPOSE_KEYS) ||
      goals.some((row) => hasContent(row)),
    !isBlank(charter.successCriteria) ||
      listed('successSummary') ||
      (details?.success?.criteria ?? []).some((row) => hasContent(row)),
  ].filter(Boolean).length;
}

/** 人・もの・金 × ASIS / TOBE / GAP のうち、どれかの行に書かれている組み合わせの数（0〜9）。 */
export function countResourceCells(rawDetails: unknown): number {
  const resources = normalizeCharterDetails(rawDetails)?.resources ?? {};
  return Object.values(resources).reduce(
    (sum, { rows }) =>
      sum +
      CHARTER_STATE_KEYS.filter((key) => rows.some((row) => !isBlank(row[key])))
        .length,
    0,
  );
}

// ---- AI に渡す文 --------------------------------------------------------------

const CONTEXT_ITEM_MAX = 400;
const CONTEXT_TOTAL_MAX = 2000;

const RESOURCE_LABELS = { people: '人', assets: 'もの', money: '金' } as const;

const oneLine = (text: string): string => text.replace(/\s+/g, ' ').trim();

/** 1件分の記録。TEXT=文章、LIST=リストの1行（同じ項目の行はまとめてよい）、ROW=表の1行 */
interface CharterEntry {
  label: string;
  text: string;
  kind: 'TEXT' | 'LIST' | 'ROW';
}

/** 書いてある内容を、上から順に1件ずつ取り出す。未記入の項目は出さない。 */
function charterEntries(
  charter: CharterTexts,
  peopleNames: ReadonlyMap<string, string>,
): CharterEntry[] {
  const details = normalizeCharterDetails(charter.details);
  const entries: CharterEntry[] = [];
  const add = (
    label: string,
    value: unknown,
    kind: CharterEntry['kind'] = 'TEXT',
  ) => {
    const text = asText(value).trim();
    if (text) entries.push({ label, text, kind });
  };
  const rowText = (main: string, rest: Array<[string, string]>) => {
    const notes = rest
      .filter(([, value]) => !isBlank(value))
      .map(([name, value]) => (name ? `${name}: ${value}` : value));
    return `${main}${notes.length ? `（${notes.join('、')}）` : ''}`;
  };
  const addRow = (label: string, main: string, rest: Array<[string, string]>) =>
    add(label, rowText(main, rest), 'ROW');
  const addList = (label: string, list: CharterList) => {
    for (const { topic, timing, item, note } of details?.lists?.[list] ?? []) {
      const main = `${isBlank(topic) ? '' : `${topic}: `}${isBlank(timing) ? '' : `${timing} `}${item}`;
      add(label, rowText(main, [['', note ?? '']]), 'LIST');
    }
  };

  add('背景', charter.background);
  addList('背景', 'backgroundSummary');
  add('きっかけ・経緯', details?.background?.trigger);
  addList('きっかけ・経緯', 'trigger');
  add('外部環境の変化', details?.background?.environment);
  addList('外部環境の変化', 'environment');
  add('いま困っていることと影響', details?.background?.problem);
  addList('いま困っていることと影響', 'problem');
  add('なぜ今やるのか', details?.background?.whyNow);
  addList('なぜ今やるのか', 'whyNow');
  add('目的', charter.purpose);
  addList('目的', 'purposeSummary');
  add('会社の方針とのつながり', details?.purpose?.strategy);
  addList('会社の方針とのつながり', 'strategy');
  add('このプロジェクトで実現すること', details?.purpose?.outcome);
  addList('このプロジェクトで実現すること', 'outcome');
  for (const g of details?.purpose?.goals ?? []) {
    addRow('測れる目標', g.goal, [
      ['指標', g.metric],
      ['いま', g.current],
      ['目標', g.target],
      ['期限', g.due],
    ]);
  }
  add('成功基準', charter.successCriteria);
  addList('成功基準', 'successSummary');
  for (const c of details?.success?.criteria ?? []) {
    addRow('成功の判定', c.criterion, [
      ['確かめ方', c.method],
      [
        '判定する人',
        [...(c.judgeIds ?? []).map((id) => peopleNames.get(id) ?? ''), c.judge]
          .filter((name) => !isBlank(name))
          .join('、'),
      ],
      ['時期', c.timing],
    ]);
  }
  add('範囲', charter.scopeIn);
  add('対象外', charter.scopeOut);
  for (const s of details?.scope?.items ?? []) {
    if (isBlank(s.item) && isBlank(s.note)) continue;
    add(
      s.kind === 'OUT' ? '対象外' : '範囲',
      isBlank(s.item) ? s.note : `${s.item}${isBlank(s.note) ? '' : `（${s.note}）`}`,
      'ROW',
    );
  }
  for (const resource of CHARTER_RESOURCE_KEYS) {
    for (const row of details?.resources?.[resource]?.rows ?? []) {
      const topic = isBlank(row.topic) ? '' : `（${row.topic}）`;
      for (const state of CHARTER_STATE_KEYS) {
        add(
          `${RESOURCE_LABELS[resource]}${topic}の${state.toUpperCase()}`,
          row[state],
          'ROW',
        );
      }
    }
  }
  return entries;
}

/**
 * 背景・目的を AI の前提情報に入れるための行。リストは、項目ごとに1つにまとめる。
 * 長い文章で前提情報が埋まらないよう、1項目と全体の長さを抑える。
 * peopleNames: 判定する人の id → 名前（charterPersonIds で集めて渡す）
 */
export function charterContextLines(
  charter: CharterTexts | null,
  peopleNames: ReadonlyMap<string, string> = new Map(),
): string[] {
  if (!charter) return [];
  const merged: CharterEntry[] = [];
  for (const { label, kind, ...entry } of charterEntries(charter, peopleNames)) {
    const text = oneLine(entry.text);
    const last = merged[merged.length - 1];
    if (kind === 'LIST' && last?.kind === kind && last.label === label)
      merged[merged.length - 1] = { ...last, text: `${last.text} / ${text}` };
    else merged.push({ label, kind, text });
  }
  const lines: string[] = [];
  let total = 0;
  for (const { label, text } of merged) {
    const line = `${label}: ${
      text.length > CONTEXT_ITEM_MAX
        ? `${text.slice(0, CONTEXT_ITEM_MAX)}…`
        : text
    }`;
    // 改行の1文字も数える
    if (total + line.length + 1 > CONTEXT_TOTAL_MAX) continue;
    total += line.length + 1;
    lines.push(line);
  }
  return lines;
}

/** 背景・目的に書いてあることを、1件ずつの記録にする（AI の候補づくりの根拠に使う）。文章は、行と文ごとに分ける。 */
export const charterRecords = (
  charter: CharterTexts | null,
  peopleNames: ReadonlyMap<string, string> = new Map(),
): string[] =>
  charter
    ? charterEntries(charter, peopleNames).flatMap(({ label, text, kind }) =>
        (kind === 'TEXT' ? text.split(/\n|(?<=。)/) : [text])
          .map(oneLine)
          .filter(Boolean)
          .map((line) => `${label}: ${line}`),
      )
    : [];

// ---- 機械可読の形（エクスポートの JSON Schema に載せる） ------------------------

const textProps = (keys: readonly string[]) =>
  Object.fromEntries(keys.map((key) => [key, { type: 'string' }]));

const rowsSchema = ({ texts, ids = [], choices = {} }: RowShape) => ({
  type: 'array',
  items: {
    type: 'object',
    properties: {
      id: { type: 'string' },
      ...textProps(texts),
      ...Object.fromEntries(
        Object.entries(choices).map(([key, values]) => [
          key,
          { type: 'string', enum: values },
        ]),
      ),
      ...Object.fromEntries(
        ids.map(({ key, of }) => [
          key,
          {
            type: 'array',
            items: { type: 'string' },
            description: `${of} ids`,
          },
        ]),
      ),
    },
    required: ['id'],
  },
});

export const CHARTER_DETAILS_JSON_SCHEMA: Record<string, unknown> = {
  type: ['object', 'null'],
  description:
    'Structured items of the charter (background / purpose / success criteria / rows of people, assets and money with ASIS-TOBE-GAP). Free-text columns background, purpose and successCriteria are kept separately and are never derived from this. Unknown keys are dropped on import.',
  properties: {
    background: {
      type: 'object',
      properties: textProps(CHARTER_BACKGROUND_KEYS),
    },
    purpose: {
      type: 'object',
      properties: {
        ...textProps(CHARTER_PURPOSE_KEYS),
        goals: rowsSchema(TABLES.goals),
      },
    },
    success: {
      type: 'object',
      properties: { criteria: rowsSchema(TABLES.criteria) },
    },
    scope: {
      type: 'object',
      description: 'Scope rows. kind: IN = in scope, OUT = out of scope',
      properties: { items: rowsSchema(TABLES.scope) },
    },
    lists: {
      type: 'object',
      description:
        'One row per item for the summaries and the small items of background / purpose / success criteria',
      properties: Object.fromEntries(
        CHARTER_LIST_NAMES.map((name) => [name, rowsSchema(TABLES[name])]),
      ),
    },
    deleted: {
      type: 'array',
      description:
        'Rows a person removed from the tables above. Kept so that they can be restored',
      items: {
        type: 'object',
        properties: {
          table: { type: 'string', enum: TABLE_NAMES },
          at: { type: 'number' },
          deletedAt: { type: 'string' },
          row: { type: 'object' },
        },
        required: ['table', 'row'],
      },
    },
    resources: {
      type: 'object',
      properties: Object.fromEntries(
        CHARTER_RESOURCE_KEYS.map((key) => [
          key,
          {
            type: 'object',
            properties: {
              rows: rowsSchema(RESOURCE_ROW),
              // 前の形。1行として取り込む
              ...textProps(CHARTER_STATE_KEYS),
            },
          },
        ]),
      ),
    },
  },
};
