'use client';

import { SheetTable, type SheetChange, type SheetColumn } from '@/components/ui/sheet-table';
import { useReadOnly } from '@/components/read-only-context';
import { SCOPE_FIELDS, SCOPE_KINDS, type CharterScopeItem } from '@/lib/charter-details';
import type { ProjectCharter } from '@/lib/pmbok';
import { linkColumn, type LinkItems } from './link-column';

const [KIND, ITEM, NOTE] = SCOPE_FIELDS;

/** スコープの表。1行に1つの項目を、実施するか対象外かで分けて書き、要求と GAP につなげる。 */
export function ScopeTable({
  rows, links, former, onChange, onDelete, onMoveText, footer,
}: {
  rows: CharterScopeItem[];
  links: LinkItems;
  /** 前からある「範囲」「対象外」の文章 */
  former: Pick<ProjectCharter, 'scopeIn' | 'scopeOut'>;
  onChange: (changes: SheetChange[]) => void;
  onDelete: (ids: string[]) => void;
  onMoveText: () => void;
  footer?: (columns: number) => React.ReactNode;
}) {
  const { canEdit } = useReadOnly();
  const texts = [['範囲', former.scopeIn], ['対象外', former.scopeOut]].filter(([, text]) => text?.trim());
  const columns: SheetColumn[] = [
    {
      ...KIND,
      width: '6rem',
      choice: { options: SCOPE_KINDS.map((kind) => ({ ...kind })), aliases: { 範囲: 'IN', 対象: 'IN', 実施する: 'IN', スコープ外: 'OUT', 実施しない: 'OUT' } },
      render: (row) => {
        const kind = SCOPE_KINDS.find(({ value }) => value === row.kind);
        return kind && <span className={`rounded px-1.5 ${kind.value === 'IN' ? 'bg-emerald-50 text-emerald-800' : 'bg-gray-200 text-gray-700'}`}>{kind.label}</span>;
      },
    },
    { ...ITEM, width: '24%' },
    { ...NOTE, width: '30%' },
    linkColumn({ key: 'requirementIds', label: '要求', width: '18%', items: links.requirements, color: 'bg-blue-100 text-blue-900' }),
    linkColumn({ key: 'gapItemIds', label: 'GAP一覧', width: '18%', items: links.gaps, color: 'bg-amber-100 text-amber-900' }),
  ];
  return (
    <div className="space-y-3">
      {texts.length > 0 && (
        <section aria-label="記入済みの文章" className="flex flex-wrap items-start gap-3 rounded-md border border-gray-200 bg-gray-50 px-3 py-2">
          <dl className="min-w-0 flex-1 space-y-1 text-sm text-gray-800">
            {texts.map(([label, text]) => (
              <div key={label} className="flex gap-2">
                <dt className="w-12 shrink-0 text-xs font-semibold leading-5 text-gray-600">{label}</dt>
                <dd className="min-w-0 whitespace-pre-wrap break-words">{text}</dd>
              </div>
            ))}
          </dl>
          {canEdit && (
            <button type="button" onClick={onMoveText} className="shrink-0 rounded border border-gray-300 bg-white px-2.5 py-1 text-xs font-medium text-gray-700 hover:bg-gray-50">
              表に移動
            </button>
          )}
        </section>
      )}
      <SheetTable title="スコープ" hideTitle tableId="charter-scope" minWidth="56rem" columns={columns} rows={rows} onChange={onChange} onDelete={onDelete} footer={footer} />
    </div>
  );
}
