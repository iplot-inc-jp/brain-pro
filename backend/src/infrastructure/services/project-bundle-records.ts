import {
  CONFIDENCES,
  SCREEN_STATUSES,
  normalizeNameList,
  normalizeScreenActions,
  normalizeScreenItems,
  normalizeSource,
  normalizeTextList,
  parseJstDay,
  toText,
} from '../../domain';
import { isVercelBlobUrl } from '../../application/file-paths';
import type { BundleRow, ModelSpec } from './project-bundle-import';

/**
 * 資料から写した記録（画面仕様・ナレッジ文書）の、取り込みファイルでの形。
 *
 * どちらも `ref`（取り込み元の番号。DB では externalRef）を持ち、同じ ref の行は merge でも更新する。
 * AI や手で書いたファイルを受け取るため、書き方の揺れはここで整える。ファイルに無い項目には触れない。
 */

type Warn = (key: string, text: string) => void;

/** 行にある項目だけを、決まった形に直す。undefined を返した項目は「無かった」ことにする。 */
function normalizeFields(
  row: BundleRow,
  fields: Record<string, (value: unknown) => unknown>,
): BundleRow {
  const out = { ...row };
  for (const [key, normalize] of Object.entries(fields)) {
    if (!(key in out)) continue;
    const value = normalize(out[key]);
    if (value === undefined) delete out[key];
    else out[key] = value;
  }
  return out;
}

/** 決まった値のどれか。知らない値は取り込まずに知らせる。 */
function oneOf(field: string, values: readonly string[], warn: Warn) {
  return (value: unknown): unknown => {
    if (value === null || value === '') return null;
    if (values.includes(value as string)) return value;
    warn(field, `${field} の値が正しくない {n} 件は、この項目を取り込みませんでした（${values.join(' / ')}）`);
    return undefined;
  };
}

const requiredText = (value: unknown) => toText(value) ?? undefined;

/**
 * 文書の元のファイルのうち、外のサイトへのリンクだけ。
 * 保管庫の場所は書き出さず、ファイルに書いてあっても取り込まない（ほかのプロジェクトのファイルを開けてしまう）。
 */
const outsideLink = (value: unknown) =>
  value === null || (typeof value === 'string' && /^https?:\/\//i.test(value) && !isVercelBlobUrl(value))
    ? value
    : undefined;

const PROVENANCE_SCHEMA = {
  ref: {
    type: 'string',
    description:
      'Id of this record in the source material. When a row with the same "ref" already exists in the project it is UPDATED (also in mode=merge); only the fields present in the file are overwritten.',
  },
  source: {
    type: ['object', 'null'],
    description: 'Where this record came from.',
    properties: {
      title: { type: 'string' },
      date: { type: 'string' },
      place: { type: 'string', description: 'Chapter, page, etc.' },
    },
  },
  confidence: { type: ['string', 'null'], enum: [...CONFIDENCES, null] },
};

const textList = (description: string) => ({
  type: 'array',
  items: { type: 'string' },
  description,
});

/** ナレッジ文書の追加分（knowledge section の knowledgeDocument に足す）。 */
export const KNOWLEDGE_DOCUMENT_RECORD: Partial<ModelSpec> = {
  refField: 'externalRef',
  normalizeRow: (row, warn) =>
    normalizeFields(row, {
      title: requiredText,
      blobUrl: outsideLink,
      version: toText,
      source: normalizeSource,
      confidence: oneOf('confidence', CONFIDENCES, warn),
      isLatest: (v) => (v === null || typeof v === 'boolean' ? v : undefined),
      docDate: (v) => {
        if (v === null || v === '') return null;
        const day = typeof v === 'string' ? parseJstDay(v) : null;
        if (day) return day.toISOString();
        warn('docDate', 'docDate を日付として認識できない {n} 件は、日付を取り込みませんでした（例: 2026-01-31）');
        return undefined;
      },
    }),
  prepareCreate: (data) => {
    data.title ??= data.externalRef ?? '無題の文書';
    data.sourceType ??= 'UPLOAD';
    return null;
  },
  exportRow: (row) => ({
    ...normalizeFields(row, { blobUrl: outsideLink }),
    docDate: row.docDate ? new Date(row.docDate as string | Date).toISOString().slice(0, 10) : null,
  }),
  rowSchema: {
    ...PROVENANCE_SCHEMA,
    title: { type: 'string' },
    summary: { type: ['string', 'null'] },
    contentText: { type: ['string', 'null'], description: 'Full text in Markdown.' },
    docDate: { type: ['string', 'null'], description: 'Date of the material (YYYY-MM-DD).' },
    version: { type: ['string', 'null'] },
    isLatest: { type: ['boolean', 'null'], description: 'true = latest, false = superseded.' },
  },
};

/** 画面仕様。 */
export const SCREEN_RECORD: ModelSpec = {
  model: 'screen',
  includeProjectId: true,
  refField: 'externalRef',
  // [projectId, code] @unique。ref の無い画面は画面 ID で突き合わせる。
  uniqueBy: ['code'],
  sameKeyNote:
    '画面 ID が同じ画面がすでにあるため、{n} 件は取り込みませんでした（例: {key}）。画面 ID を変更するか、既存の画面を削除してください',
  normalizeRow: (row, warn) =>
    normalizeFields(row, {
      code: requiredText,
      name: requiredText,
      path: toText,
      purpose: toText,
      status: (v) => oneOf('status', SCREEN_STATUSES, warn)(v) ?? undefined,
      roleNames: normalizeNameList,
      items: normalizeScreenItems,
      actions: normalizeScreenActions,
      rules: normalizeTextList,
      openQuestions: normalizeTextList,
      requirementCodes: normalizeNameList,
      flowNames: normalizeNameList,
      tableNames: normalizeNameList,
      source: normalizeSource,
      confidence: oneOf('confidence', CONFIDENCES, warn),
      order: (v) => (Number.isInteger(v) ? v : undefined),
    }),
  prepareCreate: (data) => {
    data.code ??= data.externalRef;
    data.name ??= data.code;
    return null;
  },
  rowSchema: {
    ...PROVENANCE_SCHEMA,
    code: {
      type: 'string',
      description: 'Screen id such as "S-01". Unique in the project. Defaults to "ref".',
    },
    name: { type: 'string' },
    path: { type: ['string', 'null'] },
    purpose: { type: ['string', 'null'] },
    status: { type: 'string', enum: [...SCREEN_STATUSES] },
    roleNames: textList('Role names, matched by name.'),
    items: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          name: { type: 'string' },
          type: { type: 'string' },
          required: { type: 'boolean' },
          description: { type: 'string' },
        },
      },
    },
    actions: {
      type: 'array',
      items: {
        type: 'object',
        properties: { name: { type: 'string' }, description: { type: 'string' } },
      },
    },
    rules: textList('Rules of the screen.'),
    openQuestions: textList('Things not decided yet.'),
    requirementCodes: textList('Requirement codes, matched by code.'),
    flowNames: textList('Business flow names, matched by name.'),
    tableNames: textList('Data catalog table names, matched by name.'),
    order: { type: 'integer' },
  },
};

/**
 * バンドルに含めないが、消えると困る関連データ。置換で画面が消えると画像も消えるので件数を知らせる。
 */
export const RECORD_DEPENDENTS: Record<string, Array<{ label: string; model: string; field: string }>> = {
  screen: [{ label: '画面の画像', model: 'screenImage', field: 'screenId' }],
};

