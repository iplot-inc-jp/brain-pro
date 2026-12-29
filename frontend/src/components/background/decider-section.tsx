'use client';

import Link from 'next/link';
import { ExternalLink } from 'lucide-react';
import { PickField } from '@/components/ui/pick-field';
import { stakeholderOptions } from '@/lib/pick-options';
import type { Stakeholder } from '@/lib/stakeholders';

type DeciderKey = 'sponsorStakeholderId' | 'approverStakeholderId';

/** id: ページ内の場所（sections.ts） */
const DECIDERS: { key: DeciderKey; id: string; label: string; hint: string }[] = [
  { key: 'sponsorStakeholderId', id: 'sponsor', label: 'スポンサー', hint: '予算と支援を提供する人' },
  { key: 'approverStakeholderId', id: 'approver', label: '承認者', hint: '実施を承認する人' },
];

/** スポンサーと承認者を、ステークホルダー管理に登録した人から選ぶ。人の登録・編集はそちらの画面でする。 */
export function DeciderSection({
  stakeholders,
  value,
  loadError,
  stakeholderPage,
  onSelect,
}: {
  stakeholders: readonly Stakeholder[];
  value: Partial<Record<DeciderKey, string | null>>;
  loadError: string | null;
  stakeholderPage: string;
  onSelect: (key: DeciderKey, id: string | null) => void;
}) {
  const people = stakeholderOptions(stakeholders);
  return (
    <div className="space-y-3">
      {loadError ? (
        <p className="text-sm text-red-600">{loadError}</p>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2">
          {DECIDERS.map(({ key, id, label, hint }) => (
            <label key={key} id={id} className="block lg:scroll-mt-6 min-w-0 text-xs font-semibold text-gray-700">
              {label}
              <span className="ml-1.5 font-normal text-gray-500" aria-hidden="true">
                {hint}
              </span>
              <PickField
                label={label}
                options={people}
                value={value[key] ?? ''}
                onChange={(id) => onSelect(key, id || null)}
                emptyLabel="未定"
                className="mt-1 min-h-9 font-normal"
              />
            </label>
          ))}
        </div>
      )}
      <Link href={stakeholderPage} className="inline-flex items-center gap-1 text-sm text-primary hover:underline">
        <ExternalLink className="h-3.5 w-3.5" />
        {`ステークホルダー管理を開く${loadError ? '' : `（${stakeholders.length}人）`}`}
      </Link>
    </div>
  );
}
