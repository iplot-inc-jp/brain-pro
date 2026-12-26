'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useParams } from 'next/navigation';
import { AlertTriangle, Flag, Loader2, Network, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { CanvasPage } from '@/components/ui/canvas-page';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { HeaderMenuAction } from '@/components/ui/header-menu';
import { HowToPanel } from '@/components/ui/how-to-panel';
import { ManualButton } from '@/components/ui/manual-dialog';
import { ToastAction } from '@/components/ui/toast';
import { toast } from '@/components/ui/use-toast';
import { useReadOnly } from '@/components/read-only-context';
import { GanttBoard } from '@/components/gantt/GanttBoard';
import { GanttSelectionBar } from '@/components/gantt/GanttSelectionBar';
import { GanttTaskPanel } from '@/components/gantt/GanttTaskPanel';
import { GanttCreateMenu, GanttToolbar, GanttViewTabs } from '@/components/gantt/GanttToolbar';
import {
  PICKER_FIELDS,
  type PickerField,
  type TaskFieldOptions,
  type TaskPatch,
} from '@/components/gantt/fields';
import { useGanttViews } from '@/components/gantt/use-gantt-views';
import { authApi } from '@/lib/api';
import { daysBetween } from '@/lib/gantt';
import {
  buildGanttRows,
  groupPatch,
  planRowDrop,
  type GanttRowItem,
  type GanttSortKey,
  type RowDropZone,
} from '@/lib/gantt-view';
import { subProjectApi, type SubProjectMaster } from '@/lib/masters';
import {
  analyzeSchedule,
  earnedValue,
  isDone,
  moveTask,
  ownSpan,
  rollupProgress,
  type Span,
  withRolledUpDates,
} from '@/lib/schedule';
import { listStakeholders, type Stakeholder } from '@/lib/stakeholders';
import {
  buildTaskTree,
  collectDescendantIds,
  computeWbsNumbers,
  taskIssueTypeLabels,
  taskIssueTypeOf,
  tasksApi,
  type IssueNodeRef,
  type Task,
  type TaskBulkUpdate,
  type TaskDependency,
  type TaskIssueType,
} from '@/lib/tasks';

type Update = { id: string } & TaskPatch;

/** 一括更新 API で変えられる項目。これ以外（名前・説明・工数など）は 1 件ずつの更新 API で送る。 */
const BULK_KEYS = new Set([
  'id', 'parentId', 'status', 'priority', 'issueType', 'epicId', 'storyPoints', 'sprint',
  'assigneeName', 'assigneeRoleId', 'subProjectId', 'startDate', 'dueDate', 'progress',
  'milestone', 'category', 'order',
]);

const names = (values: Array<string | null | undefined>) =>
  Array.from(new Set(values.filter((v): v is string => !!v)))
    .sort((a, b) => a.localeCompare(b, 'ja', { numeric: true }))
    .map((v) => ({ value: v, label: v }));

const errorText = (err: unknown) => (err instanceof Error ? err.message : '時間をおいて試してください');

function localToday(): Date {
  const d = new Date();
  return new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
}

export default function GanttPage() {
  const projectId = useParams().projectId as string;
  const { canEdit } = useReadOnly();
  const { state: viewState, active: view, update: updateViews, patchView } = useGanttViews(projectId);

  const [tasks, setTasksState] = useState<Task[]>([]);
  const [dependencies, setDependencies] = useState<TaskDependency[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [issueNodes, setIssueNodes] = useState<IssueNodeRef[]>([]);
  const [subProjects, setSubProjects] = useState<SubProjectMaster[]>([]);
  const [stakeholders, setStakeholders] = useState<Stakeholder[]>([]);
  const [me, setMe] = useState<{ name: string | null; avatarUrl: string | null } | null>(null);
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [selection, setSelection] = useState<Set<string>>(new Set());
  const [openTaskId, setOpenTaskId] = useState<string | null>(null);
  const [newTaskId, setNewTaskId] = useState<string | null>(null);
  const [fullscreen, setFullscreen] = useState(false);
  const [choosingTree, setChoosingTree] = useState(false);
  const [generating, setGenerating] = useState(false);
  const today = useMemo(localToday, []);

  // 連続した操作でも直前の内容を基準にできるよう、最新のタスクを ref でも持つ。
  const latest = useRef<Task[]>([]);
  const setTasks = useCallback((next: Task[]) => {
    latest.current = next;
    setTasksState(next);
  }, []);

  // ---------------------------------------------------------------------
  // 取得
  // ---------------------------------------------------------------------
  const fetchAll = useCallback(async () => {
    const data = await tasksApi.list(projectId);
    setTasks(data.tasks ?? []);
    setDependencies(data.dependencies ?? []);
  }, [projectId, setTasks]);

  const load = useCallback(() => {
    setLoadError(false);
    fetchAll()
      .catch((err) => {
        console.error('Failed to fetch tasks:', err);
        setLoadError(true);
      })
      .finally(() => setLoading(false));
  }, [fetchAll]);
  useEffect(load, [load]);

  useEffect(() => {
    tasksApi.listIssueNodes(projectId).then(setIssueNodes).catch(() => setIssueNodes([]));
    subProjectApi.list(projectId).then(setSubProjects).catch(() => setSubProjects([]));
    listStakeholders(projectId).then(setStakeholders).catch(() => setStakeholders([]));
  }, [projectId]);
  useEffect(() => {
    authApi
      .me()
      .then((u) => setMe({ name: u?.name ?? null, avatarUrl: u?.avatarUrl ?? null }))
      .catch(() => setMe(null));
  }, []);

  // 折りたたみはこのブラウザに覚えておく。
  const collapseKey = `gantt-wbs-collapsed:${projectId}`;
  useEffect(() => {
    try {
      setCollapsed(new Set(JSON.parse(localStorage.getItem(collapseKey) ?? '[]') as string[]));
    } catch {
      // 読めなければ、すべて展開した状態で始める。
    }
  }, [collapseKey]);
  const toggleRow = (id: string) => {
    const next = new Set(collapsed);
    if (!next.delete(id)) next.add(id);
    setCollapsed(next);
    try {
      localStorage.setItem(collapseKey, JSON.stringify(Array.from(next)));
    } catch {
      // 保存できなくても、表示は切り替わる。
    }
  };

  // ---------------------------------------------------------------------
  // 保存（画面へ先に反映し、順番に送る。失敗したらサーバーの内容へ戻す）
  // ---------------------------------------------------------------------
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const waiting = useRef(0);
  const history = useRef<{ updates: Update[] }[]>([]);
  /** 「元に戻す」付きの通知を閉じる。次の操作の後に残っていると、別の操作を戻してしまう。 */
  const closeUndoToast = useRef<() => void>(() => undefined);

  /**
   * 通信を 1 つずつ順に実行する。戻り値のタスク一覧は、後続の操作が無いときだけ反映する。
   * 反映する一覧が無いときは null を返す（void を許すと、API の応答がそのまま一覧として入りうる）。
   */
  const enqueue = useCallback(
    (job: () => Promise<Task[] | null>, failure: string) => {
      waiting.current += 1;
      const run = queue.current.then(async () => {
        try {
          const saved = await job();
          waiting.current -= 1;
          if (saved && waiting.current === 0) setTasks(saved);
        } catch (err) {
          waiting.current -= 1;
          toast({ title: failure, description: errorText(err), variant: 'destructive' });
          await fetchAll().catch(() => undefined);
          throw err;
        }
      });
      queue.current = run.catch(() => undefined);
      return run;
    },
    [fetchAll, setTasks],
  );

  const applyUpdates = useCallback(
    (updates: Update[], options: { undo?: boolean } = {}) => {
      if (!canEdit) return;
      const byId = new Map(latest.current.map((t) => [t.id, t]));
      const changed: Update[] = [];
      const before: Update[] = [];
      for (const { id, ...props } of updates) {
        const task = byId.get(id) as unknown as Record<string, unknown> | undefined;
        if (!task) continue;
        const keys = Object.entries(props)
          .filter(([key, value]) => (task[key] ?? null) !== (value ?? null))
          .map(([key]) => key);
        if (keys.length === 0) continue;
        const pick = (from: Record<string, unknown>) =>
          ({ id, ...Object.fromEntries(keys.map((k) => [k, from[k] ?? null])) }) as Update;
        changed.push(pick(props as Record<string, unknown>));
        before.push(pick(task));
      }
      if (changed.length === 0) return;
      closeUndoToast.current();
      const entry = { updates: before };
      if (!options.undo) history.current = [...history.current.slice(-49), entry];
      const prior = latest.current;

      const patches = new Map(changed.map((u) => [u.id, u]));
      setTasks(latest.current.map((t) => ({ ...t, ...patches.get(t.id) }) as Task));
      enqueue(async () => {
        let saved: Task[];
        if (changed.every((u) => Object.keys(u).every((k) => BULK_KEYS.has(k)))) {
          saved = (await tasksApi.bulkUpdate(projectId, changed as TaskBulkUpdate[])).tasks;
        } else {
          for (const { id, ...props } of changed) await tasksApi.update(id, props);
          saved = (await tasksApi.list(projectId)).tasks;
        }
        entry.updates = withRolledUpDates(before, prior, saved) as Update[];
        return saved;
      }, '変更を保存できませんでした').catch(() => {
        history.current = history.current.filter((h) => h !== entry);
      });
    },
    [canEdit, enqueue, projectId, setTasks],
  );

  // 保存中なら終わるのを待つ（ロールアップで変わった日程は、保存の結果を見て記録しているため）。
  const undo = useCallback(() => {
    void queue.current.then(() => {
      const last = history.current.pop();
      if (last) applyUpdates(last.updates, { undo: true });
    });
  }, [applyUpdates]);

  // ---------------------------------------------------------------------
  // 計算
  // ---------------------------------------------------------------------
  const areaNames = useMemo(() => new Map(subProjects.map((s) => [s.id, s.name])), [subProjects]);
  const rows = useMemo(
    () => buildGanttRows(tasks, view, { collapsed, today, areaNames }),
    [tasks, view, collapsed, today, areaNames],
  );
  const analysis = useMemo(() => analyzeSchedule(tasks, dependencies), [tasks, dependencies]);
  const progress = useMemo(() => rollupProgress(tasks), [tasks]);
  const wbs = useMemo(() => computeWbsNumbers(buildTaskTree(tasks)), [tasks]);

  const options = useMemo<TaskFieldOptions>(
    () => ({
      epics: tasks
        .filter((t) => taskIssueTypeOf(t) === 'EPIC')
        .map((t) => ({ value: t.id, label: t.title })),
      sprints: names(tasks.map((t) => t.sprint)),
      assignees: names([...stakeholders.map((s) => s.name), ...tasks.map((t) => t.assigneeName)]),
      milestones: names(tasks.map((t) => t.milestone)),
      areas: subProjects.map((s) => ({ value: s.id, label: s.name })),
      avatarFor: (name) => (me?.name && name === me.name ? me.avatarUrl : null),
    }),
    [tasks, stakeholders, subProjects, me],
  );

  // ---------------------------------------------------------------------
  // 操作
  // ---------------------------------------------------------------------
  const reschedule = (taskId: string, span: Span, deps = dependencies, cascade = view.autoShift) => {
    const changes = moveTask(latest.current, deps, taskId, span, { cascade });
    applyUpdates(changes);
    const own = collectDescendantIds(latest.current, taskId).add(taskId);
    const pushed = changes.filter((c) => !own.has(c.id)).length;
    if (pushed > 0) {
      closeUndoToast.current = toast({
        title: `後続の ${pushed} 件も後ろへずらしました`,
        action: (
          <ToastAction altText="元に戻す" onClick={undo}>
            元に戻す
          </ToastAction>
        ),
      }).dismiss;
    }
  };

  const saveDependency = (successorId: string, predecessorId: string, dep?: TaskDependency) => {
    if (!canEdit) return;
    if (dep) setDependencies((prev) => prev.map((d) => (d.id === dep.id ? dep : d)));
    enqueue(async () => {
      const saved = await tasksApi.addDep(
        successorId,
        predecessorId,
        dep && { type: dep.type ?? 'FS', lagDays: dep.lagDays ?? 0 },
      );
      const data = await tasksApi.list(projectId);
      setDependencies(data.dependencies);
      // 日程が合わない依存を張ったら、後続をずらすかどうかを選んでもらう。
      const shortage = analyzeSchedule(data.tasks, data.dependencies).violations.get(saved.id);
      const predecessor = data.tasks.find((t) => t.id === predecessorId);
      const span = predecessor && ownSpan(predecessor);
      if (shortage && span) {
        toast({
          title: `後続の日程が ${shortage} 日早すぎます`,
          action: (
            <ToastAction
              altText="後続をずらす"
              onClick={() => reschedule(predecessorId, span, data.dependencies, true)}
            >
              後続をずらす
            </ToastAction>
          ),
        });
      }
      return data.tasks;
    }, '依存を保存できませんでした').catch(() => undefined);
  };
  const connect = (predecessorId: string, successorId: string) => {
    if (dependencies.some((d) => d.predecessorId === predecessorId && d.successorId === successorId)) return;
    saveDependency(successorId, predecessorId);
  };
  const removeDependency = (dep: TaskDependency) => {
    if (!canEdit) return;
    setDependencies((prev) => prev.filter((d) => d.id !== dep.id));
    enqueue(async () => {
      await tasksApi.removeDep(dep.id);
      return null;
    }, '依存を削除できませんでした').catch(() => undefined);
  };

  const createTask = async (input: TaskPatch & { title: string }): Promise<string | undefined> => {
    if (!canEdit) return undefined;
    let id: string | undefined;
    await enqueue(async () => {
      id = (await tasksApi.create(projectId, input)).id;
      return (await tasksApi.list(projectId)).tasks;
    }, 'タスクを追加できませんでした');
    return id;
  };
  /** 1 つの値で絞り込み中なら、その値を入れて作る（追加した直後に見えなくならないように）。 */
  const filterDefaults = (): TaskPatch =>
    (Object.keys(PICKER_FIELDS) as PickerField[]).reduce<TaskPatch>((acc, field) => {
      const selected = view.filters[field] as string[];
      return selected.length === 1 ? { ...acc, ...PICKER_FIELDS[field].patch(selected[0]) } : acc;
    }, {});
  const createInGroup = async (groupKey: string, title: string, issueType: TaskIssueType) => {
    await createTask({
      ...filterDefaults(),
      ...groupPatch(view.groupBy, groupKey),
      title,
      issueType,
      ...(issueType === 'EPIC' ? { epicId: null } : {}),
    });
  };
  const createAndOpen = async (input: TaskPatch & { title: string }) => {
    try {
      const id = await createTask(input);
      if (!id) return;
      setNewTaskId(id);
      setOpenTaskId(id);
    } catch {
      // 失敗の内容は enqueue が知らせている。
    }
  };
  const createChild = (parentId: string) => {
    const parent = latest.current.find((t) => t.id === parentId);
    if (!parent) return;
    const inEpic = taskIssueTypeOf(parent) === 'EPIC';
    if (collapsed.has(parentId)) toggleRow(parentId);
    void createAndOpen({
      title: inEpic ? '無題のストーリー' : '無題のサブタスク',
      issueType: inEpic ? 'STORY' : 'SUBTASK',
      parentId,
      epicId: inEpic ? parentId : (parent.epicId ?? null),
      sprint: parent.sprint ?? null,
      subProjectId: parent.subProjectId ?? null,
    });
  };

  const removeTasks = (ids: string[], message: string) => {
    if (!canEdit || !window.confirm(message)) return;
    // 親を消すと配下も消えるので、選ばれた中でいちばん上のタスクだけを消す。
    const covered = new Set(ids.flatMap((id) => Array.from(collectDescendantIds(latest.current, id))));
    setSelection(new Set());
    setOpenTaskId(null);
    enqueue(async () => {
      for (const id of ids.filter((x) => !covered.has(x))) await tasksApi.delete(id);
      await fetchAll();
      return null;
    }, '削除できませんでした').catch(() => undefined);
  };

  const setBaseline = (clear: boolean) => {
    const message = clear
      ? 'ベースライン（計画時の日程）を消去しますか？'
      : '今の日程を、計画（ベースライン）として記録しますか？\n以後、ここからのずれがガントに表示されます。';
    if (!window.confirm(message)) return;
    enqueue(async () => {
      await tasksApi.setBaseline(projectId, clear ? { clear: true } : {});
      return (await tasksApi.list(projectId)).tasks;
    }, 'ベースラインを保存できませんでした').catch(() => undefined);
  };

  const generateFromTree = async (treeId: string) => {
    setChoosingTree(false);
    setGenerating(true);
    try {
      const res = await tasksApi.generateFromIssueTree(projectId, treeId);
      await fetchAll();
      toast({
        title: `タスクを ${res.created} 件生成しました`,
        description: res.skipped ? `タスク化済みの ${res.skipped} 件は飛ばしました` : undefined,
      });
    } catch (err) {
      toast({ title: '生成できませんでした', description: errorText(err), variant: 'destructive' });
    } finally {
      setGenerating(false);
    }
  };

  // Ctrl / ⌘ + Z で元に戻す。Esc は詳細パネル → 全画面の順に閉じる。
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const typing = !!target?.closest('input:not([type=checkbox]):not([type=range]), textarea, select, [contenteditable=true]');
      if ((e.metaKey || e.ctrlKey) && !e.shiftKey && e.key.toLowerCase() === 'z' && !typing) {
        e.preventDefault();
        undo();
      }
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      if (typing) target!.blur();
      else if (openTaskId) setOpenTaskId(null);
      else setFullscreen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [undo, openTaskId]);

  // ---------------------------------------------------------------------
  // 描画
  // ---------------------------------------------------------------------
  const issueTrees = useMemo(
    () => Array.from(new Map(issueNodes.map((n) => [n.treeId, n.treeTitle])).entries()),
    [issueNodes],
  );
  const openTask = tasks.find((t) => t.id === openTaskId);

  const hasBaseline = tasks.some((t) => t.baselineStartDate || t.baselineDueDate);
  // 上の帯に出すもの。全画面の間は帯が隠れるので、図の側のツールバーに並べる
  const viewTabs = <GanttViewTabs state={viewState} view={view} onUpdate={updateViews} />;
  const mainActions = (
    <>
      {generating && <Loader2 className="h-4 w-4 animate-spin text-blue-600" aria-label="タスクを生成中" />}
      <PlanStatus
        tasks={tasks}
        violations={analysis.violations.size}
        projectEnd={analysis.projectEnd}
        today={today}
        onShowOverdue={() => patchView({ filters: { ...view.filters, overdueOnly: true } })}
      />
      {canEdit && (
        <GanttCreateMenu
          onCreate={(type) =>
            void createAndOpen({
              ...filterDefaults(),
              title: `無題の${taskIssueTypeLabels[type].label}`,
              issueType: type,
              ...(type === 'EPIC' ? { epicId: null } : {}),
            })
          }
        />
      )}
    </>
  );
  const ready = !loading && !loadError;

  return (
    <CanvasPage
      title="WBS / ガント"
      help="左の表と右のタイムラインで計画を編集します。変更はその場で保存されます。絞り込みや列などの設定は、ビューごとに自分だけに保存されます。"
      backHref={`/dashboard/projects/${projectId}/tasks`}
      backLabel="タスク一覧へ戻る"
      tabs={ready && !fullscreen && viewTabs}
      actions={
        <>
          {ready && !fullscreen && mainActions}
          {ready && canEdit && (
            <>
              {issueTrees.length > 0 && (
                <HeaderMenuAction
                  label="イシューツリーから生成"
                  icon={Network}
                  order={1}
                  disabled={generating}
                  onSelect={() => setChoosingTree(true)}
                />
              )}
              <HeaderMenuAction
                label={hasBaseline ? '今の日程でベースラインを更新' : '今の日程をベースラインに記録'}
                icon={Flag}
                order={2}
                onSelect={() => setBaseline(false)}
              />
              {hasBaseline && (
                <HeaderMenuAction label="ベースラインを消去" icon={Trash2} order={90} onSelect={() => setBaseline(true)} />
              )}
            </>
          )}
          <HowToPanel
            title="WBS / ガントの使い方"
            steps={[
              '左上のタブがビューです。「＋」で追加し、名前の横の「⌄」で名前の変更・複製・削除ができます。',
              '表のセル（ステータス・担当者など）を押すと、その場で変えられます。出す列・グループ・並べ替えは「表示」で選びます。',
              'バーをドラッグすると日程が動き、両端をつかむと期間が伸び縮みします。バーの下の丸で進捗を変えられます。',
              '日程の無いタスクは、行のタイムラインを押す（ドラッグする）と日程が入ります。',
              'バー右の丸を別のタスクへドラッグすると、前後のつながり（矢印）ができます。矢印を押すと、種類の変更や削除ができます。',
              '行の左のつまみをドラッグすると、並べ替えや、サブタスク・別グループへの移動ができます。',
              '行にチェックを付けると、ステータスやスプリントをまとめて変えられます。',
              '「進捗」を押すと、終了予定や期限切れなど、計画全体の状況が見られます。',
              '間違えたら Ctrl / ⌘ + Z で元に戻せます（追加・削除・矢印の変更は対象外です）。',
            ]}
          />
          <ManualButton feature="tasks-gantt" />
        </>
      }
    >
      {loading ? (
        <div className="flex h-full items-center justify-center">
          <Loader2 className="h-6 w-6 animate-spin text-blue-600" />
        </div>
      ) : loadError ? (
        <div className="flex h-full flex-col items-center justify-center gap-3">
          <p className="text-sm text-gray-600">タスクを読み込めませんでした</p>
          <Button variant="outline" onClick={load}>
            再読み込み
          </Button>
        </div>
      ) : (
        <div className={fullscreen ? 'fixed inset-0 z-50 flex bg-white' : 'flex h-full'}>
          <div className="relative flex min-w-0 flex-1 flex-col overflow-hidden">
            <GanttToolbar
              view={view}
              options={options}
              fullscreen={fullscreen}
              onPatch={patchView}
              onToggleFullscreen={() => setFullscreen((v) => !v)}
              start={fullscreen && viewTabs}
              end={fullscreen && <div className="ml-auto flex items-center gap-1">{mainActions}</div>}
            />
            <GanttBoard
              tasks={tasks}
              dependencies={dependencies}
              rows={rows}
              view={view}
              analysis={analysis}
              progress={progress}
              wbs={wbs}
              today={today}
              canEdit={canEdit}
              options={options}
              selection={selection}
              openTaskId={openTaskId}
              onSelectionChange={setSelection}
              onToggle={toggleRow}
              onOpen={(id) => {
                setNewTaskId(null);
                setOpenTaskId(id);
              }}
              onSort={(key: GanttSortKey) =>
                patchView(
                  view.sortKey !== key
                    ? { sortKey: key, sortDir: 'asc' }
                    : view.sortDir === 'asc'
                      ? { sortDir: 'desc' }
                      : { sortKey: 'manual', sortDir: 'asc' },
                )
              }
              onPatch={(id, patch) => applyUpdates([{ id, ...patch }])}
              onSchedule={reschedule}
              onConnect={connect}
              onUpdateDependency={(dep) => saveDependency(dep.successorId, dep.predecessorId, dep)}
              onRemoveDependency={removeDependency}
              onDropRow={(id: string, target: GanttRowItem, zone: RowDropZone) =>
                applyUpdates(planRowDrop(latest.current, rows, view, id, target, zone) ?? [])
              }
              onCreate={createInGroup}
              onCreateChild={createChild}
            />
            {selection.size > 0 && canEdit && (
              <GanttSelectionBar
                count={selection.size}
                options={options}
                onApply={(field, patch) =>
                  applyUpdates(
                    tasks
                      // エピックは他のエピックに属せないので、エピックの割り当てからは外す。
                      .filter((t) => selection.has(t.id) && !(field === 'epic' && taskIssueTypeOf(t) === 'EPIC'))
                      .map((t) => ({ id: t.id, ...patch })),
                  )
                }
                onDelete={() =>
                  removeTasks(
                    Array.from(selection),
                    `選択した ${selection.size} 件のタスクを削除しますか？\nサブタスクも一緒に削除されます。`,
                  )
                }
                onClear={() => setSelection(new Set())}
              />
            )}
          </div>
          {openTask && (
            <GanttTaskPanel
              task={openTask}
              tasks={tasks}
              dependencies={dependencies}
              analysis={analysis}
              progress={progress}
              projectId={projectId}
              options={options}
              issueNodes={issueNodes}
              canEdit={canEdit}
              isNew={newTaskId === openTask.id}
              onPatch={(id, patch) => applyUpdates([{ id, ...patch }])}
              onSchedule={reschedule}
              onConnect={connect}
              onUpdateDependency={(dep) => saveDependency(dep.successorId, dep.predecessorId, dep)}
              onRemoveDependency={removeDependency}
              onCreateChild={createChild}
              onDelete={(t) =>
                removeTasks([t.id], `「${t.title}」を削除しますか？\nサブタスクも一緒に削除されます。`)
              }
              onOpen={(id) => {
                setNewTaskId(null);
                setOpenTaskId(id);
              }}
              onClose={() => setOpenTaskId(null)}
            />
          )}
        </div>
      )}

      <Dialog open={choosingTree} onOpenChange={setChoosingTree}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>イシューツリーから生成</DialogTitle>
            <DialogDescription>
              選んだツリーの「打ち手・行動ノード」を、親子関係ごとタスクにします。日程は空のままなので、あとから入れてください。すでにタスクにしたノードは飛ばすので、何度行っても重複しません。
            </DialogDescription>
          </DialogHeader>
          <ul className="max-h-[50vh] overflow-y-auto">
            {issueTrees.map(([id, title]) => (
              <li key={id}>
                <button
                  type="button"
                  onClick={() => void generateFromTree(id)}
                  className="w-full rounded px-3 py-2 text-left text-sm text-gray-900 hover:bg-gray-100"
                >
                  {title}
                </button>
              </li>
            ))}
          </ul>
        </DialogContent>
      </Dialog>
    </CanvasPage>
  );
}

/** 計画全体の状況。帯には進捗だけを出し、押すと遅れ・終了見込み・工数まで見せる。 */
function PlanStatus({
  tasks,
  violations,
  projectEnd,
  today,
  onShowOverdue,
}: {
  tasks: Task[];
  violations: number;
  projectEnd: Date | null;
  today: Date;
  onShowOverdue: () => void;
}) {
  const stats = useMemo(() => {
    const ids = new Set(tasks.map((t) => t.id));
    const root = { ...tasks[0], id: ' root', parentId: null, epicId: null };
    const all = tasks.map((t) => (t.parentId && ids.has(t.parentId) ? t : { ...t, parentId: root.id }));
    const baselineEnd = tasks
      .map((t) => t.baselineDueDate)
      .filter((d): d is string => !!d)
      .sort()
      .pop();
    return {
      progress: tasks.length ? (rollupProgress([root, ...all]).get(root.id) ?? 0) : 0,
      overdue: tasks.filter((t) => {
        const span = ownSpan(t);
        return !isDone(t) && !!t.dueDate && !!span && span.end < today;
      }).length,
      slip: baselineEnd && projectEnd ? daysBetween(new Date(baselineEnd), projectEnd) : null,
      evm: earnedValue(tasks, today),
    };
  }, [tasks, projectEnd, today]);
  if (tasks.length === 0) return null;
  const { evm, overdue, slip } = stats;
  const late = (slip ?? 0) > 0;
  const needsLook = overdue > 0 || violations > 0 || late;

  return (
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger
        aria-label={`進捗 ${stats.progress}%${overdue > 0 ? `・期限切れ ${overdue}件` : ''}`}
        title="計画全体の状況"
        className="flex h-8 shrink-0 items-center gap-1 whitespace-nowrap rounded-md px-2 text-xs text-gray-600 hover:bg-gray-100 data-[state=open]:bg-gray-100"
      >
        進捗 <span className="font-semibold tabular-nums text-gray-900">{stats.progress}%</span>
        {needsLook && <AlertTriangle className="h-3.5 w-3.5 text-red-600" aria-hidden="true" />}
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-72 max-w-[calc(100vw-1rem)] bg-white">
        {overdue > 0 && (
          <DropdownMenuItem onSelect={onShowOverdue} className="block p-0">
            <Stat label="期限切れ" value={`${overdue} 件`} warn note="押すと、期限切れだけを表示します" />
          </DropdownMenuItem>
        )}
        {projectEnd && (
          <Stat
            label="終了予定"
            value={`${projectEnd.getUTCFullYear()}/${projectEnd.getUTCMonth() + 1}/${projectEnd.getUTCDate()}`}
            note={slip ? `計画より ${Math.abs(slip)} 日${late ? '遅れ' : '前倒し'}` : undefined}
            warn={late}
          />
        )}
        {violations > 0 && (
          <Stat label="日程の矛盾" value={`${violations} 件`} warn note="前後の順番と日程が合っていません（赤い点線の矢印）" />
        )}
        {evm?.spi != null && (
          <Stat
            label="計画に対する進み（SPI）"
            value={evm.spi.toFixed(2)}
            warn={evm.spi < 0.95}
            note={`1 未満は計画より遅れ。出来高 ${evm.ev.toFixed(1)}h / 計画 ${evm.pv.toFixed(1)}h`}
          />
        )}
        {evm?.cpi != null && (
          <Stat
            label="工数の効率（CPI）"
            value={evm.cpi.toFixed(2)}
            warn={evm.cpi < 0.95}
            note={`1 未満は予定より工数がかかっている。出来高 ${evm.ev.toFixed(1)}h / 実績 ${evm.ac.toFixed(1)}h`}
          />
        )}
        {evm?.eac != null && (
          <Stat label="完成時の工数見込み" value={`${Math.round(evm.eac)}h`} note={`今の効率のまま進んだ場合。予定は ${Math.round(evm.bac)}h`} />
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function Stat({ label, value, note, warn = false }: { label: string; value: string; note?: string; warn?: boolean }) {
  return (
    <div className="px-2 py-1.5 text-xs">
      <div className="flex items-baseline justify-between gap-3">
        <span className="text-gray-600">{label}</span>
        <span className={`text-sm font-semibold tabular-nums ${warn ? 'text-red-600' : 'text-gray-900'}`}>{value}</span>
      </div>
      {note && <p className="mt-0.5 text-gray-500">{note}</p>}
    </div>
  );
}
