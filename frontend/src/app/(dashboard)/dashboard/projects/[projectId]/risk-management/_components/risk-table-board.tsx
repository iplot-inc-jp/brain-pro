'use client';

/**
 * リスクマネジメントの本体。
 *
 * 上から「自動の点検」（1行。押すと開く）「いま見るもの」「一覧」。一覧は大きいものから並べる。
 * 検索と絞り込みは画面の上の帯に置く。「大きさの分布」は「くわしく絞り込む」の中。
 * 見つけ方は3つ（自動の点検・AI での洗い出し・質問に答える）。どれも、選んだものだけを登録する。
 * 自分で書くときは、画面の右上のボタンか、一覧のいちばん上の行から。
 */

import { cn } from '@/lib/utils';
import * as Popover from '@radix-ui/react-popover';
import { BAR_FIELD, BarFilter, BarSearch, BarTools } from '@/components/ui/page-bar-tools';
import { ResizableTable } from '@/components/ui/resizable-table';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { AlertTriangle, CalendarClock, CheckCircle2, FilterX, ListChecks, Loader2, Plus, Sparkles, Trash2 } from 'lucide-react';
import { useReadOnly } from '@/components/read-only-context';
import { RiskFillDialog } from '@/components/risks/risk-fill-dialog';
import { RiskQuestionDialog } from '@/components/risks/risk-question-dialog';
import { RiskReviewDialog } from '@/components/risks/risk-review-dialog';
import { RiskSize } from '@/components/risks/risk-size';
import { RiskSuggestDialog } from '@/components/risks/risk-suggest-dialog';
import { PickField, type PickOption } from '@/components/ui/pick-field';
import { SortableTh } from '@/components/ui/sortable-th';
import { SubProjectPicker, collectSubProjectDescendants } from '@/components/ui/sub-project-picker';
import { namedOptions, stakeholderOptions } from '@/lib/pick-options';
import { riskAttention, deadlineSortValue, deadlineUrgency, hasBlank, needsReview, riskPlan, type RiskAttention } from '@/lib/risk-view';
import {
  RISK_LIFECYCLES,
  RISK_TYPES,
  countHeatmapCells,
  createRisk,
  deleteRisk,
  lifecycleMeta,
  normalizeRiskType,
  pickScore,
  riskLifecycle,
  riskLifecycleMeta,
  riskScore,
  updateRisk,
  type Risk,
  type RiskInput,
} from '@/lib/risks';
import { tasksApi } from '@/lib/tasks';
import { useTableSort } from '@/lib/use-table-sort';
import { DeletedList, DeletedRows, DeletedToggle, useDeletedItems } from '@/components/known/deleted-filter';
import { RiskAddRow } from './risk-add-row';
import { RiskCategoryManager } from './risk-category-manager';
import { RiskEditDialog } from './risk-edit-dialog';
import { RiskHeatmap } from './risk-heatmap';
import { RiskSignsPanel } from './risk-signs-panel';
import { useRiskBoardData } from './use-risk-board-data';

/** 絞り込みの「まだ決めていない」 */
const NONE = '__none__';

const NO_FILTER = {
  word: '', lifecycle: '', category: '', type: '', riskType: '', subProject: '', owner: '',
  attention: null as RiskAttention['key'] | null,
  cell: null as { p: number; i: number } | null,
};

export function RiskTableBoard({
  projectId,
  editing,
  setEditing,
}: {
  projectId: string;
  /** 開いているリスクの id。新しく書くときは 'new'（画面の右上のボタンからも開く） */
  editing: string | 'new' | null;
  setEditing: (id: string | 'new' | null) => void;
}) {
  const { canEdit } = useReadOnly();
  const data = useRiskBoardData(projectId);
  const { risks, categories, subProjects, stakeholders, meetings, tasks, reload } = data;

  const [filter, setFilter] = useState(NO_FILTER);
  const deleted = useDeletedItems(projectId, ['risk'], { reload });
  const [open, setOpen] = useState<'suggest' | 'question' | 'fill' | 'review' | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  /** 一覧の行から書いたばかりのもの。並べ替えや絞り込みをするまで、いちばん上に出す */
  const [added, setAdded] = useState<string[]>([]);

  const attention = useMemo(() => riskAttention(risks), [risks]);
  const blanks = useMemo(() => risks.filter(hasBlank), [risks]);
  const toReview = useMemo(() => risks.filter((r) => needsReview(r)), [risks]);
  const categoryName = useMemo(() => new Map(categories.map((c) => [c.id, c.name])), [categories]);
  const subProjectName = useMemo(() => new Map(subProjects.map((s) => [s.id, s.name])), [subProjects]);
  const personName = useMemo(() => new Map(stakeholders.map((s) => [s.id, s.name])), [stakeholders]);

  // 分布の表は、マスの絞り込みだけを外した集合から数える（押したあとも、ほかのマスを選べるように）。
  const beforeCell = useMemo(() => {
    const word = filter.word.trim().toLowerCase();
    const ids = filter.attention && new Set(attention.find((a) => a.key === filter.attention)?.ids);
    const areas = filter.subProject && filter.subProject !== NONE
      ? collectSubProjectDescendants(filter.subProject, subProjects)
      : null;
    const matches = (chosen: string, value: string | null | undefined) =>
      !chosen || (chosen === NONE ? !value : value === chosen);
    return risks.filter(
      (r) =>
        (!ids || ids.has(r.id)) &&
        (!word ||
          [r.code, r.event, riskPlan(r), r.note, r.owner, personName.get(r.ownerStakeholderId ?? '')]
            .some((text) => (text ?? '').toLowerCase().includes(word))) &&
        matches(filter.lifecycle, riskLifecycle(r)) &&
        matches(filter.category, r.categoryId) &&
        matches(filter.type, r.type?.trim()) &&
        matches(filter.riskType, normalizeRiskType(r.riskType)) &&
        matches(filter.owner, r.ownerStakeholderId) &&
        (areas ? !!r.subProjectId && areas.has(r.subProjectId) : matches(filter.subProject, r.subProjectId)),
    );
  }, [risks, filter, attention, subProjects, personName]);
  const visible = useMemo(
    () =>
      beforeCell.filter(
        (r) =>
          !filter.cell ||
          (normalizeRiskType(r.riskType) === 'THREAT' &&
            pickScore(r.probabilityScore) === filter.cell.p &&
            pickScore(r.impactScore) === filter.cell.i),
      ),
    [beforeCell, filter.cell],
  );
  const heatCounts = useMemo(() => countHeatmapCells(beforeCell), [beforeCell]);

  const accessors = useMemo(
    () => ({
      size: (r: Risk) => riskScore(r.probabilityScore, r.impactScore),
      event: (r: Risk) => r.event?.trim(),
      plan: riskPlan,
      owner: (r: Risk) => personName.get(r.ownerStakeholderId ?? '') ?? r.owner?.trim(),
      deadline: (r: Risk) => deadlineSortValue(r.deadline),
      lifecycle: (r: Risk) => (RISK_LIFECYCLES as string[]).indexOf(riskLifecycle(r)),
    }),
    [personName],
  );
  const { sorted, sortKey, sortDir, toggleSort } = useTableSort(visible, accessors, { key: 'size', dir: 'desc' });

  useEffect(() => setAdded([]), [filter, sortKey, sortDir]);
  const listed = [...added.flatMap((id) => risks.find((r) => r.id === id) ?? []), ...sorted.filter((r) => !added.includes(r.id))];

  const editingRisk = risks.find((r) => r.id === editing) ?? null;

  const ownerName = (r: Risk) => personName.get(r.ownerStakeholderId ?? '') ?? r.owner?.trim();
  const registered = (count: number) => {
    setNotice(`${count}件を登録しました。担当と期限を確認してください。`);
    void reload();
  };
  const save = async (input: RiskInput) => {
    if (editingRisk) await updateRisk(editingRisk.id, input);
    else await createRisk(projectId, { ...input, order: risks.length });
    await reload();
    setEditing(null);
  };
  const addRow = async (input: RiskInput) => {
    const risk = await createRisk(projectId, { ...input, order: risks.length });
    data.setRisks((prev) => [...prev, risk]);
    setAdded((prev) => [risk.id, ...prev]);
  };
  const createTask = async (input: RiskInput) => {
    if (!editingRisk) return;
    // 保存していない内容からタスクを作ると、やめたときに中身がずれる。先にリスクを保存する。
    const saved = await updateRisk(editingRisk.id, input);
    data.setRisks((prev) => prev.map((r) => (r.id === saved.id ? saved : r)));
    const name = Array.from(saved.event?.trim() || saved.code?.trim() || 'リスク');
    const task = await tasksApi.create(projectId, {
      title: `[リスク対応] ${name.slice(0, 60).join('')}${name.length > 60 ? '…' : ''}`,
      riskId: saved.id,
      description: saved.responsePlan?.trim() || null,
    });
    data.setTasks((prev) => [...prev, task]);
  };
  const remove = async (risk: Risk) => {
    if (!confirm(`「${risk.event?.trim() || 'このリスク'}」を削除しますか？`)) return;
    setError(null);
    data.setRisks((prev) => prev.filter((r) => r.id !== risk.id));
    try {
      await deleteRisk(risk.id);
    } catch (e) {
      setError(e instanceof Error ? e.message : '削除に失敗しました');
      await reload();
    }
  };

  if (data.loading) {
    return (
      <div className="flex h-60 items-center justify-center" role="status">
        <Loader2 className="h-8 w-8 animate-spin text-primary" />
        <span className="sr-only">読込中</span>
      </div>
    );
  }

  const suggestButton = canEdit && (
    <button
      type="button"
      onClick={() => setOpen('suggest')}
      className="inline-flex h-8 items-center gap-1.5 rounded-md bg-primary px-2.5 text-xs font-medium text-white hover:opacity-90"
    >
      <Sparkles className="h-4 w-4" />
      AIで抽出
    </button>
  );
  const questionButton = canEdit && (
    <button
      type="button"
      onClick={() => setOpen('question')}
      className="inline-flex h-8 items-center gap-1.5 rounded-md border border-gray-300 bg-white px-2.5 text-xs font-medium text-gray-700 hover:bg-gray-50"
    >
      <ListChecks className="h-4 w-4" />
      質問から抽出
    </button>
  );
  /** 「空欄を埋める」「見直す」の案内。0件なら出さない */
  const nudge = (rows: readonly Risk[], text: string, action: string, target: 'fill' | 'review') =>
    canEdit &&
    rows.length > 0 && (
      <button
        type="button"
        title={text}
        onClick={() => setOpen(target)}
        className="rounded-full border border-blue-300 bg-blue-50 px-2.5 py-1 text-xs font-medium text-blue-800 hover:bg-blue-100"
      >
        {action}（{rows.length}件）
      </button>
    );
  const failed = data.error ?? error;
  /** 帯の「くわしく絞り込む」の中で選んでいる数 */
  const detailed = [filter.category, filter.owner, filter.subProject, filter.type, filter.riskType, filter.cell].filter(Boolean).length;
  const filtered = JSON.stringify(filter) !== JSON.stringify(NO_FILTER);
  const pick = (
    key: 'lifecycle' | 'type' | 'riskType',
    label: string,
    options: { value: string; label: string }[],
    none?: string,
  ) => (
    <label className="block text-xs text-gray-500">
      {label}
      <select
        value={filter[key]}
        onChange={(e) => setFilter({ ...filter, [key]: e.target.value })}
        className={`mt-0.5 block h-9 max-w-[14rem] rounded-md border px-2 text-sm ${
          filter[key] ? 'border-blue-300 bg-blue-50 text-blue-800' : 'border-gray-300 bg-white text-gray-700'
        }`}
      >
        <option value="">すべて</option>
        {none && <option value={NONE}>{none}</option>}
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </label>
  );
  /** プロジェクトの資料から選ぶ絞り込み。検索できる */
  const search = (key: 'category' | 'owner', label: string, options: PickOption[], none: string) => (
    <label className="block text-xs text-gray-500">
      {label}
      <PickField
        label={label}
        options={[{ value: NONE, label: none }, ...options]}
        value={filter[key]}
        onChange={(value) => setFilter({ ...filter, [key]: value })}
        emptyLabel="すべて"
        className={`mt-0.5 h-9 w-auto max-w-[14rem] ${filter[key] ? 'border-blue-300 bg-blue-50 text-blue-800' : ''}`}
      />
    </label>
  );

  return (
    <div className="space-y-3">
      {notice && (
        <p role="status" className="flex items-center gap-2 rounded-md border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800">
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          {notice}
        </p>
      )}
      {failed && (
        <p role="alert" className="rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-700">
          {failed}
        </p>
      )}

      {!data.error && (
        <RiskSignsPanel projectId={projectId} risks={risks} canEdit={canEdit} onRegistered={reload} onOpen={setEditing} />
      )}

      {risks.length === 0 ? (
        !data.error && (
          <div className="rounded-lg border border-gray-200 bg-white px-6 py-12 text-center">
            <p className="text-base font-semibold text-[#050f3e]">まだリスクがありません</p>
            <p className="mx-auto mt-2 max-w-xl text-sm leading-6 text-gray-600">
              リスクは「発生しうる事象」です。登録済みの背景・目的、確認事項、タスクなどから、AI が候補と根拠を提示します。記録が少ないときは、質問への回答から抽出できます。
            </p>
            <div className="mt-5 flex flex-wrap justify-center gap-2">
              {suggestButton}
              {questionButton}
              {canEdit && (
                <button
                  type="button"
                  onClick={() => setEditing('new')}
                  className="inline-flex items-center gap-1.5 rounded-md border border-gray-300 bg-white px-3 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50"
                >
                  <Plus className="h-4 w-4" />
                  手動で追加
                </button>
              )}
            </div>
          </div>
        )
      ) : (
        <>
          <BarTools>
            <BarSearch label="キーワードで検索" value={filter.word} onChange={(word) => setFilter({ ...filter, word })} placeholder="内容・対応策・担当" />
            <BarFilter
              label="状態"
              value={filter.lifecycle}
              onChange={(lifecycle) => setFilter({ ...filter, lifecycle })}
              items={[{ value: '', label: 'すべて' }, ...RISK_LIFECYCLES.map((v) => ({ value: v as string, label: riskLifecycleMeta[v].label }))]}
            />
            <Popover.Root>
              <Popover.Trigger asChild>
                <button type="button" className={cn(BAR_FIELD, 'hover:bg-gray-50', detailed > 0 && 'border-blue-300 bg-blue-50 text-blue-800')}>
                  詳細条件{detailed > 0 && `（${detailed}）`}
                </button>
              </Popover.Trigger>
              <Popover.Portal>
                <Popover.Content align="start" sideOffset={6} collisionPadding={8} className="z-50 grid max-h-[80vh] w-[min(40rem,calc(100vw-1rem))] items-start gap-4 overflow-y-auto rounded-lg border border-gray-200 bg-white p-3 shadow-xl sm:grid-cols-2">
                  <div className="space-y-3">
                    {search('category', '種別', namedOptions(categories), '（未分類）')}
                    {search('owner', '担当', stakeholderOptions(stakeholders), '（未設定）')}
                    <label className="block text-xs text-gray-500">
                      領域（親を選択すると、その下も含む）
                      <SubProjectPicker
                        subProjects={subProjects}
                        value={filter.subProject}
                        onChange={(subProject) => setFilter({ ...filter, subProject })}
                        noneValue={NONE}
                        allowAll
                        placeholder="すべて"
                      />
                    </label>
                    {pick('type', '区分', RISK_TYPES.map((t) => ({ value: t, label: t })), '（未設定）')}
                    {pick('riskType', '影響の向き', [
                      { value: 'THREAT', label: '悪い影響' },
                      { value: 'OPPORTUNITY', label: '良い影響' },
                    ])}
                  </div>
                  <RiskHeatmap
                    counts={heatCounts}
                    selected={filter.cell}
                    onSelect={(p, i) => setFilter({ ...filter, cell: filter.cell?.p === p && filter.cell.i === i ? null : { p, i } })}
                  />
                </Popover.Content>
              </Popover.Portal>
            </Popover.Root>
            {filtered && (
              <button type="button" onClick={() => setFilter(NO_FILTER)} className="inline-flex h-8 items-center gap-1 rounded-md px-2 text-xs text-gray-600 hover:bg-gray-100">
                <FilterX className="h-3.5 w-3.5" />
                絞込を解除
              </button>
            )}
            <span className="text-xs text-gray-500">{filtered ? `${risks.length}件中 ${sorted.length}件` : `${risks.length}件`}</span>
          </BarTools>

          <section aria-label="要確認" className="flex flex-wrap items-center gap-1.5">
            {attention.length === 0 && (
              <p className="flex items-center gap-1.5 text-xs text-emerald-700">
                <CheckCircle2 className="h-4 w-4" />
                大きいリスクには対応策があり、担当も決まっています。
              </p>
            )}
            {attention.map(({ key, label, ids }) => (
              <button
                key={key}
                type="button"
                aria-pressed={filter.attention === key}
                onClick={() => setFilter({ ...NO_FILTER, attention: filter.attention === key ? null : key })}
                className={cn(
                  'inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs',
                  filter.attention === key ? 'border-blue-400 bg-blue-50' : 'border-gray-200 bg-white hover:bg-gray-50',
                )}
              >
                <AlertTriangle className={cn('h-3.5 w-3.5 shrink-0', key === 'noOwner' || key === 'unscored' ? 'text-amber-500' : 'text-red-500')} />
                <span className="text-gray-800">{label}</span>
                <span className="font-bold tabular-nums text-gray-900">{ids.length}件</span>
              </button>
            ))}
            {nudge(toReview, '1週間以上、見直していないリスクがあります。1件ずつ押すだけで完了します。', '見直しを開始', 'review')}
            {nudge(blanks, '大きさや対応策が空欄のリスクがあります。', '空欄を AI で埋める', 'fill')}
            <span className="ml-auto flex flex-wrap items-center gap-1.5">
              {suggestButton}
              {questionButton}
            </span>
          </section>

          <div className="overflow-x-auto rounded-lg border border-gray-200 bg-white">
            <ResizableTable tableId="risk-table-board" aria-label="リスク一覧" className="w-full min-w-[860px] border-collapse text-sm">
              <thead className="bg-gray-50 text-left text-xs text-gray-600">
                <tr className="border-b border-gray-200">
                  {(
                    [
                      ['size', '大きさ', 'w-24'],
                      ['event', '発生しうる事象', ''],
                      ['plan', '対応策', 'w-[30%]'],
                      ['owner', '担当', 'w-32'],
                      ['deadline', '期限', 'w-32'],
                      ['lifecycle', '状態', 'w-28'],
                    ] as const
                  ).map(([key, label, width]) => (
                    <SortableTh
                      key={key}
                      label={label}
                      sortKey={key}
                      current={sortKey}
                      dir={sortDir}
                      onToggle={toggleSort}
                      className={`whitespace-nowrap font-semibold ${width}`}
                    />
                  ))}
                  {canEdit && <th className="w-12" aria-label="操作" />}
                </tr>
              </thead>
              <tbody>
                {canEdit && <RiskAddRow stakeholders={stakeholders} onAdd={addRow} />}
                {listed.map((r) => {
                  const status = lifecycleMeta(riskLifecycle(r));
                  const plan = riskPlan(r);
                  const name = r.event?.trim() || r.code?.trim() || '（内容がまだありません）';
                  const owner = ownerName(r);
                  const chips = Array.from(new Set([
                    normalizeRiskType(r.riskType) === 'OPPORTUNITY' && '良い影響',
                    r.type?.trim() === 'ボトルネック' && 'ボトルネック',
                    categoryName.get(r.categoryId ?? ''),
                    subProjectName.get(r.subProjectId ?? ''),
                  ].filter(Boolean)));
                  return (
                    <tr
                      key={r.id}
                      onClick={() => setEditing(r.id)}
                      className="cursor-pointer border-b border-gray-100 align-top last:border-b-0 hover:bg-blue-50/40"
                    >
                      <td className="px-3 py-3">
                        <RiskSize probability={r.probabilityScore} impact={r.impactScore} />
                      </td>
                      <td className="px-3 py-3">
                        <button
                          type="button"
                          aria-label={`${name}を開く`}
                          onClick={(e) => {
                            e.stopPropagation();
                            setEditing(r.id);
                          }}
                          className="line-clamp-3 whitespace-pre-wrap break-words text-left font-medium leading-6 text-gray-900 hover:underline"
                        >
                          {name}
                        </button>
                        {chips.length > 0 && (
                          <span className="mt-1 flex flex-wrap gap-1">
                            {chips.map((chip, i) => (
                              <span key={i} className="rounded bg-gray-100 px-1.5 py-0.5 text-xs text-gray-600">
                                {chip}
                              </span>
                            ))}
                          </span>
                        )}
                      </td>
                      <td className="px-3 py-3 leading-6 text-gray-700">
                        {r.strategy && (
                          <span className="mr-1.5 rounded border border-blue-200 bg-blue-50 px-1.5 py-0.5 text-xs text-blue-800">
                            {r.strategy}
                          </span>
                        )}
                        {plan ? <span className="line-clamp-3 inline" title={plan}>{plan}</span> : <Empty>まだありません</Empty>}
                      </td>
                      <td className="px-3 py-3 text-gray-700">{owner || <Empty>未定</Empty>}</td>
                      <td className="px-3 py-3">
                        <Deadline value={r.deadline} closed={riskLifecycle(r) === 'CLOSED'} />
                      </td>
                      <td className="px-3 py-3">
                        <span className={`inline-flex whitespace-nowrap rounded-full border px-2 py-0.5 text-xs font-medium ${status.chip}`}>
                          {status.label}
                        </span>
                      </td>
                      {canEdit && (
                        <td className="px-2 py-2 text-center">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              void remove(r);
                            }}
                            aria-label={`${name}を削除`}
                            className="rounded-md p-1.5 text-gray-400 hover:bg-red-50 hover:text-red-600"
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        </td>
                      )}
                    </tr>
                  );
                })}
                {listed.length === 0 && (
                  <tr>
                    <td colSpan={7} className="px-4 py-10 text-center text-sm text-gray-500">
                      条件に合うリスクはありません。
                    </td>
                  </tr>
                )}
                <DeletedRows deleted={deleted} colSpan={7} query={filter.word} />
              </tbody>
            </ResizableTable>
          </div>
        </>
      )}

      <DeletedToggle deleted={deleted} />
      {risks.length === 0 && <DeletedList deleted={deleted} />}
      {canEdit && (
        <RiskCategoryManager
          projectId={projectId}
          categories={categories}
          onChange={data.setCategories}
          onDeleted={(id) => {
            if (filter.category === id) setFilter({ ...filter, category: '' });
            void reload(); // この種別が付いていたリスクは未分類に戻る
          }}
        />
      )}

      {editing && (
        <RiskEditDialog
          key={editing}
          projectId={projectId}
          risk={editingRisk}
          masters={{ categories, subProjects, stakeholders, meetings }}
          tasks={tasks.filter((t) => t.riskId === editing)}
          canEdit={canEdit}
          onSave={save}
          onCreateTask={createTask}
          onClose={() => setEditing(null)}
        />
      )}
      {open === 'suggest' && (
        <RiskSuggestDialog
          projectId={projectId}
          nextOrder={risks.length}
          personName={(id) => personName.get(id)}
          onRegistered={registered}
          onRestored={reload}
          onClose={() => setOpen(null)}
        />
      )}
      {open === 'question' && (
        <RiskQuestionDialog
          projectId={projectId}
          risks={risks}
          categories={categories}
          onRegistered={registered}
          onClose={() => setOpen(null)}
        />
      )}
      {open === 'fill' && (
        <RiskFillDialog
          projectId={projectId}
          risks={risks}
          personName={(id) => personName.get(id)}
          onSaved={(count) => {
            setNotice(`${count}件の空欄に、案を入力しました。`);
            void reload();
          }}
          onClose={() => setOpen(null)}
        />
      )}
      {open === 'review' && (
        <RiskReviewDialog
          risks={toReview}
          ownerName={ownerName}
          onReviewed={() => void reload()}
          onClose={() => setOpen(null)}
        />
      )}
    </div>
  );
}

const Empty = ({ children }: { children: ReactNode }) => <span className="text-xs text-gray-400">{children}</span>;

/** 期限。過ぎていれば赤、7日以内なら黄。終わったリスクは目立たせない。 */
function Deadline({ value, closed }: { value: string | null; closed: boolean }) {
  const text = value?.trim();
  if (!text) return <Empty>未定</Empty>;
  const urgency = closed ? null : deadlineUrgency(text);
  if (urgency !== 'overdue' && urgency !== 'soon') return <span className="text-gray-700">{text}</span>;
  const late = urgency === 'overdue';
  return (
    <span
      title={late ? '期限切れ' : '期限まで7日以内'}
      className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs font-semibold ${
        late ? 'border-red-300 bg-red-50 text-red-700' : 'border-amber-300 bg-amber-50 text-amber-800'
      }`}
    >
      {late ? <AlertTriangle className="h-3 w-3" /> : <CalendarClock className="h-3 w-3" />}
      {text}
    </span>
  );
}
