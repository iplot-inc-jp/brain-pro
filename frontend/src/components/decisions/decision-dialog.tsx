'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { ArrowDown, Gavel, Loader2, Pencil, Repeat2, Save, Trash2 } from 'lucide-react';
import {
  ErrorNote, Field, RecordModal, SharedFields, inputClass, primaryButton, subtleButton, type SharedDraft,
} from '@/components/records/record-modal';
import { useReadOnly } from '@/components/read-only-context';
import { NamesField } from '@/components/ui/name-field';
import { PickField } from '@/components/ui/pick-field';
import {
  DECISION_STATUSES, DECISION_STATUS_META, decisionApi, decisionChain,
  type Decision, type DecisionInput, type DecisionStatus,
} from '@/lib/decisions';
import { localDateString } from '@/lib/local-date';
import type { MeetingOccurrence } from '@/lib/meeting-occurrences';
import { occurrenceOptions } from '@/lib/pick-options';
import { CONFIDENCE_LABELS, parseCodes, shortDate, sourceText } from '@/lib/record-fields';
import { cn } from '@/lib/utils';

export function DecisionBadge({ status }: { status: DecisionStatus }) {
  const meta = DECISION_STATUS_META[status];
  return <span className={cn('inline-flex whitespace-nowrap rounded-full border px-2 py-0.5 text-[11px] font-medium', meta.className)}>{meta.label}</span>;
}

// ---- 詳細 --------------------------------------------------------------------

export function DecisionDetail({
  projectId,
  decision,
  decisions,
  onOpen,
  onEdit,
  onReplace,
  onDelete,
  onClose,
}: {
  projectId: string;
  decision: Decision;
  decisions: Decision[];
  onOpen: (id: string) => void;
  onEdit: () => void;
  /** この決定を新しい決定で置き換える */
  onReplace: () => void;
  onDelete: () => void;
  onClose: () => void;
}) {
  const { canEdit } = useReadOnly();
  const chain = useMemo(() => decisionChain(decisions, decision.id), [decisions, decision.id]);
  const next = decision.supersededBy[0];
  const item = (label: string, value: React.ReactNode) =>
    value ? (
      <div>
        <dt className="text-[11px] font-medium text-gray-500">{label}</dt>
        <dd className="mt-0.5 whitespace-pre-line text-sm text-gray-800">{value}</dd>
      </div>
    ) : null;

  return (
    <RecordModal
      title={decision.title}
      icon={<Gavel className="h-4 w-4 flex-shrink-0 text-blue-600" />}
      onClose={onClose}
      footer={
        <>
          {canEdit && (
            <>
              <button type="button" onClick={onDelete} className="mr-auto inline-flex items-center gap-1 rounded-md px-2 py-1.5 text-sm text-red-600 hover:bg-red-50">
                <Trash2 className="h-4 w-4" />
                削除
              </button>
              {!next && (
                <button type="button" onClick={onReplace} className={subtleButton}>
                  <Repeat2 className="h-4 w-4" />
                  新しい決定で置き換える
                </button>
              )}
              <button type="button" onClick={onEdit} className={primaryButton}>
                <Pencil className="h-4 w-4" />
                直す
              </button>
            </>
          )}
          {!canEdit && <button type="button" onClick={onClose} className={subtleButton}>閉じる</button>}
        </>
      }
    >
      {next && (
        <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
          この決定は置き換えられています。次の決定は「
          <button type="button" onClick={() => onOpen(next.id)} className="font-medium underline">{next.title}</button>
          」です。
        </p>
      )}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-gray-600">
        <DecisionBadge status={decision.status} />
        <span>{shortDate(decision.decidedAt) || '日付なし'}</span>
        {decision.decidedBy && <span>{decision.decidedBy}</span>}
        {decision.externalRef && <span className="text-gray-400">{decision.externalRef}</span>}
      </div>
      <h4 className="text-base font-semibold text-[#050f3e]">{decision.title}</h4>
      <dl className="space-y-3">
        {item('内容', decision.detail)}
        {item('理由', decision.reason)}
        {item('やめた案と理由', decision.rejected)}
        {item('会議', decision.meeting && `${[shortDate(decision.meeting.heldAt), decision.meeting.title].filter(Boolean).join(' ')}`)}
        {item('もとの確認事項', decision.inquiry && (
          <Link href={`/dashboard/projects/${projectId}/inquiries?id=${decision.inquiry.id}`} className="text-blue-700 hover:underline">{decision.inquiry.title}</Link>
        ))}
        {item('関係する要求・画面', [...decision.requirementCodes, ...decision.screenCodes].join('、'))}
        {item('出どころ', sourceText(decision.source))}
        {item('確かさ', decision.confidence && CONFIDENCE_LABELS[decision.confidence])}
      </dl>
      {chain.length > 1 && (
        <section aria-label="決定の移り変わり" className="border-t border-gray-100 pt-3">
          <h5 className="mb-2 text-[11px] font-medium text-gray-500">決定の移り変わり（古い順）</h5>
          <ol className="space-y-1">
            {chain.map((d, i) => (
              <li key={d.id}>
                {i > 0 && <ArrowDown className="mb-1 ml-3 h-3.5 w-3.5 text-gray-300" />}
                <button
                  type="button"
                  onClick={() => onOpen(d.id)}
                  aria-current={d.id === decision.id || undefined}
                  className={cn('flex w-full flex-wrap items-center gap-2 rounded-md border px-3 py-2 text-left text-sm', d.id === decision.id ? 'border-blue-300 bg-blue-50' : 'border-gray-200 hover:bg-gray-50')}
                >
                  <DecisionBadge status={d.status} />
                  <span className="text-xs text-gray-500">{shortDate(d.decidedAt)}</span>
                  <span className="font-medium text-[#050f3e]">{d.title}</span>
                </button>
              </li>
            ))}
          </ol>
        </section>
      )}
    </RecordModal>
  );
}

// ---- 入力 --------------------------------------------------------------------

interface Draft extends SharedDraft {
  title: string;
  detail: string;
  reason: string;
  rejected: string;
  decidedBy: string;
  decidedAt: string;
  meetingOccurrenceId: string;
  status: DecisionStatus;
  supersedesId: string;
}

function toDraft(row: Decision | null, supersedes: Decision | null): Draft {
  return {
    title: row?.title ?? '',
    detail: row?.detail ?? '',
    reason: row?.reason ?? '',
    rejected: row?.rejected ?? '',
    decidedBy: row?.decidedBy ?? '',
    decidedAt: row ? row.decidedAt ?? '' : localDateString(),
    meetingOccurrenceId: row?.meetingOccurrenceId ?? '',
    status: row?.status ?? 'ACTIVE',
    supersedesId: row?.supersedesId ?? supersedes?.id ?? '',
    requirementCodes: (row ?? supersedes)?.requirementCodes.join('、') ?? '',
    screenCodes: (row ?? supersedes)?.screenCodes.join('、') ?? '',
    externalRef: row?.externalRef ?? '',
    sourceTitle: row?.source?.title ?? '',
    sourceDate: row?.source?.date ?? '',
    sourcePlace: row?.source?.place ?? '',
    confidence: row?.confidence ?? '',
  };
}

/** 変えた項目だけを送る（ほかの人が同じ時に直した項目を戻さないため）。 */
function toInput(draft: Draft, initial: Draft | null): DecisionInput {
  const { requirementCodes, screenCodes, sourceTitle, sourceDate, sourcePlace, title, status, confidence, ...texts } = draft;
  const all: DecisionInput = {
    ...Object.fromEntries(Object.entries(texts).map(([k, v]) => [k, v.trim() || null])),
    title: title.trim(),
    status,
    confidence: confidence || null,
    requirementCodes: parseCodes(requirementCodes),
    screenCodes: parseCodes(screenCodes),
    source: { title: sourceTitle, date: sourceDate, place: sourcePlace },
  };
  if (!initial) return all;
  const before = toInput(initial, null);
  return Object.fromEntries(
    Object.entries(all).filter(([k, v]) => JSON.stringify(v) !== JSON.stringify(before[k as keyof DecisionInput])),
  );
}

export function DecisionForm({
  projectId,
  decision,
  supersedes,
  decisions,
  meetings,
  onSaved,
  onClose,
}: {
  projectId: string;
  /** null なら新しく足す */
  decision: Decision | null;
  /** 新しく足すとき、置き換える前の決定 */
  supersedes: Decision | null;
  decisions: Decision[];
  meetings: MeetingOccurrence[];
  onSaved: (row: Decision) => void;
  onClose: () => void;
}) {
  const [initial] = useState(() => toDraft(decision, supersedes));
  const [draft, setDraft] = useState(initial);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const dirty = useMemo(() => JSON.stringify(draft) !== JSON.stringify(initial), [draft, initial]);
  const set = <K extends keyof Draft>(key: K, value: Draft[K]) => setDraft((d) => ({ ...d, [key]: value }));

  const close = () => {
    if (dirty && !confirm('保存していない内容があります。閉じますか？')) return;
    onClose();
  };
  const save = async () => {
    if (!draft.title.trim()) {
      setError('決めたことを入れてください');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      onSaved(decision ? await decisionApi.update(decision.id, toInput(draft, initial)) : await decisionApi.create(projectId, toInput(draft, null)));
    } catch (e) {
      setError(e instanceof Error ? e.message : '保存できませんでした');
      setSaving(false);
    }
  };
  const area = (key: 'detail' | 'reason' | 'rejected', placeholder: string) => (
    <textarea value={draft[key]} onChange={(e) => set(key, e.target.value)} rows={2} placeholder={placeholder} className={`${inputClass} resize-y`} />
  );
  // 自分と、自分より後の決定は「前の決定」に選べない。
  const later = decision ? decisionChain(decisions, decision.id) : [];
  const laterIds = new Set(later.slice(later.findIndex((d) => d.id === decision?.id)).map((d) => d.id));

  return (
    <RecordModal
      title={decision ? '決定の記録を直す' : supersedes ? '新しい決定で置き換える' : '決定の記録を追加'}
      icon={<Gavel className="h-4 w-4 flex-shrink-0 text-blue-600" />}
      onClose={close}
      footer={
        <>
          <button type="button" onClick={close} className={subtleButton}>キャンセル</button>
          <button type="button" onClick={() => void save()} disabled={saving || (!!decision && !dirty)} className={primaryButton}>
            {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
            保存
          </button>
        </>
      }
    >
      <ErrorNote>{error}</ErrorNote>
      {supersedes && !decision && (
        <p className="rounded-lg border border-blue-200 bg-blue-50 px-3 py-2 text-sm text-blue-900">
          保存すると、前の決定「{supersedes.title}」は「置き換え済み」になります。
        </p>
      )}
      <Field label="決めたこと" required>
        <input value={draft.title} onChange={(e) => set('title', e.target.value)} maxLength={500} placeholder="例：注文の締め時間は16時にする" className={inputClass} />
      </Field>
      <Field label="内容">{area('detail', 'くわしい内容')}</Field>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="理由">{area('reason', 'なぜそう決めたか')}</Field>
        <Field label="やめた案と理由">{area('rejected', '例：17時のまま。出荷に間に合わないため')}</Field>
      </div>
      <div className="grid gap-3 sm:grid-cols-3">
        <Field label="決めた日"><input type="date" value={draft.decidedAt} onChange={(e) => set('decidedAt', e.target.value)} className={inputClass} /></Field>
        <Field label="決めた人"><NamesField projectId={projectId} from="person" label="決めた人" value={draft.decidedBy} onChange={(v) => set('decidedBy', v)} /></Field>
        <Field label="状態">
          <select value={draft.status} onChange={(e) => set('status', e.target.value as DecisionStatus)} disabled={!!decision?.supersededBy.length} className={inputClass}>
            {DECISION_STATUSES.map((s) => <option key={s} value={s}>{DECISION_STATUS_META[s].label}</option>)}
          </select>
        </Field>
      </div>
      <Field label="会議">
        <PickField label="会議" options={occurrenceOptions(meetings)} value={draft.meetingOccurrenceId} onChange={(v) => set('meetingOccurrenceId', v)} emptyLabel="（結ばない）" />
      </Field>
      <Field label="前の決定" hint="選ぶと、前の決定は「置き換え済み」になる">
        <PickField
          label="前の決定"
          options={decisions.filter((d) => !laterIds.has(d.id)).map((d) => ({ value: d.id, label: d.title, sub: [shortDate(d.decidedAt), d.decidedBy].filter(Boolean).join('　') || null }))}
          value={draft.supersedesId}
          onChange={(v) => set('supersedesId', v)}
          emptyLabel="（なし）"
        />
      </Field>
      <SharedFields projectId={projectId} draft={draft} set={(key, value) => set(key, value as Draft[typeof key])} />
    </RecordModal>
  );
}
