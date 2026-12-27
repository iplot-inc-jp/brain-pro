'use client';

/**
 * 制約条件 管理ページ。
 *
 * ASIS/TOBE 共通の制約条件（守るべき条件）と前提条件（成り立つと仮定する条件）を
 * kind（CONSTRAINT/ASSUMPTION）で区別して CRUD する。既存データ（kind 未設定）は制約扱い。
 * 各制約は領域（SubProject）に紐づけられる（任意）。
 * 作成フォーム + 種別の絞り込み + Excel のように直せる一覧（書いたそばから保存）。
 */

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useParams } from 'next/navigation';
import { useKeptState } from '@/components/history/page-history';
import { Loader2, Plus } from 'lucide-react';
import { PageHeader } from '@/components/ui/page-header';
import { HowToPanel } from '@/components/ui/how-to-panel';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { EditGate } from '@/components/edit-gate';
import { useReadOnly } from '@/components/read-only-context';
import { useKeptFilter } from '@/hooks/use-kept-filter';
import { emptyToNull, putItem, useSheetSave } from '@/hooks/use-sheet-save';
import { FeatureSectionIo } from '@/components/io/FeatureSectionIo';
import { SheetTable, type SheetColumn } from '@/components/ui/sheet-table';
import { useTableSort } from '@/lib/use-table-sort';
import {
  constraintApi,
  subProjectApi,
  normalizeConstraintKind,
  constraintKindMeta,
  CONSTRAINT_KINDS,
  type ConstraintKind,
  type ConstraintMaster,
  type SubProjectMaster,
} from '@/lib/masters';
import { PickField } from '@/components/ui/pick-field';
import { subProjectOptions } from '@/components/ui/sub-project-picker';
import { textOptions } from '@/lib/pick-options';

// カテゴリの候補。これと、もう使っている言葉から選べる。
const CATEGORY_EXAMPLES = ['法令', '社内規定', '技術', '予算'];

export default function ConstraintsPage() {
  const params = useParams();
  const projectId = params.projectId as string;
  const { canEdit } = useReadOnly();

  const [constraints, setConstraints] = useState<ConstraintMaster[]>([]);
  const [subProjects, setSubProjects] = useState<SubProjectMaster[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  /** 読み直した回数。読み直したら、絞り込みと並びを当て直す */
  const [loads, setLoads] = useState(0);

  // 作成フォーム（title + category + kind）。
  const [newTitle, setNewTitle] = useState('');
  const [newCategory, setNewCategory] = useState('');
  const [newKind, setNewKind] = useState<ConstraintKind>('CONSTRAINT');
  const [creating, setCreating] = useState(false);

  // kind フィルタ（既定は両方表示）。
  const [kindFilter, setKindFilter] = useKeptState<'ALL' | ConstraintKind>('kindFilter', 'ALL');

  const load = useCallback(async () => {
    setError(null);
    try {
      const [cs, sps] = await Promise.all([
        constraintApi.list(projectId),
        subProjectApi.list(projectId),
      ]);
      setConstraints(cs);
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
    const title = newTitle.trim();
    if (!title) return;
    setCreating(true);
    setError(null);
    try {
      await constraintApi.create(projectId, {
        title,
        category: newCategory.trim() || null,
        kind: newKind,
      });
      setNewTitle('');
      setNewCategory('');
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : '作成に失敗しました');
    } finally {
      setCreating(false);
    }
  }, [newTitle, newCategory, newKind, projectId, load]);

  // フィルタ適用後の一覧（既存データ＝kind 未設定は制約扱い）。
  const visibleConstraints = useKeptFilter(
    constraints,
    (c) => kindFilter === 'ALL' || normalizeConstraintKind(c.kind) === kindFilter,
    `${kindFilter}:${loads}`,
  );

  // ヘッダークリックソート（名前は表の列の key。解除時は手動順＝API の並びに戻る）。
  const sortAccessors = useMemo(() => {
    const subProjectNameById = new Map(subProjects.map((sp) => [sp.id, sp.name]));
    return {
      kind: (c: ConstraintMaster) => constraintKindMeta[normalizeConstraintKind(c.kind)].label,
      title: (c: ConstraintMaster) => c.title,
      category: (c: ConstraintMaster) => c.category,
      description: (c: ConstraintMaster) => c.description,
      subProjectId: (c: ConstraintMaster) =>
        c.subProjectId ? (subProjectNameById.get(c.subProjectId) ?? '') : '',
    };
  }, [subProjects]);
  const { sorted: sortedConstraints, sortKey, sortDir, toggleSort } = useTableSort(
    visibleConstraints,
    sortAccessors,
  );

  const categoryWords = [...CATEGORY_EXAMPLES, ...constraints.flatMap((c) => c.category ?? [])];

  const { sheet, alert } = useSheetSave<ConstraintMaster>({
    name: 'constraints',
    items: sortedConstraints,
    toRow: (c) => ({ ...c, kind: normalizeConstraintKind(c.kind) }),
    required: 'title',
    create: (cells) =>
      constraintApi.create(projectId, {
        ...(kindFilter !== 'ALL' && { kind: kindFilter }),
        ...cells,
      } as Parameters<typeof constraintApi.create>[1]),
    update: (id, cells) => constraintApi.update(id, emptyToNull(cells)),
    remove: constraintApi.delete,
    onSaved: (item) => setConstraints((now) => putItem(now, item)),
    onRemoved: (id) => setConstraints((now) => now.filter((c) => c.id !== id)),
  });

  const columns: SheetColumn[] = [
    {
      key: 'kind',
      label: '種別',
      width: '7rem',
      sortable: true,
      required: true,
      choice: { options: CONSTRAINT_KINDS.map((k) => ({ value: k, label: constraintKindMeta[k].label })), aliases: { 前提: 'ASSUMPTION', 制約条件: 'CONSTRAINT' } },
      render: (row) => {
        if (!row.kind) return null;
        const kind = row.kind as ConstraintKind;
        return (
          <button
            type="button"
            disabled={!canEdit}
            onClick={() => sheet.onChange([{ id: row.id, kind: kind === 'CONSTRAINT' ? 'ASSUMPTION' : 'CONSTRAINT' }])}
            title="クリックで 制約 ⇔ 前提条件 を切り替え"
            aria-label={`種別を切り替え（現在：${constraintKindMeta[kind].label}）`}
            className={`inline-flex items-center whitespace-nowrap rounded-full border px-2.5 text-xs font-medium hover:opacity-75 ${constraintKindMeta[kind].badge}`}
          >
            {constraintKindMeta[kind].label}
          </button>
        );
      },
    },
    { key: 'title', label: 'タイトル', width: '32%', sortable: true, required: true, className: 'font-medium', example: '例：個人情報は社外に持ち出さない' },
    { key: 'category', label: 'カテゴリ', width: '9rem', sortable: true, choice: { options: textOptions(categoryWords), allowNew: true, emptyLabel: '（なし）' }, example: '例：法令' },
    { key: 'description', label: '説明', width: '38%', sortable: true, example: '例：補足・根拠など' },
    { key: 'subProjectId', label: '領域', width: '10rem', sortable: true, choice: { options: subProjectOptions(subProjects) } },
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        title="制約条件・前提条件"
        description="ASIS/TOBE 共通の制約条件（守るべき条件）と前提条件（成り立つと仮定する条件）。領域に紐づけられます。"
        help="法令・社内規定・技術・予算など、設計や業務で必ず守るべき条件（制約）と、計画の前提として成り立つと仮定する条件（前提条件）を登録します。各行は領域（サブプロジェクト）に紐づけられます。"
        backHref={`/dashboard/projects/${projectId}`}
        backLabel="プロジェクトへ戻る"
        actions={
          <>
            <HowToPanel
              steps={[
                '上のフォームに種別（制約/前提条件）・タイトル・カテゴリ（任意）を入力して「追加」します。',
                '一覧は Excel と同じように使えます。マスを選んで打つと書き換わり、書いたものはすぐ保存されます。いちばん下の空いている行に書いても増えます。',
                'Excel の表をコピーして、まとめて貼り付けることもできます。カテゴリと領域は、名前を貼り付けると選ばれます。',
                '「種別」バッジをクリックすると、制約 ⇔ 前提条件 を切り替えられます。',
                '上部のタブで「すべて／制約／前提条件」を切り替えて絞り込めます。',
                '「領域」を選ぶと、その行を特定の領域（サブプロジェクト）に紐づけられます。',
                '不要になった行はゴミ箱ボタンで削除します。',
              ]}
            />
            <FeatureSectionIo
              projectId={projectId}
              sectionKey="constraints"
              label="制約・前提"
              canEdit={canEdit}
              onDone={() => void load()}
            />
          </>
        }
      />

      {/* 作成フォーム（kind + title + category）（閲覧専用時は無効化） */}
      <EditGate>
      <Card className="bg-white border-gray-200">
        <CardContent className="flex flex-wrap items-end gap-2 p-4">
          <div className="w-32 space-y-1">
            <label className="block text-[11px] font-medium text-gray-500">種別</label>
            <select
              value={newKind}
              onChange={(e) => setNewKind(e.target.value as ConstraintKind)}
              className="w-full rounded-md border border-gray-300 bg-white px-2.5 py-1.5 text-sm focus:border-primary focus:outline-none focus:ring-1 focus:ring-primary"
              aria-label="種別"
            >
              {CONSTRAINT_KINDS.map((k) => (
                <option key={k} value={k}>
                  {constraintKindMeta[k].label}
                </option>
              ))}
            </select>
          </div>
          <div className="flex-1 min-w-[200px] space-y-1">
            <label className="block text-[11px] font-medium text-gray-500">
              タイトル<span className="ml-1 text-rose-500">*</span>
            </label>
            <input
              value={newTitle}
              onChange={(e) => setNewTitle(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.nativeEvent.isComposing) void handleCreate();
              }}
              placeholder="制約条件（例：個人情報は社外に持ち出さない）"
              className="w-full rounded-md border border-gray-300 px-2.5 py-1.5 text-sm focus:border-primary focus:outline-none focus:ring-1 focus:ring-primary"
            />
          </div>
          <div className="w-44 space-y-1">
            <label className="block text-[11px] font-medium text-gray-500">
              カテゴリ
            </label>
              <PickField
                label="新しい制約のカテゴリ"
                options={textOptions(categoryWords)}
                value={newCategory}
                onChange={setNewCategory}
                emptyLabel="（なし）"
                allowNew
              />
          </div>
          <Button
            size="sm"
            onClick={() => void handleCreate()}
            disabled={creating || !newTitle.trim()}
          >
            {creating ? (
              <Loader2 className="mr-1 h-4 w-4 animate-spin" />
            ) : (
              <Plus className="mr-1 h-4 w-4" />
            )}
            追加
          </Button>
        </CardContent>
      </Card>
      </EditGate>

      {alert}
      {error && (
        <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">
          {error}
        </div>
      )}

      {/* kind フィルタタブ（既定は両方表示） */}
      <div className="flex items-center gap-1" role="tablist" aria-label="種別フィルタ">
        {(
          [
            { value: 'ALL', label: 'すべて' },
            { value: 'CONSTRAINT', label: constraintKindMeta.CONSTRAINT.label },
            { value: 'ASSUMPTION', label: constraintKindMeta.ASSUMPTION.label },
          ] as const
        ).map((tab) => (
          <button
            key={tab.value}
            type="button"
            role="tab"
            aria-selected={kindFilter === tab.value}
            onClick={() => setKindFilter(tab.value)}
            className={`rounded-md px-3 py-1.5 text-sm font-medium transition-colors ${
              kindFilter === tab.value
                ? 'bg-primary text-white'
                : 'bg-white text-gray-600 border border-gray-200 hover:bg-gray-50'
            }`}
          >
            {tab.label}
            <span className="ml-1.5 text-xs opacity-70">
              {tab.value === 'ALL'
                ? constraints.length
                : constraints.filter((c) => normalizeConstraintKind(c.kind) === tab.value).length}
            </span>
          </button>
        ))}
      </div>

      {/* 一覧 */}
      {loading ? (
        <div className="flex h-[200px] items-center justify-center">
          <Loader2 className="h-8 w-8 animate-spin text-primary" />
        </div>
      ) : (
        <Card className="bg-white border-gray-200">
          <CardContent className="p-3">
            <SheetTable
              {...sheet}
              title="制約条件・前提条件"
              hideTitle
              tableId="constraints"
              minWidth="60rem"
              columns={columns}
              sort={{ current: sortKey, dir: sortDir, onToggle: toggleSort }}
              orderKey={`${sortKey}:${sortDir}:${kindFilter}:${loads}`}
              emptyText={
                constraints.length > 0
                  ? 'この種別の行はありません。'
                  : canEdit ? undefined : 'まだ制約条件・前提条件がありません。'
              }
              confirmDelete={(row) => `制約条件「${row.title}」を削除しますか？`}
            />
          </CardContent>
        </Card>
      )}
    </div>
  );
}
