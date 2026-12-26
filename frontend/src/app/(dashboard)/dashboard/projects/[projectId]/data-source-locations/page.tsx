'use client';

/**
 * 一次データ所在 管理ページ。
 *
 * まだ構造化・取り込みされていない生データの置き場（Box・共有ドライブ・個人マイドライブ・
 * Chatスペース等）の登録簿。「実際に取り込む」ことは目的にせず、
 * 「どこに何があり、誰が見られるか」を横断的に示す。
 * 一覧（ヘッダークリックソート）+ 作成フォーム + 各行インライン編集（onBlur 保存）+ 削除。
 * 作法は constraints ページに合わせる。
 */

import { ResizableTable } from '@/components/ui/resizable-table';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useParams } from 'next/navigation';
import { Loader2, Plus, Trash2, MapPin } from 'lucide-react';
import { PageHeader } from '@/components/ui/page-header';
import { HowToPanel } from '@/components/ui/how-to-panel';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { EditGate } from '@/components/edit-gate';
import { useReadOnly } from '@/components/read-only-context';
import { SortableTh } from '@/components/ui/sortable-th';
import { useTableSort } from '@/lib/use-table-sort';
import {
  dataSourceLocationApi,
  subProjectApi,
  type DataSourceLocationMaster,
  type SubProjectMaster,
} from '@/lib/masters';
import { SubProjectPicker } from '@/components/ui/sub-project-picker';
import { ApprovalStatusView } from '@/components/ui/approval-status';
import { useSyncedDraft } from '@/hooks/use-synced-draft';

const CATEGORY_EXAMPLES = ['共有ドライブ', '個人マイドライブ', 'Chat', '議事録', 'Box'];

/** textarea の複数行テキスト ⇔ URL配列 の変換（前後空白除去・空行除去）。 */
function linksToText(links: string[]): string {
  return links.join('\n');
}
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
      subProject: (l: DataSourceLocationMaster) =>
        l.subProjectId ? (subProjectNameById.get(l.subProjectId) ?? '') : '',
      approval: (l: DataSourceLocationMaster) => (l.approvalStatus === 'APPROVED' ? 1 : 0),
    };
  }, [subProjects]);
  const { sorted: sortedLocations, sortKey, sortDir, toggleSort } = useTableSort(
    locations,
    sortAccessors,
  );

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
              '各行のカテゴリ・パス／URL・説明・誰が見られるか・鮮度の注意点・リンクはその場で編集でき、入力欄から離れると自動保存されます。',
              'リンク欄は1行に1つのURLを入力すると、複数のリンクをまとめて登録できます。',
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
              <input
                list="data-source-category-options"
                value={newCategory}
                onChange={(e) => setNewCategory(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') void handleCreate();
                }}
                placeholder="例：共有ドライブ／Chat"
                className="w-full rounded-md border border-gray-300 px-2.5 py-1.5 text-sm focus:border-primary focus:outline-none focus:ring-1 focus:ring-primary"
              />
            </div>
            <Button size="sm" onClick={() => void handleCreate()} disabled={creating || !newName.trim()}>
              {creating ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : <Plus className="mr-1 h-4 w-4" />}
              追加
            </Button>
          </CardContent>
        </Card>
      </EditGate>

      <datalist id="data-source-category-options">
        {CATEGORY_EXAMPLES.map((c) => (
          <option key={c} value={c} />
        ))}
      </datalist>

      {error && (
        <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">{error}</div>
      )}

      {loading ? (
        <div className="flex h-[200px] items-center justify-center">
          <Loader2 className="h-8 w-8 animate-spin text-primary" />
        </div>
      ) : (
        <EditGate dim={false}>
          <Card className="bg-white border-gray-200">
            <CardContent className="p-0">
              <div className="overflow-x-auto">
                <ResizableTable tableId="data-source-locations" className="w-full border-collapse text-sm">
                  <thead>
                    <tr className="border-b border-gray-200 bg-gray-50">
                      <th className="w-10 px-2 py-2 text-left text-xs font-medium text-gray-400">#</th>
                      <SortableTh label="名前" sortKey="name" current={sortKey} dir={sortDir} onToggle={toggleSort} className="min-w-[180px] text-left text-xs font-semibold text-gray-600" />
                      <SortableTh label="カテゴリ" sortKey="category" current={sortKey} dir={sortDir} onToggle={toggleSort} className="min-w-[130px] text-left text-xs font-semibold text-gray-600" />
                      <SortableTh label="パス・URL" sortKey="path" current={sortKey} dir={sortDir} onToggle={toggleSort} className="min-w-[180px] text-left text-xs font-semibold text-gray-600" />
                      <th className="min-w-[220px] px-3 py-2 text-left text-xs font-semibold text-gray-600">説明</th>
                      <SortableTh label="誰が見られるか" sortKey="visibility" current={sortKey} dir={sortDir} onToggle={toggleSort} className="min-w-[140px] text-left text-xs font-semibold text-gray-600" />
                      <th className="min-w-[200px] px-3 py-2 text-left text-xs font-semibold text-gray-600">鮮度・注意点</th>
                      <th className="min-w-[180px] px-3 py-2 text-left text-xs font-semibold text-gray-600">元の情報リソース（リンク）</th>
                      <SortableTh label="領域" sortKey="subProject" current={sortKey} dir={sortDir} onToggle={toggleSort} className="min-w-[170px] text-left text-xs font-semibold text-gray-600" />
                      <SortableTh label="承認状態" sortKey="approval" current={sortKey} dir={sortDir} onToggle={toggleSort} className="min-w-[170px] text-left text-xs font-semibold text-gray-600" />
                      <th className="w-12 px-2 py-2" aria-label="操作" />
                    </tr>
                  </thead>
                  <tbody>
                    {sortedLocations.map((l, i) => (
                      <LocationRow
                        key={l.id}
                        index={i + 1}
                        location={l}
                        subProjects={subProjects}
                        onChanged={load}
                        onError={setError}
                      />
                    ))}
                    {locations.length === 0 && (
                      <tr>
                        <td colSpan={11} className="px-4 py-10 text-center text-sm text-gray-400">
                          まだ一次データ所在がありません。上のフォームから追加してください。
                        </td>
                      </tr>
                    )}
                  </tbody>
                </ResizableTable>
              </div>
            </CardContent>
          </Card>
        </EditGate>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// 1行（インライン編集 + onBlur 保存 + 削除）
// ---------------------------------------------------------------------------

function LocationRow({
  index,
  location,
  subProjects,
  onChanged,
  onError,
}: {
  index: number;
  location: DataSourceLocationMaster;
  subProjects: SubProjectMaster[];
  onChanged: () => Promise<void> | void;
  onError: (msg: string | null) => void;
}) {
  // 再読込されると最新値に追従する（入力中の欄はそのまま残す）
  const [name, setName] = useSyncedDraft(location.name);
  const [category, setCategory] = useSyncedDraft(location.category ?? '');
  const [path, setPath] = useSyncedDraft(location.path ?? '');
  const [description, setDescription] = useSyncedDraft(location.description ?? '');
  const [visibility, setVisibility] = useSyncedDraft(location.visibility ?? '');
  const [freshnessNote, setFreshnessNote] = useSyncedDraft(location.freshnessNote ?? '');
  const [linksText, setLinksText] = useSyncedDraft(linksToText(location.sourceLinks));
  const [busy, setBusy] = useState(false);
  const [approving, setApproving] = useState(false);
  const { canEdit } = useReadOnly();

  const saveField = useCallback(
    async (patch: Record<string, unknown>) => {
      setBusy(true);
      onError(null);
      try {
        await dataSourceLocationApi.update(location.id, patch);
        await onChanged();
      } catch (e) {
        onError(e instanceof Error ? e.message : '保存に失敗しました');
      } finally {
        setBusy(false);
      }
    },
    [location.id, onChanged, onError],
  );

  const saveText = useCallback(
    (key: 'name' | 'category' | 'path' | 'description' | 'visibility' | 'freshnessNote', raw: string, current: string) => {
      const value = raw.trim();
      if (key === 'name') {
        if (!value || value === location.name) {
          setName(location.name);
          return;
        }
        void saveField({ name: value });
        return;
      }
      if (value === current) return;
      void saveField({ [key]: value === '' ? null : value });
    },
    [location.name, saveField, setName],
  );

  const saveLinks = useCallback(
    (raw: string) => {
      const next = textToLinks(raw);
      const current = location.sourceLinks;
      if (next.length === current.length && next.every((v, i) => v === current[i])) return;
      void saveField({ sourceLinks: next });
    },
    [location.sourceLinks, saveField],
  );

  const saveSubProject = useCallback(
    (value: string) => {
      const next = value === '' ? null : value;
      if (next === location.subProjectId) return;
      void saveField({ subProjectId: next });
    },
    [location.subProjectId, saveField],
  );

  const handleDelete = useCallback(async () => {
    if (!confirm(`一次データ所在「${location.name}」を削除しますか？`)) return;
    setBusy(true);
    onError(null);
    try {
      await dataSourceLocationApi.delete(location.id);
      await onChanged();
    } catch (e) {
      onError(e instanceof Error ? e.message : '削除に失敗しました');
    } finally {
      setBusy(false);
    }
  }, [location.id, location.name, onChanged, onError]);

  const handleApprove = useCallback(async () => {
    setApproving(true);
    onError(null);
    try {
      await dataSourceLocationApi.approve(location.id);
      await onChanged();
    } catch (e) {
      onError(e instanceof Error ? e.message : '承認に失敗しました');
    } finally {
      setApproving(false);
    }
  }, [location.id, onChanged, onError]);

  const cellInput =
    'w-full rounded-md border border-transparent bg-transparent px-2 py-1 text-sm text-gray-800 hover:border-gray-200 focus:border-primary focus:bg-white focus:outline-none focus:ring-1 focus:ring-primary';

  return (
    <tr className="border-b border-gray-100 align-top hover:bg-blue-50/30">
      <td className="px-2 py-2 text-xs text-gray-400">
        <span className="inline-flex items-center gap-1">
          {busy ? <Loader2 className="h-3 w-3 animate-spin text-primary" /> : <MapPin className="h-3 w-3 text-gray-300" />}
          {index}
        </span>
      </td>
      <td className="px-3 py-2">
        <input
          value={name}
          onChange={(e) => setName(e.target.value)}
          onBlur={(e) => saveText('name', e.target.value, location.name)}
          placeholder="置き場の名前"
          className={`${cellInput} font-medium text-[#050f3e]`}
        />
      </td>
      <td className="px-3 py-2">
        <input
          list="data-source-category-options"
          value={category}
          onChange={(e) => setCategory(e.target.value)}
          onBlur={(e) => saveText('category', e.target.value, location.category ?? '')}
          placeholder="共有ドライブ／Chat等"
          className={cellInput}
        />
      </td>
      <td className="px-3 py-2">
        <input
          value={path}
          onChange={(e) => setPath(e.target.value)}
          onBlur={(e) => saveText('path', e.target.value, location.path ?? '')}
          placeholder="パス・URL"
          className={cellInput}
        />
      </td>
      <td className="px-3 py-2">
        <textarea
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          onBlur={(e) => saveText('description', e.target.value, location.description ?? '')}
          rows={1}
          placeholder="中身の説明"
          className={`${cellInput} resize-y`}
        />
      </td>
      <td className="px-3 py-2">
        <input
          value={visibility}
          onChange={(e) => setVisibility(e.target.value)}
          onBlur={(e) => saveText('visibility', e.target.value, location.visibility ?? '')}
          placeholder="例：PJメンバー全員"
          className={cellInput}
        />
      </td>
      <td className="px-3 py-2">
        <input
          value={freshnessNote}
          onChange={(e) => setFreshnessNote(e.target.value)}
          onBlur={(e) => saveText('freshnessNote', e.target.value, location.freshnessNote ?? '')}
          placeholder="例：週次更新"
          className={cellInput}
        />
      </td>
      <td className="px-3 py-2">
        <textarea
          value={linksText}
          onChange={(e) => setLinksText(e.target.value)}
          onBlur={(e) => saveLinks(e.target.value)}
          rows={1}
          placeholder="1行に1つURL"
          className={`${cellInput} resize-y font-mono text-xs`}
        />
      </td>
      <td className="px-3 py-2">
        <SubProjectPicker
          subProjects={subProjects}
          value={location.subProjectId ?? ''}
          onChange={(v) => saveSubProject(v)}
          placeholder="領域を選択"
        />
      </td>
      <td className="px-3 py-2">
        <ApprovalStatusView
          status={location.approvalStatus}
          approvedAt={location.approvedAt}
          approvedByEmail={location.approvedByEmail}
          updatedAt={location.updatedAt}
          onApprove={() => void handleApprove()}
          busy={approving}
          canEdit={canEdit}
        />
      </td>
      <td className="px-2 py-2 text-center">
        <button
          type="button"
          onClick={() => void handleDelete()}
          disabled={busy}
          className="rounded-md p-1.5 text-gray-400 transition-colors hover:bg-red-50 hover:text-red-600 disabled:opacity-40"
          title="この一次データ所在を削除"
          aria-label="この一次データ所在を削除"
        >
          <Trash2 className="h-4 w-4" />
        </button>
      </td>
    </tr>
  );
}
