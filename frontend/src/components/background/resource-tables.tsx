'use client';

import { useState } from 'react';
import Link from 'next/link';
import { Boxes, JapaneseYen, ListPlus, ListTodo, Rows3, Users } from 'lucide-react';
import { GapTaskDialog } from '@/components/gaps/gap-task-dialog';
import { useReadOnly } from '@/components/read-only-context';
import { SheetTable, type SheetChange, type SheetColumn, type SheetRow } from '@/components/ui/sheet-table';
import { RESOURCE_FIELDS, RESOURCE_STATES, splitResourceRow, type CharterDetails, type CharterResourceRow, type ResourceKind } from '@/lib/charter-details';
import { addGapItem, type CreatedGap, type GapSource } from '@/lib/gap-tasks';
import { linkColumn, linkedIds, type LinkItems } from './link-column';
import { SMALL_BUTTON, SubHead } from './sub-head';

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
  const [adding, setAdding] = useState(false);
  /** タスクを作る GAP。rowId は、GAP一覧に足したときにつなぐ行 */
  const [planning, setPlanning] = useState<{ kind: ResourceKind; sources: (GapSource & { rowId: string })[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const gapColumn = linkColumn({ key: 'gapItemIds', label: 'GAP一覧', width: '18%', items: gaps, color: 'bg-amber-100 text-amber-900' });

  const isLinked = (row: CharterResourceRow) => linkedIds({ ...row }, 'gapItemIds', gaps).length > 0;
  const written = (row: CharterResourceRow) => [row.topic, row.asis, row.tobe, row.gap].some((text) => text.trim());
  /** 行を、GAP一覧の1件にする中身 */
  const sourceOf = (row: CharterResourceRow, kindLabel: string) => ({
    rowId: row.id, businessArea: row.topic.trim() || kindLabel, asisDescription: row.asis, tobeDescription: row.tobe, gapDescription: row.gap,
  });
  const link = (row: CharterResourceRow, gap: CreatedGap): SheetChange => {
    showGap(gap);
    return { id: row.id, gapItemIds: [...row.gapItemIds, gap.id] };
  };

  const addGaps = async (kind: ResourceKind, kindLabel: string, rows: CharterResourceRow[]) => {
    setAdding(true);
    setError(null);
    const linked: SheetChange[] = [];
    try {
      for (const row of rows) linked.push(link(row, await addGapItem(projectId, sourceOf(row, kindLabel))));
    } catch (err) {
      setError(`${rows.length - linked.length}件をGAP一覧に追加できませんでした。${err instanceof Error ? err.message : ''}`);
    }
    // 途中で失敗しても、足せたものはつなぐ
    if (linked.length > 0) onChange(kind, linked);
    setAdding(false);
  };
  const plan = (kind: ResourceKind, kindLabel: string, rows: CharterResourceRow[]) =>
    setPlanning({
      kind,
      sources: rows.flatMap((row) => {
        const source = sourceOf(row, kindLabel);
        const items = (gaps ?? []).filter(({ id }) => row.gapItemIds.includes(id));
        if (items.length === 0) return [source];
        // つないである GAP が1つなら、行に書いた差のほうが新しい
        return items.map(({ id, label, sub }) => ({ ...source, gapItemId: id, businessArea: label, gapDescription: (items.length === 1 && row.gap) || (sub ?? '') }));
      }),
    });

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
        const withGap = canEdit && gaps ? value[kind].filter((row) => row.gap.trim() || isLinked(row)) : [];
        const unlinked = withGap.filter((row) => !isLinked(row));
        return (
          <div key={kind} id={kind} className="space-y-1.5 lg:scroll-mt-6">
            <SubHead title={label} hint={hint} icon={<Icon className="h-4 w-4 text-primary" aria-hidden="true" />}>
              {splittable > 1 && (
                <button
                  type="button"
                  onClick={() => onChange(kind, splits)}
                  title="箇条書き・改行・文ごとに行を分け、現状・目指す姿・差を上から順に対応付けます"
                  className={SMALL_BUTTON}
                >
                  <Rows3 className="h-3.5 w-3.5" aria-hidden="true" />
                  {splittable}行をまとめて分割
                </button>
              )}
              {unlinked.length > 0 && (
                <button type="button" disabled={adding} onClick={() => void addGaps(kind, label, unlinked)} title={`差（GAP）を記入した${unlinked.length}行を、GAP一覧に追加して紐付けます`} className={SMALL_BUTTON}>
                  <ListPlus className="h-3.5 w-3.5" aria-hidden="true" />
                  GAP一覧に一括追加
                </button>
              )}
              {withGap.length > 0 && (
                <button type="button" onClick={() => plan(kind, label, withGap)} title={`差（GAP）のある${withGap.length}行から、担当と日程を付けてタスクを作成します`} className={SMALL_BUTTON}>
                  <ListTodo className="h-3.5 w-3.5" aria-hidden="true" />
                  タスクを一括作成
                </button>
              )}
            </SubHead>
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
                return (
                  <>
                    {parts && (
                      <button type="button" className={ICON_BUTTON} aria-label="行に分割" title="行に分割（箇条書き・改行・文ごとに分け、現状・目指す姿・差を上から順に対応付けます）" onClick={() => onChange(kind, parts)}>
                        <Rows3 className="h-4 w-4" aria-hidden="true" />
                      </button>
                    )}
                    {gaps && !parts && written(row) && !isLinked(row) && (
                      <button type="button" className={ICON_BUTTON} disabled={adding} aria-label="GAP一覧に追加して紐付け" title="GAP一覧に追加して紐付け" onClick={() => void addGaps(kind, label, [row])}>
                        <ListPlus className="h-4 w-4" aria-hidden="true" />
                      </button>
                    )}
                    {gaps && !parts && (row.gap.trim() || row.tobe.trim() || isLinked(row)) && (
                      <button type="button" className={ICON_BUTTON} aria-label="タスクを作成" title="タスクを作成" onClick={() => plan(kind, label, [row])}>
                        <ListTodo className="h-4 w-4" aria-hidden="true" />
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
      {planning && (
        <GapTaskDialog
          projectId={projectId}
          gaps={planning.sources}
          onCreated={(index, gap) => {
            const row = value[planning.kind].find(({ id }) => id === planning.sources[index].rowId);
            if (row) onChange(planning.kind, [link(row, gap)]);
          }}
          onClose={() => setPlanning(null)}
        />
      )}
    </div>
  );
}
