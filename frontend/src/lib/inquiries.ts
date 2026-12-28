// 確認事項・ご意見（Inquiry）。種類・状態の呼び名、絞り込みと件数、API。

import { localDateString } from '@/lib/local-date';
import { requestJson, type Confidence, type MeetingRef, type RecordSource } from '@/lib/record-fields';

export type InquiryKind = 'QUESTION' | 'DOCUMENT_REQUEST' | 'DECISION_REQUEST' | 'FEEDBACK';
export type InquiryStatus =
  | 'DRAFT' | 'WAITING' | 'ANSWERED' | 'IN_PROGRESS' | 'PARTIAL' | 'DONE' | 'DECLINED' | 'NOT_NEEDED';
export type InquiryPriority = 'HIGH' | 'MEDIUM' | 'LOW';

export interface Inquiry {
  id: string;
  projectId: string;
  kind: InquiryKind;
  title: string;
  body: string | null;
  reason: string | null;
  assumption: string | null;
  category: string | null;
  department: string | null;
  person: string | null;
  stakeholderId: string | null;
  priority: InquiryPriority;
  dueDate: string | null;
  status: InquiryStatus;
  answer: string | null;
  answeredAt: string | null;
  response: string | null;
  declineReason: string | null;
  meetingOccurrenceId: string | null;
  requirementCodes: string[];
  screenCodes: string[];
  externalRef: string | null;
  source: RecordSource | null;
  confidence: Confidence | null;
  order: number;
  createdAt: string;
  updatedAt: string;
  stakeholder: { id: string; name: string } | null;
  meeting: MeetingRef | null;
  decisions: { id: string; title: string }[];
}

export type InquiryInput = Partial<
  Omit<Inquiry, 'id' | 'projectId' | 'createdAt' | 'updatedAt' | 'stakeholder' | 'meeting' | 'decisions'>
>;

export const KIND_META: Record<InquiryKind, { label: string; badge: string }> = {
  QUESTION: { label: '質問', badge: 'bg-blue-50 text-blue-700 border-blue-200' },
  DOCUMENT_REQUEST: { label: '資料の依頼', badge: 'bg-cyan-50 text-cyan-800 border-cyan-200' },
  DECISION_REQUEST: { label: '決定依頼', badge: 'bg-violet-50 text-violet-700 border-violet-200' },
  FEEDBACK: { label: 'ご意見・要望', badge: 'bg-amber-50 text-amber-800 border-amber-200' },
};
export const INQUIRY_KINDS = Object.keys(KIND_META) as InquiryKind[];

export const PRIORITY_META: Record<InquiryPriority, { label: string; className: string; rank: number }> = {
  HIGH: { label: '高', className: 'text-red-600 font-semibold', rank: 0 },
  MEDIUM: { label: '中', className: 'text-gray-700', rank: 1 },
  LOW: { label: '低', className: 'text-gray-400', rank: 2 },
};

export const STATUS_META: Record<InquiryStatus, { label: string; className: string }> = {
  DRAFT: { label: '未送付', className: 'bg-gray-100 text-gray-700 border-gray-300' },
  WAITING: { label: '回答待ち', className: 'bg-amber-50 text-amber-800 border-amber-300' },
  ANSWERED: { label: '回答あり', className: 'bg-green-50 text-green-800 border-green-300' },
  IN_PROGRESS: { label: '対応中', className: 'bg-blue-50 text-blue-800 border-blue-300' },
  PARTIAL: { label: '一部対応', className: 'bg-cyan-50 text-cyan-800 border-cyan-300' },
  DONE: { label: '対応済', className: 'bg-green-50 text-green-800 border-green-300' },
  DECLINED: { label: '見送り', className: 'bg-slate-100 text-slate-600 border-slate-300' },
  NOT_NEEDED: { label: '不要', className: 'bg-slate-100 text-slate-500 border-slate-300' },
};
export const INQUIRY_STATUSES = Object.keys(STATUS_META) as InquiryStatus[];

const STATUSES_BY_KIND: Record<InquiryKind, InquiryStatus[]> = {
  QUESTION: ['DRAFT', 'WAITING', 'ANSWERED', 'NOT_NEEDED'],
  DOCUMENT_REQUEST: ['DRAFT', 'WAITING', 'PARTIAL', 'ANSWERED', 'NOT_NEEDED'],
  DECISION_REQUEST: ['DRAFT', 'WAITING', 'ANSWERED', 'NOT_NEEDED'],
  FEEDBACK: ['DRAFT', 'IN_PROGRESS', 'PARTIAL', 'DONE', 'DECLINED', 'NOT_NEEDED'],
};

/** ご意見はもらったものなので、手を付ける前の状態を「未送付」ではなく「未対応」と呼ぶ。 */
export function statusLabel(status: InquiryStatus, kind?: InquiryKind | null): string {
  return kind === 'FEEDBACK' && status === 'DRAFT' ? '未対応' : STATUS_META[status].label;
}

/** その種類で選べる状態。いまの状態が選択肢に無ければ、それも残す。 */
export function statusOptions(kind: InquiryKind, current?: InquiryStatus): InquiryStatus[] {
  const list = STATUSES_BY_KIND[kind];
  return current && !list.includes(current) ? [current, ...list] : list;
}

/** 一覧でそのまま書ける欄。ご意見は対応の内容、見送りなら理由を書く。 */
export function inlineField(row: Pick<Inquiry, 'kind' | 'status'>): 'answer' | 'response' | 'declineReason' {
  if (row.kind !== 'FEEDBACK') return 'answer';
  return row.status === 'DECLINED' ? 'declineReason' : 'response';
}

const OPEN_STATUSES: InquiryStatus[] = ['DRAFT', 'WAITING', 'IN_PROGRESS', 'PARTIAL'];

export function isOpen(row: Pick<Inquiry, 'status'>): boolean {
  return OPEN_STATUSES.includes(row.status);
}

export function isOverdue(row: Pick<Inquiry, 'status' | 'dueDate'>, today = localDateString()): boolean {
  return isOpen(row) && !!row.dueDate && row.dueDate < today;
}

// ---- 絞り込み -----------------------------------------------------------------

export interface InquiryFilter {
  kind: InquiryKind | '';
  status: InquiryStatus | '';
  priority: InquiryPriority | '';
  /** null = すべて。'' = 部署が空のもの */
  department: string | null;
  person: string | null;
  overdue: boolean;
  q: string;
}

export const EMPTY_FILTER: InquiryFilter = {
  kind: '', status: '', priority: '', department: null, person: null, overdue: false, q: '',
};

const fold = (s: string) => s.normalize('NFKC').toLowerCase();

/** 空白で区切った言葉を、すべて含むものを選ぶ。 */
export function matchesFilter(row: Inquiry, f: InquiryFilter, today = localDateString()): boolean {
  if (f.kind && row.kind !== f.kind) return false;
  if (f.status && row.status !== f.status) return false;
  if (f.priority && row.priority !== f.priority) return false;
  if (f.department !== null && (row.department ?? '') !== f.department) return false;
  if (f.person !== null && (row.person ?? '') !== f.person) return false;
  if (f.overdue && !isOverdue(row, today)) return false;
  const words = fold(f.q).split(/\s+/).filter(Boolean);
  if (words.length === 0) return true;
  const text = fold(
    [
      row.title, row.body, row.reason, row.assumption, row.category, row.department, row.person,
      row.stakeholder?.name, row.answer, row.response, row.declineReason, row.externalRef,
      row.meeting?.title, ...row.requirementCodes, ...row.screenCodes,
    ].filter(Boolean).join('\n'),
  );
  return words.every((w) => text.includes(w));
}

export interface CountItem<K> {
  key: K;
  total: number;
  /** まだ終わっていない件数 */
  open: number;
}

/** key ごとの件数。多い順ではなく、終わっていないものが多い順に並べる。 */
export function countBy<K>(rows: Inquiry[], keyOf: (row: Inquiry) => K): CountItem<K>[] {
  const map = new Map<K, CountItem<K>>();
  for (const row of rows) {
    const key = keyOf(row);
    const item = map.get(key) ?? { key, total: 0, open: 0 };
    item.total += 1;
    if (isOpen(row)) item.open += 1;
    map.set(key, item);
  }
  return Array.from(map.values()).sort((a, b) => b.open - a.open || b.total - a.total);
}

// ---- API ---------------------------------------------------------------------

export const inquiryApi = {
  list: (projectId: string) => requestJson<Inquiry[]>('GET', `/projects/${projectId}/inquiries`),
  create: (projectId: string, input: InquiryInput) =>
    requestJson<Inquiry>('POST', `/projects/${projectId}/inquiries`, input),
  update: (id: string, input: InquiryInput) => requestJson<Inquiry>('PATCH', `/inquiries/${id}`, input),
  remove: (id: string) => requestJson<void>('DELETE', `/inquiries/${id}`),
};
