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
 *
 * 昔からある background / purpose / successCriteria（文章）はこの JSON に移さず、
 * 元の列のまま残す。ここではその文章を書き換えない。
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

/** 表の行の形。texts=文字の列、ids=ほかの一覧の id を並べて持つ列（of は、その一覧の名前）。 */
interface RowShape {
  texts: readonly string[];
  ids?: { key: string; of: string };
}
const GOAL_ROW: RowShape = { texts: CHARTER_GOAL_KEYS };
const CRITERION_ROW: RowShape = {
  texts: CHARTER_CRITERION_KEYS,
  ids: { key: 'judgeIds', of: 'Stakeholder' },
};
const RESOURCE_ROW: RowShape = {
  texts: CHARTER_RESOURCE_ROW_KEYS,
  ids: { key: 'gapItemIds', of: 'GapItem' },
};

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
}

/** 件数・AI文脈の計算に使う、憲章の行（必要な列だけ）。 */
export interface CharterTexts {
  background?: string | null;
  purpose?: string | null;
  successCriteria?: string | null;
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
  const ids = shape.ids ? asIds(source[shape.ids.key]) : [];
  return {
    id,
    ...Object.fromEntries(
      shape.texts.map((key) => [key, asText(source[key])]),
    ),
    ...(ids.length ? { [shape.ids!.key]: ids } : {}),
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

const hasContent = (row: Rec): boolean =>
  Object.entries(row).some(
    ([key, value]) =>
      key !== 'id' && (Array.isArray(value) ? value.length > 0 : !isBlank(value)),
  );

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
  goals: Rec[];
  criteria: Rec[];
  resources: Record<string, Rec[]>;
}): CharterDetails | null {
  const purpose = {
    ...parts.purpose,
    ...(parts.goals.length ? { goals: parts.goals } : {}),
  };
  const resources = Object.fromEntries(
    Object.entries(parts.resources)
      .filter(([, rows]) => rows.length > 0)
      .map(([key, rows]) => [key, { rows }]),
  );
  const details = {
    ...(Object.keys(parts.background).length
      ? { background: parts.background }
      : {}),
    ...(Object.keys(purpose).length ? { purpose } : {}),
    ...(parts.criteria.length ? { success: { criteria: parts.criteria } } : {}),
    ...(Object.keys(resources).length ? { resources } : {}),
  };
  return Object.keys(details).length ? (details as CharterDetails) : null;
}

/** details を部品ごとに変換する。3つの公開関数はどれもこの1本を通る。 */
function transform(
  current: unknown,
  other: unknown,
  mergeTexts: (now: Rec, other: Rec, keys: readonly string[]) => Rec,
  mergeRows: (now: Rec[], other: unknown, shape: RowShape) => Rec[],
): CharterDetails | null {
  const now = asRecord(current);
  const next = asRecord(other);
  const texts = (a: unknown, b: unknown, keys: readonly string[]) =>
    mergeTexts(pickTexts(a, keys), asRecord(b), keys);
  const rows = (a: unknown, b: unknown, shape: RowShape) =>
    mergeRows(pickRows(a, shape), b, shape);

  return build({
    background: texts(now.background, next.background, CHARTER_BACKGROUND_KEYS),
    purpose: texts(now.purpose, next.purpose, CHARTER_PURPOSE_KEYS),
    goals: rows(
      asRecord(now.purpose).goals,
      asRecord(next.purpose).goals,
      GOAL_ROW,
    ),
    criteria: rows(
      asRecord(now.success).criteria,
      asRecord(next.success).criteria,
      CRITERION_ROW,
    ),
    resources: Object.fromEntries(
      CHARTER_RESOURCE_KEYS.map((key) => {
        const saved = pickRows(
          resourceChanges([], asRecord(now.resources)[key], key),
          RESOURCE_ROW,
        );
        const change = resourceChanges(
          saved,
          asRecord(next.resources)[key],
          key,
        );
        return [key, mergeRows(saved, change, RESOURCE_ROW)];
      }),
    ),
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

/**
 * 保存: 渡した項目だけを変える。
 *  - 文章: null / 空文字でその項目を空にする。渡さない項目はそのまま。
 *  - 表: id で突き合わせ、渡した列だけを変える。id が無い（または一致しない）行は末尾に足す。
 *        消すのは deleted: true を付けた行だけ。
 * 2人が別々の項目を同時に直しても、互いの入力を消さないための決まり。
 */
export function mergeCharterDetails(
  current: unknown,
  patch: unknown,
  newId: () => string,
): CharterDetails | null {
  return transform(
    current,
    patch,
    (now, change, keys) => {
      const next = { ...now };
      for (const key of keys) {
        if (change[key] === undefined) continue;
        if (isBlank(change[key])) delete next[key];
        else next[key] = asText(change[key]);
      }
      return next;
    },
    (now, change, shape) => {
      if (!Array.isArray(change)) return now;
      let next = now;
      for (const raw of change) {
        const row = asRecord(raw);
        const id = asText(row.id);
        const exists = id !== '' && next.some((r) => r.id === id);
        if (row.deleted === true) {
          next = next.filter((r) => r.id !== id);
        } else if (exists) {
          const changed = Object.fromEntries(
            [...shape.texts, shape.ids?.key ?? '']
              .filter((key) => row[key] !== undefined)
              .map((key) => [key, row[key]]),
          );
          next = next.map((r) =>
            r.id === id ? toRow({ ...r, ...changed }, id, shape) : r,
          );
        } else {
          next = [...next, toRow(row, id || newId(), shape)];
        }
      }
      return next;
    },
  );
}

/** 取り込み（追加）: 記入済みの項目は変えず、空いている項目と、まだ無い行だけを足す。 */
export function fillEmptyCharterDetails(
  current: unknown,
  incoming: unknown,
): CharterDetails | null {
  return transform(
    current,
    incoming,
    (now, other, keys) => pickTexts({ ...pickTexts(other, keys), ...now }, keys),
    (now, other, shape) => {
      const incoming = pickRows(other, shape);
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

/** 表の中で選ばれている、ステークホルダーの id。 */
export function charterPersonIds(rawDetails: unknown): string[] {
  const criteria = normalizeCharterDetails(rawDetails)?.success?.criteria ?? [];
  return asIds(criteria.flatMap((row) => row.judgeIds ?? []));
}

/** 人・もの・金の行につながっている、GAP 一覧の項目の id。 */
export function charterGapItemIds(rawDetails: unknown): string[] {
  const resources = normalizeCharterDetails(rawDetails)?.resources ?? {};
  return asIds(
    Object.values(resources).flatMap(({ rows }) =>
      rows.flatMap((row) => row.gapItemIds ?? []),
    ),
  );
}

/** 取り込み: つながっている GAP 一覧の項目の id を、取り込み先の id に読み替える。対応する項目がなければ外す。 */
export function replaceCharterGapItemIds(
  rawDetails: unknown,
  ids: ReadonlyMap<string, string>,
): CharterDetails | null {
  const details = normalizeCharterDetails(rawDetails);
  if (!details?.resources) return details;
  const resources = Object.fromEntries(
    Object.entries(details.resources).map(([key, { rows }]) => [
      key,
      {
        rows: rows.map((row) => ({
          ...row,
          gapItemIds: (row.gapItemIds ?? []).flatMap((id) => ids.get(id) ?? []),
        })),
      },
    ]),
  );
  return normalizeCharterDetails({ ...details, resources });
}

/** 取り込み: 選ばれている人の id を、取り込み先の id に読み替える。対応する人がいなければ外す。 */
export function replaceCharterPersonIds(
  rawDetails: unknown,
  ids: ReadonlyMap<string, string>,
): CharterDetails | null {
  const details = normalizeCharterDetails(rawDetails);
  if (!details?.success?.criteria) return details;
  const criteria = details.success.criteria.map((row) => ({
    ...row,
    judgeIds: (row.judgeIds ?? []).flatMap((id) => ids.get(id) ?? []),
  }));
  return normalizeCharterDetails({ ...details, success: { criteria } });
}

/** 背景・目的・成功基準のうち、文章か小項目のどちらかが書かれている数（0〜3）。 */
export function countCharterBlocks(charter: CharterTexts | null): number {
  if (!charter) return 0;
  const details = normalizeCharterDetails(charter.details);
  const { goals = [], ...purposeTexts } = details?.purpose ?? {};
  return [
    !isBlank(charter.background) || !!details?.background,
    !isBlank(charter.purpose) ||
      Object.keys(purposeTexts).length > 0 ||
      goals.some(hasContent),
    !isBlank(charter.successCriteria) ||
      (details?.success?.criteria ?? []).some(hasContent),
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

/**
 * 背景・目的を AI の前提情報に入れるための行。未記入の項目は出さない。
 * 長い文章で前提情報が埋まらないよう、1項目と全体の長さを抑える。
 * peopleNames: 判定する人の id → 名前（charterPersonIds で集めて渡す）
 */
export function charterContextLines(
  charter: CharterTexts | null,
  peopleNames: ReadonlyMap<string, string> = new Map(),
): string[] {
  if (!charter) return [];
  const details = normalizeCharterDetails(charter.details);
  const lines: string[] = [];
  let total = 0;

  const add = (label: string, value: unknown) => {
    const text = asText(value).replace(/\s+/g, ' ').trim();
    if (!text) return;
    const line = `${label}: ${
      text.length > CONTEXT_ITEM_MAX
        ? `${text.slice(0, CONTEXT_ITEM_MAX)}…`
        : text
    }`;
    // 改行の1文字も数える
    if (total + line.length + 1 > CONTEXT_TOTAL_MAX) return;
    total += line.length + 1;
    lines.push(line);
  };
  const addRow = (label: string, main: string, rest: Array<[string, string]>) => {
    const notes = rest
      .filter(([, value]) => !isBlank(value))
      .map(([name, value]) => `${name}: ${value}`);
    if (isBlank(main) && notes.length === 0) return;
    add(label, `${main}${notes.length ? `（${notes.join('、')}）` : ''}`);
  };

  add('背景', charter.background);
  add('きっかけ・経緯', details?.background?.trigger);
  add('外部環境の変化', details?.background?.environment);
  add('いま困っていることと影響', details?.background?.problem);
  add('なぜ今やるのか', details?.background?.whyNow);
  add('目的', charter.purpose);
  add('会社の方針とのつながり', details?.purpose?.strategy);
  add('このプロジェクトで実現すること', details?.purpose?.outcome);
  for (const g of details?.purpose?.goals ?? []) {
    addRow('測れる目標', g.goal, [
      ['指標', g.metric],
      ['いま', g.current],
      ['目標', g.target],
      ['期限', g.due],
    ]);
  }
  add('成功基準', charter.successCriteria);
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
  for (const resource of CHARTER_RESOURCE_KEYS) {
    for (const row of details?.resources?.[resource]?.rows ?? []) {
      const topic = isBlank(row.topic) ? '' : `（${row.topic}）`;
      for (const state of CHARTER_STATE_KEYS) {
        add(`${RESOURCE_LABELS[resource]}${topic}の${state.toUpperCase()}`, row[state]);
      }
    }
  }
  return lines;
}

// ---- 機械可読の形（エクスポートの JSON Schema に載せる） ------------------------

const textProps = (keys: readonly string[]) =>
  Object.fromEntries(keys.map((key) => [key, { type: 'string' }]));

const rowsSchema = ({ texts, ids }: RowShape) => ({
  type: 'array',
  items: {
    type: 'object',
    properties: {
      id: { type: 'string' },
      ...textProps(texts),
      ...(ids
        ? {
            [ids.key]: {
              type: 'array',
              items: { type: 'string' },
              description: `${ids.of} ids`,
            },
          }
        : {}),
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
        goals: rowsSchema(GOAL_ROW),
      },
    },
    success: {
      type: 'object',
      properties: { criteria: rowsSchema(CRITERION_ROW) },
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
