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

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useParams } from 'next/navigation';
import { Loader2, Plus } from 'lucide-react';
import { PageHeader } from '@/components/ui/page-header';
import { HowToPanel } from '@/components/ui/how-to-panel';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { EditGate } from '@/components/edit-gate';
import { useReadOnly } from '@/components/read-only-context';
import { SheetTable, type SheetColumn } from '@/components/ui/sheet-table';
import { useTableSort } from '@/lib/use-table-sort';
import {
  dataSourceLocationApi,
  subProjectApi,
  type DataSourceLocationMaster,
  type SubProjectMaster,
} from '@/lib/masters';
import { PickField } from '@/components/ui/pick-field';
import { subProjectOptions } from '@/components/ui/sub-project-picker';
import { textOptions } from '@/lib/pick-options';
import { ApprovalStatusView } from '@/components/ui/approval-status';
import { emptyToNull, putItem, useSheetSave } from '@/hooks/use-sheet-save';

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
  const { canEdit } = useReadOnly();

  const [locations, setLocations] = useState<DataSourceLocationMaster[]>([]);
  const [subProjects, setSubProjects] = useState<SubProjectMaster[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  /** 読み直した回数。読み直したら、並びを当て直す */
  const [loads, setLoads] = useState(0);
  const [approvingId, setApprovingId] = useState<string | null>(null);

  // 作成フォーム（name + category）。それ以外の項目は作成後に各行で編集する。
  const [newName, setNewName] = useState('');
  const [newCategory, setNewCategory] = useState('');
  const [creating, setCreating] = useState(false);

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
      setError(e instanceof Error ? e.message : '読み込みに失敗しました');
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

  const handleCreate = useCallback(async () => {
    const name = newName.trim();
    if (!name) return;
    setCreating(true);
    setError(null);
    try {
      await dataSourceLocationApi.create(projectId, {
        name,
        category: newCategory.trim() || null,
      });
      setNewName('');
      setNewCategory('');
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : '作成に失敗しました');
    } finally {
      setCreating(false);
    }
  }, [newName, newCategory, projectId, load]);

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
    { key: 'visibility', label: '誰が見られるか', width: '10rem', sortable: true, example: '例：PJメンバー全員' },
    { key: 'freshnessNote', label: '鮮度・注意点', width: '11rem', example: '例：週次更新' },
    { key: 'links', label: '元の情報リソース（リンク）', width: '14rem', className: 'break-all', help: '1行に1つのURLを書きます。マスの中の改行は Alt（⌘）+ Enter です。' },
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
        description="まだ構造化・取り込みされていない生データの置き場（Box・共有ドライブ・個人マイドライブ・Chatスペース等）の登録簿。"
        help="実際にファイルを取り込む機能ではありません。「どこに何があり、誰が見られるか」を横断的に記録するための登録簿です。実際の取り込みは「取り込みバッチ」から行えます。"
        backHref={`/dashboard/projects/${projectId}`}
        backLabel="プロジェクトへ戻る"
        actions={
          <HowToPanel
            steps={[
              '上のフォームに置き場の名前・カテゴリ（任意）を入力して「追加」します。',
              '一覧は Excel と同じように使えます。マスを選んで打つと書き換わり、書いたものはすぐ保存されます。いちばん下の空いている行に書いても増えます。',
              'Excel の表をコピーして、まとめて貼り付けることもできます。カテゴリと領域は、名前を貼り付けると選ばれます。',
              'リンクのマスには、1行に1つのURLを書きます。マスの中の改行は Alt（⌘）+ Enter です。',
              '「領域」を選ぶと、その行を特定の領域（サブプロジェクト）に紐づけられます。',
              '不要になった行はゴミ箱ボタンで削除します。',
            ]}
          />
        }
      />

      <EditGate>
        <Card className="bg-white border-gray-200">
          <CardContent className="flex flex-wrap items-end gap-2 p-4">
            <div className="flex-1 min-w-[220px] space-y-1">
              <label className="block text-[11px] font-medium text-gray-500">
                置き場の名前<span className="ml-1 text-rose-500">*</span>
              </label>
              <input
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') void handleCreate();
                }}
                placeholder="例：Box（社外共有）、永井マイドライブ"
                className="w-full rounded-md border border-gray-300 px-2.5 py-1.5 text-sm focus:border-primary focus:outline-none focus:ring-1 focus:ring-primary"
              />
            </div>
            <div className="w-44 space-y-1">
              <label className="block text-[11px] font-medium text-gray-500">カテゴリ</label>
              <PickField
                label="新しい置き場のカテゴリ"
                options={textOptions(categoryWords)}
                value={newCategory}
                onChange={setNewCategory}
                emptyLabel="（なし）"
                allowNew
              />
            </div>
            <Button size="sm" onClick={() => void handleCreate()} disabled={creating || !newName.trim()}>
              {creating ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : <Plus className="mr-1 h-4 w-4" />}
              追加
            </Button>
          </CardContent>
        </Card>
      </EditGate>

      {alert}
      {error && (
        <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">{error}</div>
      )}

      {loading ? (
        <div className="flex h-[200px] items-center justify-center">
          <Loader2 className="h-8 w-8 animate-spin text-primary" />
        </div>
      ) : (
        <Card className="bg-white border-gray-200">
          <CardContent className="p-3">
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
            />
          </CardContent>
        </Card>
      )}
    </div>
  );
}
