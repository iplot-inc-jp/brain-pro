'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useParams } from 'next/navigation';
import Link from 'next/link';
import { AlertCircle, ClipboardList, GitBranch, Loader2, Paperclip } from 'lucide-react';
import { EditGate } from '@/components/edit-gate';
import { InformationIcon } from '@/components/flow-definition/information';
import { Button } from '@/components/ui/button';
import { CellInput } from '@/components/ui/cell-input';
import { HowToPanel } from '@/components/ui/how-to-panel';
import { ManualButton } from '@/components/ui/manual-dialog';
import { PageHeader } from '@/components/ui/page-header';
import { ResizableTable } from '@/components/ui/resizable-table';
import { SortableTh } from '@/components/ui/sortable-th';
import { extraSteps, extraText, flowDefinitionApi, type FlowDefinitionRow, type FlowInformation } from '@/lib/flow-definition';
import { useTableSort } from '@/lib/use-table-sort';

/**
 * 親子（parentId 自己参照）でツリー化し、DFS順（親→その子→孫…）に並べ替える。
 * ルートは parentId==null、または親が一覧に存在しないもの（孤児はルート扱い）。
 * 元の並び（createdAt 昇順）を兄弟間で保つ。循環は訪問済みセットで防ぐ。
 */
function toTreeOrder(rows: FlowDefinitionRow[]): FlowDefinitionRow[] {
  const byId = new Map<string, FlowDefinitionRow>(rows.map((r) => [r.flowId, r]));
  const childrenOf = new Map<string, FlowDefinitionRow[]>();
  const roots: FlowDefinitionRow[] = [];

  for (const r of rows) {
    const isRoot = r.parentId == null || !byId.has(r.parentId);
    if (isRoot) {
      roots.push(r);
    } else {
      const list = childrenOf.get(r.parentId!) ?? [];
      list.push(r);
      childrenOf.set(r.parentId!, list);
    }
  }

  const ordered: FlowDefinitionRow[] = [];
  const visited = new Set<string>();
  const walk = (node: FlowDefinitionRow) => {
    if (visited.has(node.flowId)) return; // 循環防止
    visited.add(node.flowId);
    ordered.push(node);
    for (const child of childrenOf.get(node.flowId) ?? []) walk(child);
  };
  for (const root of roots) walk(root);
  // 取りこぼし（循環の輪に含まれて未訪問のもの）は末尾に救済
  for (const r of rows) if (!visited.has(r.flowId)) ordered.push(r);

  return ordered;
}

const ownersOf = ({ fromFlow }: FlowDefinitionRow) => fromFlow.owners.map((owner) => owner.name);

// レンダーごとに作り直さないよう、モジュールの定数にする。空は並べ替えで末尾へ行く
const SORT_ACCESSORS: Record<string, (row: FlowDefinitionRow) => string | null> = {
  flowName: (row) => row.flowName,
  purpose: (row) => row.definition.purpose,
  owner: (row) => ownersOf(row).join('、') || row.definition.owner,
  frequency: (row) => row.definition.frequency,
  system: (row) => row.fromFlow.systems.join('、') || row.definition.system,
};

/** フロー図から出たものと、手で書いた補足。図から何も出ていなければ、手で書いた文がそのまま主役になる */
function FromFlowCell({ items, written, className }: { items: (string | FlowInformation)[]; written: string | null; className?: string }) {
  const extra = extraText(written, items.map((item) => (typeof item === 'string' ? item : item.name)));
  return (
    <td className={`px-3 py-2.5 text-gray-900 ${className ?? ''}`}>
      {items.map((item) =>
        typeof item === 'string' ? (
          <div key={item}>{item}</div>
        ) : (
          <div key={item.id} className="flex items-start gap-1">
            <span className="mt-0.5"><InformationIcon category={item.category} /></span>
            <span className="min-w-0">{item.name}</span>
          </div>
        ),
      )}
      {extra && <div className={items.length > 0 ? 'text-gray-600' : undefined}>{items.length > 0 ? `補足：${extra}` : extra}</div>}
      {items.length === 0 && !extra && <span className="text-gray-500">—</span>}
    </td>
  );
}

const CELL_INPUT =
  'w-full rounded border border-transparent bg-transparent px-2 py-1 text-gray-900 placeholder:text-gray-500 hover:border-gray-300 focus:border-blue-400 focus:bg-white focus:outline-none focus:ring-1 focus:ring-blue-300';

export default function BusinessDefinitionPage() {
  const { projectId } = useParams() as { projectId: string };
  const [rows, setRows] = useState<FlowDefinitionRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    flowDefinitionApi
      .listByProject(projectId)
      .then((data) => !cancelled && setRows(data))
      .catch((e: Error) => !cancelled && setError(e.message))
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
    };
  }, [projectId]);

  const commit = useCallback(async (row: FlowDefinitionRow, key: 'purpose' | 'frequency', text: string) => {
    const value = text.trim() || null;
    if (value === (row.definition[key]?.trim() || null)) return;
    setSaveError(null);
    try {
      await flowDefinitionApi.upsert(row.flowId, { [key]: value });
      setRows((prev) => prev.map((one) => (one.flowId === row.flowId ? { ...one, definition: { ...one.definition, [key]: value } } : one)));
    } catch (e) {
      setSaveError(e instanceof Error ? e.message : '保存できませんでした');
    }
  }, []);

  // 並べ替えを解くと、親子の順に戻る。並べ替え中は親子が離れるので、字下げを出さない
  const treeRows = useMemo(() => toTreeOrder(rows), [rows]);
  const { sorted, sortKey, sortDir, toggleSort } = useTableSort(treeRows, SORT_ACCESSORS);
  const treeVisible = sortKey === null;
  const sortable = (key: string, label: string, className = '') => (
    <SortableTh label={label} sortKey={key} current={sortKey} dir={sortDir} onToggle={toggleSort} className={`py-2.5 ${className}`} />
  );
  const field = (row: FlowDefinitionRow, key: 'purpose' | 'frequency', label: string) => (
    <td className="px-1 py-1.5">
      <CellInput
        key={row.definition[key]}
        aria-label={label}
        defaultValue={row.definition[key] ?? ''}
        onBlur={(e) => void commit(row, key, e.target.value)}
        placeholder="—"
        className={CELL_INPUT}
      />
    </td>
  );

  return (
    <div className="space-y-5">
      <PageHeader
        title={
          <span className="inline-flex items-center gap-2">
            <ClipboardList className="h-5 w-5 text-blue-600" />
            業務定義シート
          </span>
        }
        description="すべての業務フローの定義を、1行ずつ見比べる"
        help="1行が1つの業務フローです。担当・INPUT・DO・OUTPUT・システムは、フロー図とマスタから出しています。目的と頻度はこの表で直せます。ほかは、業務フロー名を押して個別定義で直します。"
        backHref={`/dashboard/projects/${projectId}`}
        backLabel="プロジェクトへ戻る"
        actions={
          <>
            <HowToPanel
              title="業務定義シートの使い方"
              steps={[
                '1行が1つの業務フローです。担当・INPUT・DO・OUTPUT・システムは、フロー図とマスタから出しています。図を直すと、ここも変わります。',
                '目的と頻度は、この表に書けます。欄を離れると保存します。',
                '工程ごとの担当・入出力・画面・説明や、例外処理・暗黙知は、業務フロー名を押すと開く「個別定義」で直します。写真・資料もそこに付けられます。',
              ]}
            />
            <ManualButton feature="business-definition" />
          </>
        }
      />

      <EditGate dim={false}>
        {saveError && (
          <p role="alert" className="mb-3 flex items-center gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
            <AlertCircle className="h-4 w-4 shrink-0" />
            {saveError}
          </p>
        )}

        {loading ? (
          <Loader2 className="mx-auto my-16 h-6 w-6 animate-spin text-blue-600" aria-label="読み込み中" />
        ) : error ? (
          <p role="alert" className="py-10 text-center text-sm text-red-700">{error}</p>
        ) : rows.length === 0 ? (
          <div className="space-y-3 py-12 text-center">
            <GitBranch className="mx-auto h-8 w-8 text-gray-400" />
            <p className="text-gray-600">業務フローがまだありません。</p>
            <Link href={`/dashboard/projects/${projectId}/flows`}>
              <Button variant="outline" className="text-gray-700">業務フローを作る</Button>
            </Link>
          </div>
        ) : (
          <div className="overflow-x-auto rounded-lg border border-gray-200 bg-white">
            <ResizableTable tableId="business-definition" className="w-full min-w-[1280px] border-collapse text-sm">
              <thead>
                <tr className="border-b border-gray-200 bg-gray-50 text-left text-xs font-semibold text-gray-600">
                  {sortable('flowName', '業務フロー名', 'w-[17%]')}
                  {sortable('purpose', '目的', 'w-[16%]')}
                  {sortable('owner', '担当', 'w-[10%]')}
                  <th className="w-[13%] px-3 py-2.5">INPUT</th>
                  <th className="w-[17%] px-3 py-2.5">DO</th>
                  <th className="w-[13%] px-3 py-2.5">OUTPUT</th>
                  {sortable('frequency', '頻度', 'w-[6%]')}
                  {sortable('system', 'システム', 'w-[8%]')}
                </tr>
              </thead>
              <tbody>
                {sorted.map((row) => {
                  const { fromFlow, definition } = row;
                  const steps = [...fromFlow.steps.map((step) => step.label), ...extraSteps(definition.doSteps, fromFlow.steps)];
                  return (
                    <tr key={row.flowId} className="border-b border-gray-100 align-top last:border-0">
                      <td className="px-3 py-2.5" style={{ paddingLeft: treeVisible ? 12 + row.depth * 20 : undefined }}>
                        <span className={`mr-1.5 inline-block rounded px-1.5 text-[11px] font-semibold leading-5 ${row.kind === 'ASIS' ? 'bg-amber-100 text-amber-800' : 'bg-emerald-100 text-emerald-800'}`}>
                          {row.kind}
                        </span>
                        <Link href={`/dashboard/projects/${projectId}/flows/${row.flowId}?tab=definition`} className="font-medium text-blue-700 hover:underline">
                          {row.flowName}
                        </Link>
                        {(row.attachmentCount ?? 0) > 0 && (
                          <span className="ml-1.5 inline-flex items-center gap-0.5 text-xs text-gray-600" title={`写真・資料 ${row.attachmentCount} 件`}>
                            <Paperclip className="h-3 w-3" />
                            {row.attachmentCount}
                          </span>
                        )}
                      </td>
                      {field(row, 'purpose', '目的')}
                      <FromFlowCell items={ownersOf(row)} written={definition.owner} />
                      <FromFlowCell items={fromFlow.inputs} written={definition.input} />
                      <td className="px-3 py-2.5 text-gray-900">{steps.join(' → ') || <span className="text-gray-500">—</span>}</td>
                      <FromFlowCell items={fromFlow.outputs} written={definition.output} />
                      {field(row, 'frequency', '頻度')}
                      <FromFlowCell items={fromFlow.systems} written={definition.system} />
                    </tr>
                  );
                })}
              </tbody>
            </ResizableTable>
          </div>
        )}
      </EditGate>
    </div>
  );
}
