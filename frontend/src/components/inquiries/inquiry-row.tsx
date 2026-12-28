'use client';

import { memo, useState } from 'react';
import Link from 'next/link';
import { CheckCheck, Loader2, Trash2 } from 'lucide-react';
import { useSyncedDraft } from '@/hooks/use-synced-draft';
import { createKeyedQueue } from '@/lib/keyed-queue';
import { cn } from '@/lib/utils';
import {
  KIND_META, PRIORITY_META, STATUS_META, inlineField, isOverdue, statusLabel, statusOptions,
  type Inquiry, type InquiryInput, type InquiryStatus,
} from '@/lib/inquiries';
import { shortDate, sourceText } from '@/lib/record-fields';

const INLINE_LABEL = { answer: '回答を入力', response: '対応の内容を入力', declineReason: '見送りの理由を入力' };

/** 文の量に合わせた行数（1 行およそ 20 文字の幅）。 */
const rowsFor = (text: string) =>
  Math.min(6, text.split('\n').reduce((n, line) => n + Math.max(1, Math.ceil(line.length / 20)), 0));

function InlineText({ saved, label, disabled, onSave }: { saved: string; label: string; disabled: boolean; onSave: (value: string) => void }) {
  const [text, setText] = useSyncedDraft(saved);
  return (
    <textarea
      value={text}
      onChange={(e) => setText(e.target.value)}
      onBlur={() => {
        if (text.trim() !== saved.trim()) onSave(text.trim());
      }}
      disabled={disabled}
      rows={rowsFor(text)}
      placeholder={disabled ? '' : label}
      aria-label={label}
      className="w-full resize-y rounded-md border border-gray-200 bg-white px-2 py-1 text-sm text-gray-800 placeholder:text-gray-300 hover:border-gray-300 focus:border-primary focus:outline-none focus:ring-1 focus:ring-primary disabled:resize-none disabled:border-transparent disabled:bg-transparent"
    />
  );
}

/** 広い画面では表の 1 行、狭い画面では 1 枚のカードになる。 */
export const InquiryRow = memo(function InquiryRow({
  row,
  index,
  projectId,
  today,
  canEdit,
  onOpen,
  onPatch,
  onDecide,
  onDelete,
}: {
  row: Inquiry;
  index: number;
  projectId: string;
  today: string;
  canEdit: boolean;
  onOpen: (row: Inquiry) => void;
  onPatch: (row: Inquiry, input: InquiryInput) => Promise<void>;
  onDecide: (row: Inquiry) => Promise<void>;
  onDelete: (row: Inquiry) => void;
}) {
  const [busy, setBusy] = useState(false);
  // この行への保存は、操作した順に 1 件ずつ送る。
  const [runInOrder] = useState(createKeyedQueue);
  const run = async (task: () => Promise<void>) => {
    setBusy(true);
    try {
      await runInOrder(row.id, task);
    } finally {
      setBusy(false);
    }
  };
  const field = inlineField(row);
  const overdue = isOverdue(row, today);
  const answered = !!(row.answer?.trim() || row.response?.trim());
  const codes = [...row.requirementCodes, ...row.screenCodes];
  const source = sourceText(row.source);

  return (
    <tr className="block border-b border-gray-200 p-3 align-top hover:bg-blue-50/30 md:table-row md:p-0" data-testid="inquiry-row">
      <td className="hidden break-words px-2 py-2.5 text-xs text-gray-400 md:table-cell">
        {busy ? <Loader2 className="h-3 w-3 animate-spin text-primary" /> : row.externalRef || index}
      </td>
      <td className="block pb-1 md:table-cell md:px-2 md:py-2.5">
        <span className="flex flex-wrap items-center gap-2">
          <span className={cn('inline-flex whitespace-nowrap rounded-full border px-2 py-0.5 text-[11px] font-medium', KIND_META[row.kind].badge)}>
            {KIND_META[row.kind].label}
          </span>
          <span className="text-xs text-gray-400 md:hidden">{row.externalRef}</span>
        </span>
      </td>
      <td className="block md:table-cell md:px-2 md:py-2.5">
        <button type="button" onClick={() => onOpen(row)} className="text-left text-sm font-medium text-[#050f3e] hover:text-blue-700 hover:underline">
          {row.title}
        </button>
        {row.body && row.body !== row.title && <p className="mt-0.5 line-clamp-2 text-xs text-gray-500">{row.body}</p>}
        {(row.category || codes.length > 0 || row.confidence === 'HYPOTHESIS' || source) && (
          <p className="mt-1 flex flex-wrap items-center gap-1 text-[11px] text-gray-500">
            {row.category && <span className="rounded bg-gray-100 px-1.5 py-0.5">{row.category}</span>}
            {codes.map((c) => <span key={c} className="rounded bg-blue-50 px-1.5 py-0.5 text-blue-700">{c}</span>)}
            {source && <span className="min-w-0 max-w-full truncate" title={source}>出典: {source}</span>}
          </p>
        )}
      </td>
      <td className="mt-1 inline-block pr-3 text-sm text-gray-700 md:mt-0 md:table-cell md:px-2 md:py-2.5">
        {row.department && <span className="mr-1 text-xs text-gray-500 md:block">{row.department}</span>}
        {row.person || row.stakeholder?.name}
      </td>
      <td className={cn('inline-block pr-3 text-sm md:table-cell md:px-2 md:py-2.5 md:text-center', PRIORITY_META[row.priority].className)}>
        <span className="text-xs font-normal text-gray-400 md:hidden">優先度 </span>
        {PRIORITY_META[row.priority].label}
      </td>
      <td className={cn('inline-block text-sm md:table-cell md:whitespace-nowrap md:px-2 md:py-2.5', overdue ? 'font-semibold text-red-600' : 'text-gray-700')}>
        {row.dueDate && <span className="text-xs font-normal text-gray-400 md:hidden">期限 </span>}
        {shortDate(row.dueDate)}
        {overdue && <span className="ml-1 text-[11px] md:ml-0 md:block">期限切れ</span>}
      </td>
      <td className="mt-2 block md:mt-0 md:table-cell md:px-2 md:py-2">
        <select
          value={row.status}
          disabled={!canEdit}
          onChange={(e) => void run(() => onPatch(row, { status: e.target.value as InquiryStatus }))}
          aria-label={`「${row.title}」の状態`}
          className={cn('w-full rounded-md border px-1.5 py-1 text-xs font-medium focus:outline-none focus:ring-1 focus:ring-primary', STATUS_META[row.status].className)}
        >
          {statusOptions(row.kind, row.status).map((s) => <option key={s} value={s}>{statusLabel(s, row.kind)}</option>)}
        </select>
      </td>
      <td className="mt-2 block md:mt-0 md:table-cell md:px-2 md:py-2">
        <InlineText
          key={field}
          saved={row[field] ?? ''}
          label={INLINE_LABEL[field]}
          disabled={!canEdit}
          onSave={(value) => void run(() => onPatch(row, { [field]: value || null }))}
        />
        {row.decisions.length > 0 ? (
          <Link href={`/dashboard/projects/${projectId}/decisions?id=${row.decisions[0].id}`} className="mt-0.5 inline-flex items-center gap-1 text-xs text-green-700 hover:underline">
            <CheckCheck className="h-3.5 w-3.5" />
            決定の記録を表示
          </Link>
        ) : (
          canEdit && answered && (
            <button type="button" disabled={busy} onClick={() => void run(() => onDecide(row))} className="mt-0.5 inline-flex items-center gap-1 text-xs text-blue-700 hover:underline disabled:opacity-50">
              <CheckCheck className="h-3.5 w-3.5" />
              決定の記録に登録
            </button>
          )
        )}
      </td>
      <td className="hidden px-1 py-2 text-center md:table-cell">
        {canEdit && (
          <button type="button" onClick={() => onDelete(row)} className="rounded-md p-1.5 text-gray-400 hover:bg-red-50 hover:text-red-600" title="削除" aria-label={`「${row.title}」を削除`}>
            <Trash2 className="h-4 w-4" />
          </button>
        )}
      </td>
    </tr>
  );
});
