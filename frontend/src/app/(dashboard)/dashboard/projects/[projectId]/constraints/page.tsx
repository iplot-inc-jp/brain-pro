'use client';

/**
 * 制約条件 管理ページ。
 *
 * ASIS/TOBE 共通の制約条件（守るべき条件）と前提条件（成り立つと仮定する条件）を
 * kind（CONSTRAINT/ASSUMPTION）で区別して CRUD する。既存データ（kind 未設定）は制約扱い。
 * 各制約は領域（SubProject）に紐づけられる（任意）。
 * 作成フォーム + 種別の絞り込み + Excel のように直せる一覧（書いたそばから保存）。
 */

import { BarAdd, BarTabs } from '@/components/ui/page-bar-tools';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useParams } from 'next/navigation';
import { useKeptState } from '@/components/history/page-history';
import { Loader2, } from 'lucide-react';
import { PageHeader } from '@/components/ui/page-header';
import { HowToPanel } from '@/components/ui/how-to-panel';
import { useReadOnly } from '@/components/read-only-context';
import { useKeptFilter } from '@/hooks/use-kept-filter';
import { emptyToNull, putItem, useSheetSave } from '@/hooks/use-sheet-save';
import { FeatureSectionIo } from '@/components/io/FeatureSectionIo';
import { SheetTable, startNewRow, type SheetColumn } from '@/components/ui/sheet-table';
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
import { subProjectOptions } from '@/components/ui/sub-project-picker';
import { textOptions } from '@/lib/pick-options';
import { DeletedRows, DeletedToggle, useDeletedItems } from '@/components/known/deleted-filter';

// カテゴリの候補。これと、もう使っている言葉から選べる。
const CATEGORY_EXAMPLES = ['法令', '社内規定', '技術', '予算'];

export default function ConstraintsPage() {
  const params = useParams();
  const projectId = params.projectId as string;
  const deleted = useDeletedItems(projectId, ['constraint']);
  const { canEdit } = useReadOnly();

  const [constraints, setConstraints] = useState<ConstraintMaster[]>([]);
  const [subProjects, setSubProjects] = useState<SubProjectMaster[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  /** 読み直した回数。読み直したら、絞り込みと並びを当て直す */
  const [loads, setLoads] = useState(0);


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
            title="クリックで 制約 ⇔ 前提条件 を切替"
            aria-label={`種別を切替（現在：${constraintKindMeta[kind].label}）`}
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
        description="ASIS/TOBE 共通の制約条件（守るべき条件）と前提条件（成り立つと仮定する条件）。領域に紐付けできます。"
        help="制約は、法令・社内規定・技術・予算など、設計や業務で必ず守るべき条件です。前提条件は、計画の前提として成り立つと仮定する条件です。各行は領域（サブプロジェクト）に紐付けできます。"
        backHref={`/dashboard/projects/${projectId}`}
        backLabel="プロジェクトへ戻る"
        tabs={
          <BarTabs
            label="種別フィルタ"
            value={kindFilter}
            onChange={setKindFilter}
            items={[
              { value: 'ALL', label: 'すべて', count: constraints.length },
              ...CONSTRAINT_KINDS.map((kind) => ({
                value: kind,
                label: constraintKindMeta[kind].label,
                count: constraints.filter((c) => normalizeConstraintKind(c.kind) === kind).length,
              })),
            ]}
          />
        }
        actions={
          <>
            <BarAdd label="追加" onClick={() => startNewRow('constraints')} />
            <HowToPanel
              steps={[
                '「追加」を押すと、最下部の空き行に移動します。そのまま入力して Enter で追加できます。',
                '一覧は Excel と同様に操作できます。セルを選択して入力すると上書きされ、すぐに保存されます。最下部の空き行に入力しても追加できます。',
                'Excel の表をコピーして、一括で貼り付けることもできます。カテゴリと領域は、名前を貼り付けると選択されます。',
                '「種別」バッジをクリックすると、制約 ⇔ 前提条件 を切り替えられます。',
                '上部のバーの「すべて／制約／前提条件」で絞り込めます。',
                '「領域」を選択すると、その行を特定の領域（サブプロジェクト）に紐付けできます。',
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

      <DeletedToggle deleted={deleted} />
      {alert}
      {error && (
        <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">
          {error}
        </div>
      )}

      {/* 一覧 */}
      {loading ? (
        <div className="flex h-[200px] items-center justify-center">
          <Loader2 className="h-8 w-8 animate-spin text-primary" />
        </div>
      ) : (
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
          footer={(span) => <DeletedRows deleted={deleted} colSpan={span} />}
        />
      )}
    </div>
  );
}
