'use client';

import { useRef, useState, type KeyboardEvent } from 'react';
import { Loader2, Plus } from 'lucide-react';
import { PickField } from '@/components/ui/pick-field';
import { stakeholderOptions } from '@/lib/pick-options';
import type { RiskInput } from '@/lib/risks';
import type { Stakeholder } from '@/lib/stakeholders';
import { draftToInput, riskToDraft } from './risk-draft';

const BLANK = { event: '', responsePlan: '', ownerStakeholderId: '', deadline: '' };
const FIELD =
  'w-full rounded-md border border-gray-300 bg-white px-2 py-1.5 text-sm placeholder:text-gray-400 focus:border-primary focus:outline-none focus:ring-1 focus:ring-primary';

/** 一覧のいちばん上の、書いて Enter を押すだけで追加できる行。大きさなどは、あとで行を押して決める。 */
export function RiskAddRow({
  stakeholders,
  onAdd,
}: {
  stakeholders: Stakeholder[];
  onAdd: (input: RiskInput) => Promise<void>;
}) {
  const [draft, setDraft] = useState(BLANK);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const first = useRef<HTMLInputElement>(null);

  const add = async () => {
    if (busy || !draft.event.trim()) return first.current?.focus();
    setBusy(true);
    setError(null);
    try {
      await onAdd(draftToInput({ ...riskToDraft(null), ...draft }));
      setDraft(BLANK);
    } catch (e) {
      setError(e instanceof Error ? e.message : '追加できませんでした。');
    }
    setBusy(false);
    first.current?.focus();
  };
  const field = (key: 'event' | 'responsePlan' | 'deadline', label: string, placeholder: string) => (
    <input
      ref={key === 'event' ? first : undefined}
      value={draft[key]}
      onChange={(e) => setDraft({ ...draft, [key]: e.target.value })}
      onKeyDown={(e: KeyboardEvent) => {
        // 漢字の変換を決める Enter では追加しない
        if (e.key === 'Enter' && !e.nativeEvent.isComposing) void add();
      }}
      readOnly={busy}
      aria-label={label}
      placeholder={placeholder}
      className={FIELD}
    />
  );

  return (
    <tr className="border-b border-gray-200 bg-blue-50/40 align-top">
      <td className="px-3 py-3.5 text-xs text-gray-500">追加</td>
      <td className="px-2 py-2">
        {field('event', '追加するリスク', '起きるかもしれないことを書いて Enter')}
        {error && (
          <p role="alert" className="mt-1 text-xs text-red-700">
            {error}
          </p>
        )}
      </td>
      <td className="px-2 py-2">{field('responsePlan', '追加するリスクの対応策', '対応策（あとでもよい）')}</td>
      <td className="px-2 py-2">
        <PickField
          label="追加するリスクの担当"
          options={stakeholderOptions(stakeholders)}
          value={draft.ownerStakeholderId}
          onChange={(ownerStakeholderId) => setDraft({ ...draft, ownerStakeholderId })}
          emptyLabel="未定"
          disabled={busy}
        />
      </td>
      <td className="px-2 py-2">{field('deadline', '追加するリスクの期限', '例：2027/1/15')}</td>
      <td className="px-2 py-2" colSpan={2}>
        <button
          type="button"
          onClick={() => void add()}
          disabled={busy || !draft.event.trim()}
          className="inline-flex h-9 items-center gap-1 whitespace-nowrap rounded-md bg-primary px-3 text-sm font-medium text-white disabled:opacity-40"
        >
          {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />}
          追加
        </button>
      </td>
    </tr>
  );
}
