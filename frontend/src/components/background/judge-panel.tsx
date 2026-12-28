'use client';

import { useState } from 'react';
import Link from 'next/link';
import { ExternalLink } from 'lucide-react';
import { PANEL_FIELD, PanelText, SidePanel } from '@/components/ui/side-panel';
import type { CharterCriterion } from '@/lib/charter-details';
import { normalizeSide, sideMeta, type Stakeholder } from '@/lib/stakeholders';

type Judges = Pick<CharterCriterion, 'judgeIds' | 'judge'>;
interface Props {
  label: string;
  value: Judges;
  /** セルで打った文字。検索の言葉にする */
  typed?: string;
  people: readonly Stakeholder[];
  stakeholderPage: string;
  onSave: (value: Partial<Judges>) => void;
  onClose: () => void;
}

/** 判定する人を、ステークホルダー管理に登録した人から選ぶ（何人でも）。選ぶたびに保存する。 */
export function JudgePanel(props: Props) {
  return (
    <SidePanel label={props.label} onClose={props.onClose}>
      <JudgePicker key={props.label} {...props} />
    </SidePanel>
  );
}

function JudgePicker({ value, typed = '', people, stakeholderPage, onSave }: Props) {
  const [query, setQuery] = useState(typed);
  // 登録から消えた人は、ここで選び直したときに外れる。
  const ids = value.judgeIds.filter((id) => people.some((person) => person.id === id));
  const word = query.trim().toLowerCase();
  const found = people.filter((person) => [person.name, person.affiliation, person.role].some((text) => (text ?? '').toLowerCase().includes(word)));

  return (
    <div className="space-y-3">
      <input
        autoFocus
        aria-label="名前・所属・役割で検索"
        placeholder="名前・所属・役割で検索"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        className={PANEL_FIELD}
      />
      <div className="divide-y divide-gray-100 overflow-hidden rounded-md border border-gray-200">
        {found.length === 0 && (
          <p className="p-4 text-center text-sm text-gray-500">{people.length === 0 ? '登録者がまだいません。' : '見つかりませんでした。'}</p>
        )}
        {found.map((person) => {
          const side = sideMeta[normalizeSide(person.side)];
          return (
            <label key={person.id} className="flex cursor-pointer items-start gap-2 px-3 py-2 hover:bg-blue-50">
              <input
                type="checkbox"
                checked={ids.includes(person.id)}
                onChange={(e) => onSave({ judgeIds: e.target.checked ? [...ids, person.id] : ids.filter((id) => id !== person.id) })}
                className="mt-0.5 h-4 w-4 shrink-0"
              />
              <span className="min-w-0 flex-1 text-sm text-gray-800">
                {person.name}
                {person.affiliation && <span className="block text-xs text-gray-500">{person.affiliation}</span>}
              </span>
              <span className={`shrink-0 rounded border px-1.5 text-xs ${side.badge}`}>{side.short}</span>
            </label>
          );
        })}
      </div>
      <PanelText label="未登録の相手" value={value.judge} placeholder="例：外部の監査役" onSave={(judge) => onSave({ judge })} />
      <Link href={stakeholderPage} className="inline-flex items-center gap-1 text-xs text-primary hover:underline">
        <ExternalLink className="h-3 w-3" aria-hidden="true" />
        ステークホルダー管理を開く
      </Link>
    </div>
  );
}
