'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Ban, Check, ExternalLink, GitBranch, ListTodo, Loader2, RotateCcw, Rows3 } from 'lucide-react';
import { GapTaskDialog } from '@/components/gaps/gap-task-dialog';
import { SheetTable, type SheetChange, type SheetColumn, type SheetRow, type SheetTableProps } from '@/components/ui/sheet-table';
import { DeletedRows, DeletedToggle, useDeletedItems } from '@/components/known/deleted-filter';
import { subProjectOptions } from '@/components/ui/sub-project-picker';
import { useReadOnly } from '@/components/read-only-context';
import { emptyToNull, useSheetSave } from '@/hooks/use-sheet-save';
import { api } from '@/lib/api';
import type { SubProjectMaster } from '@/lib/masters';
import { flowOptions, NAME_SOURCES } from '@/lib/pick-options';
import { splitStates } from '@/lib/split-states';
import { cn } from '@/lib/utils';

export type Priority = 'HIGH' | 'MEDIUM' | 'LOW';
export type GapStatus = 'OPEN' | 'RESOLVED';

export type GapItem = {
  id: string;
  projectId: string;
  phaseId: string | null;
  businessArea: string;
  asisDescription: string | null;
  tobeDescription: string | null;
  gapDescription: string | null;
  priority: Priority;
  status: GapStatus;
  ownerName: string | null;
  order: number;
  outOfScope: boolean;
  asisFlowId: string | null;
  asisNodeId: string | null;
  tobeFlowId: string | null;
  tobeNodeId: string | null;
  issueTreeId: string | null;
  subProjectId: string | null;
  createdAt: string;
  updatedAt: string;
};

export type FlowSummary = {
  id: string;
  name: string;
  kind: 'ASIS' | 'TOBE';
  subProjectId?: string | null;
};

const PRIORITIES: Record<Priority, { badge: string; row: string }> = {
  HIGH: { badge: 'text-red-700 bg-red-50 border-red-300', row: 'border-l-red-500' },
  MEDIUM: { badge: 'text-amber-700 bg-amber-50 border-amber-300', row: 'border-l-amber-500' },
  LOW: { badge: 'text-green-700 bg-green-50 border-green-300', row: 'border-l-green-500' },
};
const STATUSES: Record<GapStatus, string> = {
  OPEN: 'text-blue-700 bg-blue-50 border-blue-200',
  RESOLVED: 'text-emerald-700 bg-emerald-50 border-emerald-200',
};
const words = (values: readonly string[]) => values.map((value) => ({ value, label: value }));
const badge = 'inline-flex items-center gap-1 whitespace-nowrap rounded border px-2 py-0.5 text-xs font-semibold';
const iconButton = 'rounded p-1.5 disabled:opacity-50';

/** 表の値。対象かどうかは、選べる言葉にして持つ */
const toRow = (item: GapItem) => ({ ...item, scope: item.outOfScope ? 'OUT' : 'IN' });

const send = <T,>(path: string, method: string, body?: unknown) =>
  api<T>(path, { method, body: body === undefined ? undefined : JSON.stringify(body) });

/** まとめて書いた ASIS・TOBE・GAP を分ける。1つ目は元の行に残し、続きは、同じ領域・業務などの新しい行にする。分けるものが無ければ null */
function splitGap(row: SheetRow): SheetChange[] | null {
  const text = (key: string) => String(row[key] ?? '');
  const { id, subProjectId, businessArea, asisFlowId, tobeFlowId, priority, ownerName, scope } = row;
  const parts = splitStates({ asis: text('asisDescription'), tobe: text('tobeDescription'), gap: text('gapDescription') });
  let after = id;
  return (
    parts?.map(({ asis, tobe, gap }, i) => {
      const cells = { asisDescription: asis, tobeDescription: tobe, gapDescription: gap };
      if (i === 0) return { id, ...Object.fromEntries(Object.entries(cells).filter(([key, value]) => value !== text(key))) };
      const added = { id: crypto.randomUUID(), after, subProjectId, businessArea, asisFlowId, tobeFlowId, priority, ownerName, scope, ...cells };
      after = added.id;
      return added;
    }) ?? null
  );
}

/** 変わった列だけを保存する。状態だけは、解決・再オープンの専用の入り口を使う */
async function updateGap(id: string, { status, scope, ...cells }: Record<string, unknown>): Promise<GapItem> {
  const body = { ...emptyToNull(cells), ...(scope !== undefined && { outOfScope: scope === 'OUT' }) };
  const changed = Object.keys(body).length > 0 ? await send<GapItem>(`/gap-items/${id}`, 'PUT', body) : null;
  if (!status) return changed!;
  return send<GapItem>(`/gap-items/${id}/${status === 'RESOLVED' ? 'resolve' : 'reopen'}`, 'POST');
}

/** GAP一覧。Excel のように、マスを選んで打つ・貼り付けるで直せる表 */
export function GapSheet({
  projectId, items, flows, subProjects, sort, orderKey, emptyText, onSaved, onRemoved, onStatusSettled,
}: {
  projectId: string;
  /** 並べ替え・絞り込みのあとの行 */
  items: GapItem[];
  flows: FlowSummary[];
  subProjects: SubProjectMaster[];
  sort: NonNullable<SheetTableProps['sort']>;
  orderKey: string;
  emptyText?: string;
  onSaved: (item: GapItem) => void;
  onRemoved: (id: string) => void;
  /** 「解決」「再オープン」のボタンを押して、保存し終えたとき */
  onStatusSettled: () => void;
}) {
  const router = useRouter();
  const { canEdit } = useReadOnly();
  const deleted = useDeletedItems(projectId, ['gapItem']);
  const [error, setError] = useState<string | null>(null);
  const [creatingTreeId, setCreatingTreeId] = useState<string | null>(null);
  const [statusPressed, setStatusPressed] = useState(false);
  const [planning, setPlanning] = useState<GapItem | null>(null);
  const root = `/dashboard/projects/${projectId}`;

  const { sheet, alert, itemOf } = useSheetSave<GapItem>({
    name: 'gap-list',
    items,
    toRow,
    required: 'businessArea',
    create: async ({ status, scope, ...cells }) => {
      const item = await send<GapItem>(`/projects/${projectId}/gap-items`, 'POST', cells);
      if (status !== 'RESOLVED' && scope !== 'OUT') return item;
      // 追加では受け取れない2つは、続けて送る。ここで失敗しても、行はもう足されている
      return updateGap(item.id, { ...(status === 'RESOLVED' && { status }), ...(scope === 'OUT' && { scope }) }).catch(() => {
        setError(`「${item.businessArea}」は追加しましたが、状態と対象を保存できませんでした。再度選択してください。`);
        return item;
      });
    },
    update: updateGap,
    remove: (id) => send<void>(`/gap-items/${id}`, 'DELETE'),
    onSaved,
    onRemoved,
    onSettled: () => {
      if (!statusPressed) return;
      setStatusPressed(false);
      onStatusSettled();
    },
  });
  const change = sheet.onChange;

  // GAPを起点に課題ツリー（原因と打ち手）を作成して開く
  const createTree = async (item: GapItem) => {
    setCreatingTreeId(item.id);
    setError(null);
    try {
      const tree = await send<{ id: string }>(`/projects/${projectId}/issue-trees`, 'POST', {
        pattern: 'WHY',
        name: `${item.businessArea} 課題ツリー`,
        rootQuestion: item.gapDescription || undefined,
        gapItemId: item.id,
      });
      router.push(`${root}/issue-trees/${tree.id}`);
    } catch (err) {
      setError(`課題ツリーを作成できませんでした。${err instanceof Error ? err.message : ''}`);
      setCreatingTreeId(null);
    }
  };

  const masters = useMemo(() => {
    const names = new Map(flows.map((flow) => [flow.id, flow.name]));
    const flowColumn = (kind: 'ASIS' | 'TOBE', key: 'asisFlowId' | 'tobeFlowId', color: string): SheetColumn => ({
      key,
      label: `${kind}フロー`,
      width: '9rem',
      sortable: true,
      choice: { options: flowOptions(flows.filter((flow) => flow.kind === kind)) },
      render: (row) =>
        row[key] ? (
          <Link href={`${root}/flows/${row[key]}`} title={`${kind}フローを開く`} className={cn('rounded border px-1.5 py-0.5 text-xs [box-decoration-break:clone]', color)}>
            {names.get(String(row[key])) ?? 'フロー'}
          </Link>
        ) : null,
    });
    return {
      subProjects: subProjectOptions(subProjects),
      asisFlow: flowColumn('ASIS', 'asisFlowId', 'border-amber-300 bg-amber-50 text-amber-700 hover:bg-amber-100'),
      tobeFlow: flowColumn('TOBE', 'tobeFlowId', 'border-emerald-300 bg-emerald-50 text-emerald-700 hover:bg-emerald-100'),
    };
  }, [flows, subProjects, root]);

  const columns: SheetColumn[] = [
    { key: 'subProjectId', label: '領域', width: '7.5rem', sortable: true, choice: { options: masters.subProjects }, example: '例：受注' },
    { key: 'businessArea', label: '業務・項目', width: '11rem', sortable: true, required: true, className: 'font-medium', example: '例：受発注業務' },
    {
      key: 'asisDescription', label: 'ASIS', width: '14rem', sortable: true, example: '例：注文書をFAXで受信。1件15分かかる',
      help: 'ASIS＝現状。今どうなっているかを、できるだけ数値（件数・時間・コスト等）込みで事実ベースに記述します。',
    },
    masters.asisFlow,
    {
      key: 'tobeDescription', label: 'TOBE', width: '14rem', sortable: true, example: '例：Webで受注。1件1分',
      help: 'TOBE＝あるべき姿。施策後に実現したい理想の状態を、これも数値目標込みで記述します。',
    },
    masters.tobeFlow,
    {
      key: 'gapDescription', label: 'GAP', width: '16rem', sortable: true, className: 'bg-amber-50/40', example: '例：転記のミスと、1件14分のロス',
      help: 'GAP＝TOBE − ASIS。理想と現状の差分が、実際に解決すべき本当の課題です。この行を起点に打ち手を検討します。',
    },
    {
      key: 'priority', label: '優先度', width: '7rem', sortable: true, required: true,
      choice: { options: words(['HIGH', 'MEDIUM', 'LOW']), aliases: { 高: 'HIGH', 中: 'MEDIUM', 低: 'LOW' } },
      render: (row) => (row.priority ? <span className={cn(badge, PRIORITIES[row.priority as Priority]?.badge)}>{String(row.priority)}</span> : null),
    },
    { key: 'ownerName', label: '担当', width: '7.5rem', sortable: true, choice: { options: () => NAME_SOURCES.person(projectId), allowNew: true } },
    {
      key: 'status', label: '状態', width: '7.5rem', sortable: true, required: true,
      choice: { options: words(['OPEN', 'RESOLVED']), aliases: { 未解決: 'OPEN', 解決: 'RESOLVED', 解決済み: 'RESOLVED' } },
      render: (row) => (row.status ? <span className={cn(badge, STATUSES[row.status as GapStatus])}>{String(row.status)}</span> : null),
    },
    {
      key: 'scope', label: '対象', width: '7.5rem', sortable: true, required: true,
      help: '今回の取り組みに含めるかどうか。スコープ外にした行は灰色になり、ロードマップには表示されません。',
      choice: { options: [{ value: 'IN', label: '対象' }, { value: 'OUT', label: 'スコープ外' }] },
      render: (row) => {
        if (!row.scope) return null;
        const out = row.scope === 'OUT';
        return (
          <button
            type="button"
            disabled={!canEdit}
            onClick={() => change([{ id: row.id, scope: out ? 'IN' : 'OUT' }])}
            title={out ? 'スコープ外（クリックで対応対象に戻す）' : '対応対象（クリックでスコープ外にする）'}
            className={cn(badge, 'font-normal', out ? 'border-gray-400 bg-gray-200 text-gray-700 hover:bg-gray-300' : 'border-gray-200 bg-white text-gray-600 hover:border-gray-400')}
          >
            <Ban className="h-3 w-3" />
            {out ? 'スコープ外' : '対象'}
          </button>
        );
      },
    },
    {
      key: 'issueTreeId', label: '課題ツリー', width: '9rem', readOnly: true,
      help: 'このGAPを起点に、「なぜ発生するのか（なぜ型）」と「どう解決するか（打ち手/どうやって型）」をツリー状に分解して検討できます。',
      text: (row) => (row.issueTreeId ? 'あり' : ''),
      render: (row) => {
        const item = itemOf(row);
        if (!item) return null;
        if (item.issueTreeId) {
          return (
            <Link href={`${root}/issue-trees/${item.issueTreeId}`} className={cn(badge, 'border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100')}>
              <ExternalLink className="h-3.5 w-3.5" />
              ツリーを開く
            </Link>
          );
        }
        if (!canEdit) return null;
        return (
          <button
            type="button"
            onClick={() => void createTree(item)}
            disabled={creatingTreeId === item.id}
            aria-label="課題ツリーを作成"
            title="課題ツリーを作成"
            className={cn(badge, 'border-blue-300 bg-white text-blue-700 hover:bg-blue-50 disabled:opacity-50')}
          >
            {creatingTreeId === item.id ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <GitBranch className="h-3.5 w-3.5" />}
            作成
          </button>
        );
      },
    },
  ];

  const rowButtons = (row: SheetRow) => {
    const item = itemOf(row);
    if (!item) return null;
    const resolved = row.status === 'RESOLVED';
    const label = resolved ? '再オープン（OPENに戻す）' : '解決済みにする';
    const parts = splitGap(row);
    return (
      <>
        {parts && (
          <button
            type="button"
            title="行に分割（箇条書き・改行・文ごとに分け、ASIS・TOBE・GAPを上から順に対応付けます）"
            aria-label="行に分割"
            onClick={() => change(parts)}
            className={cn(iconButton, 'text-gray-500 hover:bg-gray-100 hover:text-gray-900')}
          >
            <Rows3 className="h-3.5 w-3.5" />
          </button>
        )}
        <button type="button" title="タスクを作成" aria-label="タスクを作成" onClick={() => setPlanning(item)} className={cn(iconButton, 'text-gray-500 hover:bg-gray-100 hover:text-gray-900')}>
          <ListTodo className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          title={label}
          aria-label={label}
          onClick={() => {
            setStatusPressed(true);
            change([{ id: row.id, status: resolved ? 'OPEN' : 'RESOLVED' }]);
          }}
          className={cn(iconButton, resolved ? 'text-amber-600 hover:bg-amber-50' : 'text-emerald-600 hover:bg-emerald-50')}
        >
          {resolved ? <RotateCcw className="h-3.5 w-3.5" /> : <Check className="h-3.5 w-3.5" />}
        </button>
      </>
    );
  };

  return (
    <div className="space-y-3">
      {alert}
      {error && (
        <div role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">
          {error}
        </div>
      )}
      <DeletedToggle deleted={deleted} />
      {planning && (
        <GapTaskDialog
          projectId={projectId}
          gaps={[
            {
              gapItemId: planning.id,
              businessArea: planning.businessArea,
              asisDescription: planning.asisDescription ?? '',
              tobeDescription: planning.tobeDescription ?? '',
              gapDescription: planning.gapDescription ?? '',
              ownerName: planning.ownerName,
              priority: planning.priority,
            },
          ]}
          onClose={() => setPlanning(null)}
        />
      )}
      <SheetTable
        {...sheet}
        title="GAP一覧"
        hideTitle
        tableId="gap-list"
        minWidth="125rem"
        columns={columns}
        sort={sort}
        orderKey={orderKey}
        emptyText={emptyText}
        rowActions={rowButtons}
        footer={(span) => <DeletedRows deleted={deleted} colSpan={span} />}
        confirmDelete={(row) => `このGAP（課題）を削除してもよろしいですか？\n${row.businessArea ?? ''}`}
        rowClass={(row) =>
          cn(
            'border-l-4',
            row.scope === 'OUT'
              ? 'border-l-gray-300 bg-gray-50/80 opacity-60 hover:opacity-90'
              : [PRIORITIES[row.priority as Priority]?.row ?? 'border-l-gray-200', row.status === 'RESOLVED' && 'bg-emerald-50/30'],
          )
        }
      />
    </div>
  );
}
