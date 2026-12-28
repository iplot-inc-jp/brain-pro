'use client';

import { useState } from 'react';
import Link from 'next/link';
import { Boxes, JapaneseYen, ListPlus, Rows3, Users } from 'lucide-react';
import { useReadOnly } from '@/components/read-only-context';
import { SheetTable, type SheetChange, type SheetColumn, type SheetRow } from '@/components/ui/sheet-table';
import { api } from '@/lib/api';
import { RESOURCE_FIELDS, RESOURCE_STATES, splitResourceRow, type CharterDetails, type CharterResourceRow, type ResourceKind } from '@/lib/charter-details';
import { linkColumn, linkedIds, type GapLink, type LinkItems } from './link-column';

const ICONS = { people: Users, assets: Boxes, money: JapaneseYen } as const;
const STATE_HEAD = { asis: '現状（ASIS）', tobe: '目指す姿（TOBE）', gap: '差（GAP）' } as const;
const ICON_BUTTON = 'rounded p-1.5 text-gray-500 hover:bg-gray-100 hover:text-gray-900 disabled:opacity-50';
const asRow = (row: SheetRow) => row as unknown as CharterResourceRow;
const split = (row: CharterResourceRow) => splitResourceRow(row, () => crypto.randomUUID());

/** 人・もの・金の表。1行に いま → めざす姿 → 差 を並べ、GAP一覧の項目につなげる。 */
export function ResourceTables({
  projectId,
  value,
  links: { gaps, addGap: showGap },
  onChange,
  onDelete,
  footer,
}: {
  projectId: string;
  value: CharterDetails['resources'];
  links: LinkItems;
  onChange: (kind: ResourceKind, changes: SheetChange[]) => void;
  onDelete: (kind: ResourceKind, ids: string[]) => void;
  footer?: (kind: ResourceKind) => (columns: number) => React.ReactNode;
}) {
  const { canEdit } = useReadOnly();
  const [adding, setAdding] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const gapColumn = linkColumn({ key: 'gapItemIds', label: 'GAP一覧', width: '18%', items: gaps, color: 'bg-amber-100 text-amber-900' });

  const addGap = async (kind: ResourceKind, kindLabel: string, row: CharterResourceRow) => {
    setAdding(row.id);
    setError(null);
    try {
      const texts = { asisDescription: row.asis, tobeDescription: row.tobe, gapDescription: row.gap };
      const gap = await api<GapLink>(`/projects/${projectId}/gap-items`, {
        method: 'POST',
        body: JSON.stringify({ businessArea: row.topic.trim() || kindLabel, ...Object.fromEntries(Object.entries(texts).filter(([, text]) => text.trim())) }),
      });
      showGap(gap);
      onChange(kind, [{ id: row.id, gapItemIds: [...row.gapItemIds, gap.id] }]);
    } catch (err) {
      setError(`GAP一覧に追加できませんでした。${err instanceof Error ? err.message : ''}`);
    } finally {
      setAdding(null);
    }
  };

  return (
    <div className="space-y-4">
      {error && <p role="alert" className="rounded border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">{error}</p>}
      {RESOURCE_FIELDS.map(({ key: kind, label, hint, examples }) => {
        const Icon = ICONS[kind];
        const columns: SheetColumn[] = [
          { key: 'topic', label: '項目', width: '16%', example: examples.topic },
          ...RESOURCE_STATES.map(({ key }) => ({ key, label: STATE_HEAD[key], width: '22%', example: examples[key] })),
          gapColumn,
        ];
        const splits = canEdit ? value[kind].flatMap((row) => split(row) ?? []) : [];
        const splittable = splits.filter((row) => !row.after).length;
        return (
          <div key={kind}>
            <h3 className="mb-1.5 flex items-baseline gap-2 text-sm font-semibold text-[#050f3e]">
              <Icon className="h-4 w-4 self-center text-primary" aria-hidden="true" />
              {label}
              <span className="text-xs font-normal text-gray-500">{hint}</span>
              {splittable > 1 && (
                <button
                  type="button"
                  onClick={() => onChange(kind, splits)}
                  title="箇条書き・改行・文ごとに行を分け、現状・目指す姿・差を上から順に対応付けます"
                  className="ml-auto inline-flex items-center gap-1 rounded border border-gray-300 bg-white px-2 py-0.5 text-xs font-medium text-gray-700 hover:bg-gray-50"
                >
                  <Rows3 className="h-3.5 w-3.5" aria-hidden="true" />
                  {splittable}行をまとめて分割
                </button>
              )}
            </h3>
            <SheetTable
              title={label}
              hideTitle
              // 3つの表で、列の幅をそろえる
              tableId="company-resources"
              minWidth="56rem"
              columns={columns}
              rows={value[kind]}
              onChange={(changes) => onChange(kind, changes)}
              onDelete={(ids) => onDelete(kind, ids)}
              footer={footer?.(kind)}
              rowActions={(raw) => {
                const row = asRow(raw);
                if (!canEdit || !value[kind].some(({ id }) => id === row.id)) return null;
                const parts = split(row);
                const written = [row.topic, row.asis, row.tobe, row.gap].some((text) => text.trim());
                return (
                  <>
                    {parts && (
                      <button type="button" className={ICON_BUTTON} aria-label="行に分割" title="行に分割（箇条書き・改行・文ごとに分け、現状・目指す姿・差を上から順に対応付けます）" onClick={() => onChange(kind, parts)}>
                        <Rows3 className="h-4 w-4" aria-hidden="true" />
                      </button>
                    )}
                    {gaps && !parts && written && linkedIds(raw, 'gapItemIds', gaps).length === 0 && (
                      <button type="button" className={ICON_BUTTON} disabled={adding !== null} aria-label="GAP一覧に追加して紐付け" title="GAP一覧に追加して紐付け" onClick={() => void addGap(kind, label, row)}>
                        <ListPlus className="h-4 w-4" aria-hidden="true" />
                      </button>
                    )}
                  </>
                );
              }}
            />
          </div>
        );
      })}
      <p className="text-xs text-gray-600">
        「GAP一覧」の列は、押して選択します。内容は{' '}
        <Link href={`/dashboard/projects/${projectId}/gap-items`} className="text-blue-700 underline">GAP一覧</Link>
        {' '}で確認できます。
      </p>
    </div>
  );
}
