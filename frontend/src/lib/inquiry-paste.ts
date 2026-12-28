// Excel・CSV から貼り付けた表を、確認事項・ご意見の取り込みの行に直す。

import {
  INQUIRY_KINDS, INQUIRY_STATUSES, KIND_META, PRIORITY_META, STATUS_META,
  type InquiryKind, type InquiryPriority, type InquiryStatus,
} from '@/lib/inquiries';
import { CONFIDENCE_LABELS, parseCodes, type Confidence, type RecordSource } from '@/lib/record-fields';
import { splitDelimited } from './sheet';

export type PasteField =
  | 'ref' | 'kind' | 'title' | 'body' | 'reason' | 'assumption' | 'category' | 'department' | 'person' | 'priority'
  | 'dueDate' | 'status' | 'answer' | 'answeredAt' | 'response' | 'declineReason' | 'meetingTitle'
  | 'requirementCodes' | 'screenCodes' | 'confidence' | 'sourceTitle' | 'sourceDate' | 'sourcePlace';

/** 項目の呼び名（Excel の見出しにも使う）と、見出しとして読み取るほかの書き方。 */
export const PASTE_FIELDS: Record<PasteField, { label: string; aliases: string }> = {
  ref: { label: '番号', aliases: 'no no. № # id ref 項番 管理番号 質問番号' },
  kind: { label: '種類', aliases: '種別 区分' },
  title: { label: '題名', aliases: '件名 タイトル title 質問 質問内容 質問事項 確認事項 確認内容 意見 意見・要望 意見内容 意見の内容 要望 要望内容 依頼事項 依頼内容' },
  body: { label: '本文', aliases: '詳細 説明 補足 質問の詳細' },
  reason: { label: '確認理由', aliases: '聞く理由 理由 質問の理由 確認の理由 背景 目的' },
  assumption: { label: '想定', aliases: 'こちらの想定 想定回答 仮説 前提' },
  category: { label: '分類', aliases: 'カテゴリ カテゴリー category 大分類' },
  department: { label: '部署', aliases: '担当部署 相手の部署 部門 所属 回答部署' },
  person: { label: '相手', aliases: '相手の名前 担当 担当者 氏名 名前 回答者 宛先 発言者 いただいた方' },
  priority: { label: '優先度', aliases: '重要度 優先順位 priority' },
  dueDate: { label: '期限', aliases: '回答期限 回答希望日 希望日 締切 締め切り 期日' },
  status: { label: '状態', aliases: '状況 ステータス 対応状況 対応の状況 回答状況 status' },
  answer: { label: '回答', aliases: '回答内容 答え' },
  answeredAt: { label: '回答日', aliases: '回答日付' },
  response: { label: '対応の内容', aliases: '対応 対応内容 対応方針 対応策' },
  declineReason: { label: '見送りの理由', aliases: '見送り理由 対応しない理由' },
  meetingTitle: { label: '会議', aliases: '会議名' },
  requirementCodes: { label: '要求番号', aliases: '要求の番号 要件番号 要件の番号 関連要求' },
  screenCodes: { label: '画面番号', aliases: '画面 画面の番号 画面id 関連画面' },
  confidence: { label: '確度', aliases: '確かさ' },
  sourceTitle: { label: '出典', aliases: '出どころ 資料名' },
  sourceDate: { label: '出典の日付', aliases: '出どころの日付' },
  sourcePlace: { label: '出典の箇所', aliases: '出どころの箇所' },
};

const headerKey = (s: string) => s.normalize('NFKC').toLowerCase().replace(/[\s*※]|ご/g, '').replace(/^お/, '');

const FIELD_BY_HEADER = new Map(
  (Object.entries(PASTE_FIELDS) as [PasteField, { label: string; aliases: string }][]).flatMap(([field, f]) =>
    [f.label, ...f.aliases.split(' ')].filter(Boolean).map((name) => [headerKey(name), field] as const),
  ),
);

// ---- 表に分ける ----------------------------------------------------------------

/** 前後の空白と、空の行を落として読む。 */
const parseDelimited = (text: string, delimiter: string): string[][] =>
  splitDelimited(text, delimiter).map((r) => r.map((c) => c.trim())).filter((r) => r.some(Boolean));

/** 貼り付けた文字を表にする。タブ → カンマ（列の数がそろうときだけ）→ 1 行 1 件 の順に試す。 */
export function parseTable(raw: string, isCsv = false): string[][] {
  const text = raw.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  if (text.includes('\t')) return parseDelimited(text, '\t');
  const csv = parseDelimited(text, ',');
  if (isCsv || (csv.length > 0 && csv[0].length > 1 && csv.every((r) => r.length === csv[0].length))) return csv;
  return text.split('\n').map((l) => [l.trim()]).filter(([l]) => l !== '');
}

export type ColumnMap = (PasteField | '')[];

/** 見出しの行を探して、各列の項目を決める。見出しが無ければ headerRow は -1。 */
export function guessColumns(rows: string[][]): { headerRow: number; columns: ColumnMap } {
  const width = Math.max(0, ...rows.map((r) => r.length));
  let best = { headerRow: -1, columns: [] as ColumnMap, found: 0 };
  rows.slice(0, 10).forEach((row, headerRow) => {
    const used = new Set<PasteField>();
    const take = (field: PasteField | undefined): PasteField | '' => {
      if (!field || used.has(field)) return '';
      used.add(field);
      return field;
    };
    const columns: ColumnMap = Array.from({ length: width }, (_, i) => take(FIELD_BY_HEADER.get(headerKey(row[i] ?? ''))));
    // 「内容」は、題名の列がほかにあれば本文、無ければ題名。
    row.forEach((cell, i) => {
      if (headerKey(cell) === '内容') columns[i] = take(used.has('title') ? 'body' : 'title');
    });
    const enough = used.has('title') || used.size >= 2;
    if (enough && used.size > best.found) best = { headerRow, columns, found: used.size };
  });
  if (best.headerRow >= 0) return { headerRow: best.headerRow, columns: best.columns };

  const length = (i: number) => rows.reduce((n, r) => n + (r[i]?.length ?? 0), 0);
  let title = 0;
  for (let i = 1; i < width; i++) if (length(i) > length(title)) title = i;
  return { headerRow: -1, columns: Array.from({ length: width }, (_, i) => (i === title ? 'title' : '')) };
}

// ---- 値を読む ------------------------------------------------------------------

/** いろいろな書き方の日付を YYYY-MM-DD にする。年が無ければ、today にいちばん近い年とみなす。 */
export function parseDay(raw: string, today: string): string | null {
  const text = raw.normalize('NFKC').trim();
  const build = (y: number, m: number, d: number): string | null => {
    const at = new Date(Date.UTC(y, m - 1, d));
    return at.getUTCMonth() === m - 1 && at.getUTCDate() === d ? at.toISOString().slice(0, 10) : null;
  };
  const full = /^(令和|R\.?)?\s*(\d{1,4}|元)\s*[-/.年]\s*(\d{1,2})\s*[-/.月]\s*(\d{1,2})(?!\d)/i.exec(text);
  if (full) {
    const n = full[2] === '元' ? 1 : Number(full[2]);
    const year = full[1] ? 2018 + n : n;
    return year >= 1900 ? build(year, Number(full[3]), Number(full[4])) : null;
  }
  const short = /^(\d{1,2})\s*[-/.月]\s*(\d{1,2})(?!\d)/.exec(text);
  if (!short) return null;
  const now = Date.parse(today);
  const year = Number(today.slice(0, 4));
  return (
    [year - 1, year, year + 1]
      .map((y) => build(y, Number(short[1]), Number(short[2])))
      .filter((d): d is string => d !== null)
      .sort((a, b) => Math.abs(Date.parse(a) - now) - Math.abs(Date.parse(b) - now))[0] ?? null
  );
}

const valueKey = (s: string) => s.normalize('NFKC').toUpperCase().replace(/[\s・]|ご/g, '');

function lookup<T extends string>(labels: [string, T][]): Map<string, T> {
  return new Map(labels.map(([label, value]) => [valueKey(label), value]));
}

const KINDS = lookup<InquiryKind>([
  ...INQUIRY_KINDS.flatMap((k): [string, InquiryKind][] => [[k, k], [KIND_META[k].label, k]]),
  ['確認', 'QUESTION'], ['確認事項', 'QUESTION'], ['資料', 'DOCUMENT_REQUEST'], ['資料依頼', 'DOCUMENT_REQUEST'],
  ['決めてほしいこと', 'DECISION_REQUEST'], ['決定依頼', 'DECISION_REQUEST'], ['判断依頼', 'DECISION_REQUEST'], ['意見', 'FEEDBACK'], ['要望', 'FEEDBACK'],
]);
const STATUSES = lookup<InquiryStatus>([
  ...INQUIRY_STATUSES.flatMap((s): [string, InquiryStatus][] => [[s, s], [STATUS_META[s].label, s]]),
  ['未対応', 'DRAFT'], ['未着手', 'DRAFT'], ['未回答', 'WAITING'], ['確認中', 'WAITING'], ['送付済', 'WAITING'],
  ['回答済', 'ANSWERED'], ['回答済み', 'ANSWERED'], ['対応済み', 'DONE'], ['完了', 'DONE'], ['対応しない', 'DECLINED'],
]);
const PRIORITIES = lookup<InquiryPriority>(
  (Object.keys(PRIORITY_META) as InquiryPriority[]).flatMap((p): [string, InquiryPriority][] => [[p, p], [PRIORITY_META[p].label, p]]),
);
const CONFIDENCES = lookup<Confidence>(
  (Object.keys(CONFIDENCE_LABELS) as Confidence[]).flatMap((c): [string, Confidence][] => [[c, c], [CONFIDENCE_LABELS[c], c]]),
);

// ---- 行に直す ------------------------------------------------------------------

export type InquiryBundleRow = { title: string; kind: InquiryKind; id?: string; ref?: string } & Record<string, unknown>;

export interface PasteOptions {
  /** 種類の列が無い・空のときの種類 */
  kind: InquiryKind;
  existing: { title: string; body?: string | null; externalRef: string | null }[];
  today: string;
}

export interface PasteResult {
  rows: InquiryBundleRow[];
  /** 同じ番号があるため、更新になる件数 */
  updates: number;
  /** 同じ内容がすでにあるため、飛ばした件数 */
  duplicates: number;
  notes: string[];
}

export function toInquiryRows(table: string[][], columns: ColumnMap, options: PasteOptions): PasteResult {
  const contentKey = (r: { title: string; body?: unknown }) => `${r.title.trim()}\n${String(r.body ?? '').trim()}`;
  const seen = new Set(options.existing.map(contentKey));
  const refs = new Set(options.existing.map((r) => r.externalRef).filter(Boolean));
  const result: PasteResult = { rows: [], updates: 0, duplicates: 0, notes: [] };
  const unread = new Map<PasteField, Set<string>>();
  let untitled = 0;

  table.forEach((cells, index) => {
    const row: Record<string, unknown> = {};
    const source: RecordSource = {};
    const read = <T>(field: PasteField, raw: string, value: T | null | undefined) => {
      if (value) row[field] = value;
      else unread.set(field, (unread.get(field) ?? new Set()).add(raw));
    };
    columns.forEach((field, i) => {
      const raw = (cells[i] ?? '').trim();
      if (!field || !raw) return;
      switch (field) {
        case 'kind': return read(field, raw, KINDS.get(valueKey(raw)));
        case 'status': return read(field, raw, STATUSES.get(valueKey(raw)));
        case 'priority': return read(field, raw, PRIORITIES.get(valueKey(raw)));
        case 'confidence': return read(field, raw, CONFIDENCES.get(valueKey(raw)));
        case 'dueDate':
        case 'answeredAt': return read(field, raw, parseDay(raw, options.today));
        case 'requirementCodes':
        case 'screenCodes': row[field] = parseCodes(raw); return;
        case 'sourceTitle': source.title = raw; return;
        case 'sourceDate': source.date = raw; return;
        case 'sourcePlace': source.place = raw; return;
        default: row[field] = raw;
      }
    });
    const title = row.title as string | undefined;
    if (!title) {
      untitled += 1;
      return;
    }
    if (Object.keys(source).length > 0) row.source = source;
    const kind = (row.kind as InquiryKind | undefined) ?? options.kind;
    if (row.answer && !row.status && kind !== 'FEEDBACK') row.status = 'ANSWERED';

    if (row.ref) {
      if (refs.has(row.ref as string)) result.updates += 1;
    } else {
      const key = contentKey({ title, body: row.body });
      if (seen.has(key)) {
        result.duplicates += 1;
        return;
      }
      seen.add(key);
      row.id = `row-${index + 1}`;
    }
    result.rows.push({ ...row, title, kind });
  });

  if (untitled > 0) result.notes.push(`題名が空のため、${untitled} 行をスキップします`);
  unread.forEach((values, field) => {
    result.notes.push(`「${PASTE_FIELDS[field].label}」として読み取れない値は取り込みません: ${Array.from(values).slice(0, 5).join('、')}`);
  });
  return result;
}
