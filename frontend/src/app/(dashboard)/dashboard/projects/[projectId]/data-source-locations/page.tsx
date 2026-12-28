'use client';

/**
 * 一次データ所在 管理ページ。
 *
 * まだ構造化・取り込みされていない生データの置き場（Box・共有ドライブ・個人マイドライブ・
 * Chatスペース等）の登録簿。「実際に取り込む」ことは目的にせず、
 * 「どこに何があり、誰が見られるか」を横断的に示す。
 * 作成フォーム + Excel のように直せる一覧（書いたそばから保存）。
 * 作法は constraints ページに合わせる。
 */

import { BarAdd } from '@/components/ui/page-bar-tools';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useParams } from 'next/navigation';
import { Loader2, } from 'lucide-react';
import { PageHeader } from '@/components/ui/page-header';
import { HowToPanel } from '@/components/ui/how-to-panel';
import { useReadOnly } from '@/components/read-only-context';
import { SheetTable, startNewRow, type SheetColumn } from '@/components/ui/sheet-table';
import { useTableSort } from '@/lib/use-table-sort';
import {
  dataSourceLocationApi,
  subProjectApi,
  type DataSourceLocationMaster,
  type SubProjectMaster,
} from '@/lib/masters';
import { subProjectOptions } from '@/components/ui/sub-project-picker';
import { textOptions } from '@/lib/pick-options';
import { ApprovalStatusView } from '@/components/ui/approval-status';
import { emptyToNull, putItem, useSheetSave } from '@/hooks/use-sheet-save';
import { DeletedRows, DeletedToggle, useDeletedItems } from '@/components/known/deleted-filter';

const CATEGORY_EXAMPLES = ['共有ドライブ', '個人マイドライブ', 'Chat', '議事録', 'Box'];

/** 1行に1つの URL を、配列にする（前後空白除去・空行除去）。 */
function textToLinks(text: string): string[] {
  return text
    .split('\n')
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
}

export default function DataSourceLocationsPage() {
  const params = useParams();
  const projectId = params.projectId as string;
  const deleted = useDeletedItems(projectId, ['dataSourceLocation']);
  const { canEdit } = useReadOnly();

  const [locations, setLocations] = useState<DataSourceLocationMaster[]>([]);
  const [subProjects, setSubProjects] = useState<SubProjectMaster[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  /** 読み直した回数。読み直したら、並びを当て直す */
  const [loads, setLoads] = useState(0);
  const [approvingId, setApprovingId] = useState<string | null>(null);


  const load = useCallback(async () => {
    setError(null);
    try {
      const [ls, sps] = await Promise.all([
        dataSourceLocationApi.list(projectId),
        subProjectApi.list(projectId),
      ]);
      setLocations(ls);
      setSubProjects(sps);
      setLoads((n) => n + 1);
    } catch (e) {
      setError(e instanceof Error ? e.message : '読込に失敗しました');
    }
  }, [projectId]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      setLoading(true);
      await load();
      if (!cancelled) setLoading(false);
    })();
    return () => {
      cancelled = true;
    };
  }, [load]);

  const sortAccessors = useMemo(() => {
    const subProjectNameById = new Map(subProjects.map((sp) => [sp.id, sp.name]));
    return {
      name: (l: DataSourceLocationMaster) => l.name,
      category: (l: DataSourceLocationMaster) => l.category,
      path: (l: DataSourceLocationMaster) => l.path,
      visibility: (l: DataSourceLocationMaster) => l.visibility,
      subProjectId: (l: DataSourceLocationMaster) =>
        l.subProjectId ? (subProjectNameById.get(l.subProjectId) ?? '') : '',
      approval: (l: DataSourceLocationMaster) => (l.approvalStatus === 'APPROVED' ? 1 : 0),
    };
  }, [subProjects]);
  const { sorted: sortedLocations, sortKey, sortDir, toggleSort } = useTableSort(
    locations,
    sortAccessors,
  );

  const categoryWords = [...CATEGORY_EXAMPLES, ...locations.flatMap((l) => l.category ?? [])];

  const put = (item: DataSourceLocationMaster) => setLocations((now) => putItem(now, item));
  /** リンクは、表の中では1行に1つの文字で持つ */
  const toBody = ({ links, ...cells }: Record<string, unknown>) => ({
    ...cells,
    ...(links !== undefined && { sourceLinks: textToLinks(String(links)) }),
  });
  const { sheet, alert, itemOf } = useSheetSave<DataSourceLocationMaster>({
    name: 'data-source-locations',
    items: sortedLocations,
    toRow: (l) => ({ ...l, links: l.sourceLinks.join('\n') }),
    required: 'name',
    create: (cells) => dataSourceLocationApi.create(projectId, toBody(cells) as Parameters<typeof dataSourceLocationApi.create>[1]),
    update: (id, cells) => dataSourceLocationApi.update(id, emptyToNull(toBody(cells))),
    remove: dataSourceLocationApi.delete,
    onSaved: put,
    onRemoved: (id) => setLocations((now) => now.filter((l) => l.id !== id)),
  });

  const approve = async (id: string) => {
    setApprovingId(id);
    setError(null);
    try {
      put(await dataSourceLocationApi.approve(id));
    } catch (e) {
      setError(e instanceof Error ? e.message : '承認に失敗しました');
    } finally {
      setApprovingId(null);
    }
  };

  const columns: SheetColumn[] = [
    { key: 'name', label: '名前', width: '12rem', sortable: true, required: true, className: 'font-medium', example: '例：共有ドライブ' },
    { key: 'category', label: 'カテゴリ', width: '8.5rem', sortable: true, choice: { options: textOptions(categoryWords), allowNew: true, emptyLabel: '（なし）' } },
    { key: 'path', label: 'パス・URL', width: '12rem', sortable: true, example: '例：フォルダの場所やURL' },
    { key: 'description', label: '説明', width: '15rem', example: '例：中身の説明' },
    { key: 'visibility', label: '閲覧範囲', width: '10rem', sortable: true, example: '例：PJメンバー全員' },
    { key: 'freshnessNote', label: '鮮度・注意点', width: '11rem', example: '例：週次更新' },
    { key: 'links', label: '元の情報リソース（リンク）', width: '14rem', className: 'break-all', help: '1行に1つのURLを入力します。セル内の改行は Alt（⌘）+ Enter です。' },
    { key: 'subProjectId', label: '領域', width: '9rem', sortable: true, choice: { options: subProjectOptions(subProjects) } },
    {
      key: 'approval',
      label: '承認状態',
      width: '11rem',
      sortable: true,
      readOnly: true,
      text: (row) => (row.approvalStatus ? (row.approvalStatus === 'APPROVED' ? '承認済み' : '未承認') : ''),
      render: (row) => {
        const item = itemOf(row);
        return item ? (
          <ApprovalStatusView
            status={item.approvalStatus}
            approvedAt={item.approvedAt}
            approvedByEmail={item.approvedByEmail}
            updatedAt={item.updatedAt}
            onApprove={() => void approve(item.id)}
            busy={approvingId === item.id}
            canEdit={canEdit}
          />
        ) : null;
      },
    },
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        title="一次データ所在"
        description="構造化・取込が済んでいない生データの保管場所（Box・共有ドライブ・個人マイドライブ・Chatスペース等）の登録簿。"
        help="保管場所と閲覧範囲を横断的に記録する登録簿です。ファイルは取り込みません。取込は「取込バッチ」から行えます。"
        backHref={`/dashboard/projects/${projectId}`}
        backLabel="プロジェクトへ戻る"
        actions={
          <>
            <BarAdd label="追加" onClick={() => startNewRow('data-source-locations')} />
            <HowToPanel
              steps={[
                '「追加」を押すと、最下部の空き行に移動します。そのまま入力して Enter で追加できます。',
                '一覧は Excel と同様に操作できます。セルを選択して入力すると上書きされ、すぐに保存されます。最下部の空き行に入力しても追加できます。',
                'Excel の表をコピーして、一括で貼り付けることもできます。カテゴリと領域は、名前を貼り付けると選択されます。',
                'リンクのセルには、1行に1つのURLを入力します。セル内の改行は Alt（⌘）+ Enter です。',
                '「領域」を選択すると、その行を特定の領域（サブプロジェクト）に紐付けできます。',
                '不要になった行はゴミ箱ボタンで削除します。',
              ]}
            />
          </>
        }
      />

      <DeletedToggle deleted={deleted} />
      {alert}
      {error && (
        <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">{error}</div>
      )}

      {loading ? (
        <div className="flex h-[200px] items-center justify-center">
          <Loader2 className="h-8 w-8 animate-spin text-primary" />
        </div>
      ) : (
        <SheetTable
          {...sheet}
          title="一次データ所在"
          hideTitle
          tableId="data-source-locations"
          minWidth="108rem"
          columns={columns}
          sort={{ current: sortKey, dir: sortDir, onToggle: toggleSort }}
          orderKey={`${sortKey}:${sortDir}:${loads}`}
          emptyText={canEdit ? undefined : 'まだ一次データ所在がありません。'}
          confirmDelete={(row) => `一次データ所在「${row.name}」を削除しますか？`}
          footer={(span) => <DeletedRows deleted={deleted} colSpan={span} />}
        />
      )}
    </div>
  );
}
