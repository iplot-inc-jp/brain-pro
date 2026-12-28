'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { Boxes, JapaneseYen, ListPlus, Rows3, Users } from 'lucide-react';
import { usePageHistory } from '@/components/history/page-history';
import { useReadOnly } from '@/components/read-only-context';
import { PickManyDialog } from '@/components/ui/pick-field';
import { SheetTable, type SheetChange, type SheetColumn, type SheetRow } from '@/components/ui/sheet-table';
import { api } from '@/lib/api';
import { RESOURCE_FIELDS, RESOURCE_STATES, splitResourceRow, type CharterDetails, type CharterResourceRow, type ResourceKind } from '@/lib/charter-details';
import type { GapItemLite } from '@/lib/gap-items';

const ICONS = { people: Users, assets: Boxes, money: JapaneseYen } as const;
const STATE_HEAD = { asis: '現状（ASIS）', tobe: '目指す姿（TOBE）', gap: '差（GAP）' } as const;
const ICON_BUTTON = 'rounded p-1.5 text-gray-500 hover:bg-gray-100 hover:text-gray-900 disabled:opacity-50';

type Gap = Pick<GapItemLite, 'id' | 'businessArea' | 'gapDescription'>;
const oneLine = (text: string | null) => (text ?? '').replace(/\s+/g, ' ').trim();
/** コピーした文字と貼り付けた文字を突き合わせるので、1行にする */
const nameOf = (gap: Gap) => [oneLine(gap.businessArea), oneLine(gap.gapDescription)].filter(Boolean).join('：');
const asRow = (row: SheetRow) => row as unknown as CharterResourceRow;
const linksOf = (row: SheetRow) => asRow(row).gapItemIds ?? [];

/** 人・もの・金の表。1行に いま → めざす姿 → 差 を並べ、GAP一覧の項目につなげる。 */
export function ResourceTables({
  projectId,
  value,
  onChange,
  onDelete,
}: {
  projectId: string;
  value: CharterDetails['resources'];
  onChange: (kind: ResourceKind, changes: SheetChange[]) => void;
  onDelete: (kind: ResourceKind, ids: string[]) => void;
}) {
  const { canEdit } = useReadOnly();
  // null = 読み込み前か、読めなかった。このときに選び直すと、つないであるものを消してしまうので選ばせない
  const [gaps, setGaps] = useState<Gap[] | null>(null);
  const [adding, setAdding] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(
    () => api<Gap[]>(`/projects/${projectId}/gap-items`).then(setGaps, () => setError('GAP一覧を取得できませんでした。紐付けるには、画面を再読み込みしてください。')),
    [projectId],
  );
  useEffect(() => void load(), [load]);
  usePageHistory({ refresh: load });

  const linked = (row: SheetRow) => linksOf(row).flatMap((id) => gaps?.find((gap) => gap.id === id) ?? []);
  const linkColumn: SheetColumn = {
    key: 'gapItemIds',
    label: 'GAP一覧',
    width: '18%',
    readOnly: !gaps,
    custom: {
      text: (row) => (gaps ? linked(row).map(nameOf).join('\n') : linksOf(row).length ? `${linksOf(row).length}件` : ''),
      fromText: (text) => {
        const names = text.split('\n').map(oneLine).filter(Boolean);
        const ids = names.flatMap((name) => gaps?.find((gap) => nameOf(gap) === name || oneLine(gap.businessArea) === name)?.id ?? []);
        // 1つも見つからない文字を貼っても、つないであるものは外さない
        return names.length > 0 && ids.length === 0 ? {} : { gapItemIds: Array.from(new Set(ids)) };
      },
      render: (row) => (
        <span className="flex flex-wrap gap-1">
          {gaps
            ? linked(row).map((gap) => (
                <span key={gap.id} title={nameOf(gap)} className="max-w-full truncate rounded bg-amber-100 px-1.5 text-amber-900">
                  {nameOf(gap)}
                </span>
              ))
            : linksOf(row).length > 0 && `${linksOf(row).length}件`}
        </span>
      ),
      editor: ({ row, label, onSave, onClose }) => (
        <PickManyDialog
          label={label}
          options={(gaps ?? []).map((gap) => ({ value: gap.id, label: gap.businessArea, sub: oneLine(gap.gapDescription) }))}
          values={linked(row).map((gap) => gap.id)}
          onChange={(gapItemIds) => onSave({ gapItemIds })}
          onClose={onClose}
        />
      ),
    },
  };

  const addGap = async (kind: ResourceKind, kindLabel: string, row: CharterResourceRow) => {
    setAdding(row.id);
    setError(null);
    try {
      const texts = { asisDescription: row.asis, tobeDescription: row.tobe, gapDescription: row.gap };
      const gap = await api<Gap>(`/projects/${projectId}/gap-items`, {
        method: 'POST',
        body: JSON.stringify({ businessArea: row.topic.trim() || kindLabel, ...Object.fromEntries(Object.entries(texts).filter(([, text]) => text.trim())) }),
      });
      setGaps((now) => [...(now ?? []), gap]);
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
          linkColumn,
        ];
        return (
          <div key={kind}>
            <h3 className="mb-1.5 flex items-baseline gap-2 text-sm font-semibold text-[#050f3e]">
              <Icon className="h-4 w-4 self-center text-primary" aria-hidden="true" />
              {label}
              <span className="text-xs font-normal text-gray-500">{hint}</span>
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
              rowActions={(raw) => {
                const row = asRow(raw);
                if (!canEdit || !value[kind].some(({ id }) => id === row.id)) return null;
                const parts = splitResourceRow(row, () => crypto.randomUUID());
                const written = [row.topic, row.asis, row.tobe, row.gap].some((text) => text.trim());
                return (
                  <>
                    {parts && (
                      <button type="button" className={ICON_BUTTON} aria-label="箇条書きを行に分割" title="箇条書きを行に分割（現状・目指す姿・差を、上から順に対応付けます）" onClick={() => onChange(kind, parts)}>
                        <Rows3 className="h-4 w-4" aria-hidden="true" />
                      </button>
                    )}
                    {gaps && !parts && written && linked(raw).length === 0 && (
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
