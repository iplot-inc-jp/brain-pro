'use client';

/**
 * 業務一覧。
 *
 * ステークホルダーの担当者を ASIS 業務に紐づけ、ASIS 起点で対応する TOBE・GAP を
 * 一覧する。集約エンドポイントは作らず、既存3エンドポイント
 * （業務フロー / GAP / ステークホルダー）をフロントで結合する（@/lib/business-list）。
 *
 * - 担当者: 選ぶ欄（PickManyField）。楽観更新 → setFlowStakeholders で保存、失敗時は reload で巻き戻す。
 * - 対応TOBE / GAP: 件数バッジをクリックで行内展開（各 TOBE はフローへ、GAP は GAP一覧へリンク）。
 * - ヘッダークリックで列ソート（担当者・名前・TOBE件数・GAP件数。useTableSort + SortableTh）。
 * - 編集系コントロールは canEdit でゲート（閲覧専用時は名前のみ表示）。
 */

import { ResizableTable } from '@/components/ui/resizable-table';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useParams } from 'next/navigation';
import Link from 'next/link';
import { Loader2, ListChecks, GitCompare } from 'lucide-react';
import { PageHeader } from '@/components/ui/page-header';
import { PickManyField } from '@/components/ui/pick-field';
import { namedOptions } from '@/lib/pick-options';
import { Card, CardContent } from '@/components/ui/card';
import { SortableTh } from '@/components/ui/sortable-th';
import { useTableSort } from '@/lib/use-table-sort';
import { useReadOnly } from '@/components/read-only-context';
import {
  buildBusinessList,
  listProjectFlows,
  listGapItemsRaw,
  setFlowStakeholders,
  type BusinessListRow,
} from '@/lib/business-list';
import { listStakeholders, type Stakeholder } from '@/lib/stakeholders';
import { DeletedSection } from '@/components/known/deleted-filter';

/** GAP 優先度バッジの配色。 */
function priorityBadgeClasses(priority: string | null | undefined): string {
  const p = (priority ?? '').toUpperCase();
  if (p === 'HIGH') return 'bg-rose-100 text-rose-700';
  if (p === 'MEDIUM') return 'bg-amber-100 text-amber-700';
  if (p === 'LOW') return 'bg-emerald-100 text-emerald-700';
  return 'bg-gray-100 text-gray-500';
}

export default function BusinessListPage() {
  const params = useParams();
  const projectId = params.projectId as string;
  const { canEdit } = useReadOnly();

  const [rows, setRows] = useState<BusinessListRow[]>([]);
  const [stakeholders, setStakeholders] = useState<Stakeholder[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // 担当者保存中の行（連打レース防止＝保存完了まで同じ行の操作を無効化）。
  const [savingId, setSavingId] = useState<string | null>(null);

  const reload = useCallback(async () => {
    setError(null);
    try {
      const [flows, gaps, sh] = await Promise.all([
        listProjectFlows(projectId),
        listGapItemsRaw(projectId),
        listStakeholders(projectId),
      ]);
      setRows(buildBusinessList(flows, gaps));
      setStakeholders(sh);
    } catch (e) {
      setError(e instanceof Error ? e.message : '読込に失敗しました');
    }
  }, [projectId]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      setLoading(true);
      await reload();
      if (!cancelled) setLoading(false);
    })();
    return () => {
      cancelled = true;
    };
  }, [reload]);

  const stakeholderById = useMemo(
    () => new Map(stakeholders.map((s) => [s.id, s])),
    [stakeholders],
  );

  // ソート accessor（未割当の担当者は null で常に末尾＝昇順/降順とも、件数は数値比較）。
  const sortAccessors = useMemo(
    () => ({
      assignee: (r: BusinessListRow) => r.asis.assignees?.[0]?.name ?? null,
      name: (r: BusinessListRow) => r.asis.name,
      tobeCount: (r: BusinessListRow) => r.tobes.length,
      gapCount: (r: BusinessListRow) => r.gaps.length,
    }),
    [],
  );

  const { sorted, sortKey, sortDir, toggleSort } = useTableSort(
    rows,
    sortAccessors,
  );

  // 担当者の保存（楽観更新 → 保存、失敗時は reload で巻き戻す）。
  const saveAssignees = async (row: BusinessListRow, nextIds: string[]) => {
    // 同じ行の保存中は連打を無視（replace-all の取りこぼし防止）。
    if (savingId === row.asis.id) return;
    setSavingId(row.asis.id);
    setRows((prev) =>
      prev.map((r) =>
        r.asis.id === row.asis.id
          ? {
              ...r,
              asis: {
                ...r.asis,
                assignees: nextIds.map((id, i) => ({
                  stakeholderId: id,
                  name: stakeholderById.get(id)?.name ?? '',
                  order: i,
                })),
              },
            }
          : r,
      ),
    );
    try {
      const { assignees } = await setFlowStakeholders(row.asis.id, nextIds);
      setRows((prev) =>
        prev.map((r) =>
          r.asis.id === row.asis.id
            ? { ...r, asis: { ...r.asis, assignees } }
            : r,
        ),
      );
    } catch {
      setError('担当者の保存に失敗しました');
      await reload();
    } finally {
      setSavingId((cur) => (cur === row.asis.id ? null : cur));
    }
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center h-[240px]">
        <Loader2 className="w-8 h-8 animate-spin text-primary" />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title={
          <span className="flex items-center gap-2">
            <ListChecks className="h-5 w-5 text-blue-600" />
            業務一覧
          </span>
        }
        description="ステークホルダーの担当者を業務に紐付け、ASIS起点で対応するTOBE・GAPを一覧表示します。"
        backHref={`/dashboard/projects/${projectId}`}
        backLabel="プロジェクトへ戻る"
      />

      {error && (
        <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-red-700 text-sm">
          {error}
        </div>
      )}

      {rows.length === 0 ? (
        <Card className="bg-white border-gray-200">
          <CardContent className="px-4 py-12 text-center">
            <p className="text-sm text-gray-500">
              ASIS業務フローがまだありません。
            </p>
            <Link
              href={`/dashboard/projects/${projectId}/asis`}
              className="mt-3 inline-flex items-center gap-1 text-sm font-medium text-blue-600 hover:text-blue-700 hover:underline"
            >
              <ClipboardLinkIcon />
              ASIS管理でフローを作成
            </Link>
          </CardContent>
        </Card>
      ) : (
        <Card className="bg-white border-gray-200">
          <CardContent className="p-0">
            <div className="overflow-x-auto">
              <ResizableTable tableId="business-list" className="w-full border-collapse text-sm">
                <thead>
                  <tr className="border-b border-gray-200 bg-gray-50">
                    <th className="w-10 px-2 py-2 text-left text-xs font-medium text-gray-400">
                      #
                    </th>
                    <SortableTh
                      label="担当者"
                      sortKey="assignee"
                      current={sortKey}
                      dir={sortDir}
                      onToggle={toggleSort}
                      className="min-w-[220px] bg-blue-50 text-left text-xs font-semibold text-blue-700"
                    />
                    <SortableTh
                      label="ASIS業務フロー名"
                      sortKey="name"
                      current={sortKey}
                      dir={sortDir}
                      onToggle={toggleSort}
                      className="min-w-[220px] text-left text-xs font-semibold text-gray-600"
                    />
                    <SortableTh
                      label="対応TOBE"
                      sortKey="tobeCount"
                      current={sortKey}
                      dir={sortDir}
                      onToggle={toggleSort}
                      className="min-w-[160px] text-left text-xs font-semibold text-gray-600"
                    />
                    <SortableTh
                      label="GAP"
                      sortKey="gapCount"
                      current={sortKey}
                      dir={sortDir}
                      onToggle={toggleSort}
                      className="min-w-[160px] text-left text-xs font-semibold text-gray-600"
                    />
                  </tr>
                </thead>
                <tbody>
                  {sorted.map((r, i) => {
                    const assignees = r.asis.assignees ?? [];
                    return (
                      <tr
                        key={r.asis.id}
                        className="border-b border-gray-100 align-top hover:bg-gray-50/50"
                      >
                        <td className="px-2 py-2 align-middle text-xs text-gray-400">
                          {i + 1}
                        </td>

                        {/* 担当者 */}
                        <td className="bg-blue-50/40 px-2 py-2 align-top">
                          {canEdit && stakeholders.length > 0 ? (
                            <PickManyField
                              label={`${r.asis.name}の担当者`}
                              options={namedOptions(stakeholders, (s) => [s.affiliation, s.role].filter(Boolean).join(' / '))}
                              values={assignees.map((a) => a.stakeholderId)}
                              onChange={(ids) => void saveAssignees(r, ids)}
                              disabled={savingId === r.asis.id}
                              className="w-60"
                            />
                          ) : assignees.length > 0 ? (
                            assignees.map((a) => a.name || '（不明）').join('、')
                          ) : (
                            <span className="text-xs text-gray-400">
                              {stakeholders.length > 0 ? '未割当' : 'ステークホルダー未登録'}
                            </span>
                          )}
                        </td>

                        {/* ASIS業務フロー名（フローへリンク） */}
                        <td className="px-3 py-2 align-top">
                          <Link
                            href={`/dashboard/projects/${projectId}/flows/${r.asis.id}`}
                            className="font-medium text-blue-600 hover:text-blue-700 hover:underline"
                          >
                            {r.asis.name}
                          </Link>
                        </td>

                        {/* 対応TOBE（常に具体名を表示） */}
                        <td className="px-3 py-2 align-top">
                          {r.tobes.length === 0 ? (
                            <span className="text-gray-400">—</span>
                          ) : (
                            <div className="space-y-1">
                              <span className="inline-flex items-center rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-medium text-emerald-700">
                                {r.tobes.length} 件
                              </span>
                              <ul className="space-y-0.5">
                                {r.tobes.map((t) => (
                                  <li key={t.id}>
                                    <Link
                                      href={`/dashboard/projects/${projectId}/flows/${t.id}`}
                                      className="text-xs text-blue-600 hover:text-blue-700 hover:underline"
                                    >
                                      {t.name}
                                    </Link>
                                  </li>
                                ))}
                              </ul>
                            </div>
                          )}
                        </td>

                        {/* GAP（常に具体内容を表示） */}
                        <td className="px-3 py-2 align-top">
                          {r.gaps.length === 0 ? (
                            <span className="text-gray-400">—</span>
                          ) : (
                            <div className="space-y-1">
                              <span className="inline-flex items-center gap-1 rounded-full bg-rose-100 px-2 py-0.5 text-[10px] font-medium text-rose-700">
                                <GitCompare className="h-3 w-3" />
                                {r.gaps.length} 件
                              </span>
                              <ul className="space-y-1">
                                {r.gaps.map((g) => (
                                  <li
                                    key={g.id}
                                    className="flex items-start gap-1.5 text-xs text-gray-700"
                                  >
                                    <span
                                      className={`mt-0.5 shrink-0 rounded px-1 text-[10px] font-medium ${priorityBadgeClasses(
                                        g.priority,
                                      )}`}
                                    >
                                      {(g.priority ?? '—').toUpperCase()}
                                    </span>
                                    <span className="flex-1">
                                      {g.gapDescription || '（内容未記入）'}
                                    </span>
                                  </li>
                                ))}
                              </ul>
                              <Link
                                href={`/dashboard/projects/${projectId}/gap-items`}
                                className="inline-flex items-center gap-1 text-[11px] font-medium text-blue-600 hover:text-blue-700 hover:underline"
                              >
                                GAP一覧へ
                              </Link>
                            </div>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </ResizableTable>
            </div>
            <div className="border-t border-gray-100 px-3 py-2">
              <p className="text-xs text-gray-400">{rows.length} 業務（ASIS）</p>
            </div>
          </CardContent>
        </Card>
      )}
      <DeletedSection projectId={projectId} models={['businessFlow']} group="ASIS" />
    </div>
  );
}

/** 空状態リンク用の小アイコン（lucide ClipboardList を流用）。 */
function ClipboardLinkIcon() {
  return <ListChecks className="h-4 w-4" />;
}
