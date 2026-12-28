'use client';

import { BarFilter, BarSearch } from '@/components/ui/page-bar-tools';
import { useCellText } from '@/components/ui/cell-text';
import { dragColumn } from '@/lib/column-drag';
import { dragWidths, fillWidths } from '@/lib/column-fit';
import { useRoomWidth } from '@/lib/use-room-width';
import { useTableWidthState } from '@/lib/use-table-width-state';
import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { useParams, useSearchParams } from 'next/navigation';
import { useKeptState } from '@/components/history/page-history';
import Link from 'next/link';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Label } from '@/components/ui/label';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { TaskDraftLink } from '@/components/tasks/TaskDraftLink';
import { TaskViewNav } from '@/components/tasks/TaskViewNav';
import { HeaderMenuAction } from '@/components/ui/header-menu';
import { PageHeader } from '@/components/ui/page-header';
import { NameField } from '@/components/ui/name-field';
import { PickField, PickManyField } from '@/components/ui/pick-field';
import { issueNodeOptions, roleOptions, textOptions } from '@/lib/pick-options';
import { UserAvatar } from '@/components/ui/user-avatar';
import { HelpTooltip } from '@/components/ui/help-tooltip';
import { HowToPanel } from '@/components/ui/how-to-panel';
import { ManualButton } from '@/components/ui/manual-dialog';
import { useToast } from '@/components/ui/use-toast';
import { BacklogImportDialog } from '@/components/backlog-import-dialog';
import { JiraImportDialog } from '@/components/jira-import-dialog';
import { ExcelAiImportDialog } from '@/components/excel-ai-import-dialog';
import { ImportSourceDialog, type ImportSource } from '@/components/import-source-dialog';
import { useReadOnly } from '@/components/read-only-context';
import { FeatureSectionIo } from '@/components/io/FeatureSectionIo';
import {
  TASK_GRID_COLUMNS,
  taskGridAriaSort,
} from '@/components/tasks/task-grid-state';
import {
  getCoreRowModel,
  useReactTable,
  type ColumnDef,
} from '@tanstack/react-table';
import {
  DragDropContext,
  Droppable,
  Draggable,
  type DropResult,
} from '@hello-pangea/dnd';
import {
  Plus,
  Loader2,
  ListTodo,
  Trash2,
  Pencil,
  Flag,
    X,
  User,
  CalendarDays,
  GitBranch,
  ArrowUp,
  ArrowDown,
  ArrowUpDown,
  Download,
} from 'lucide-react';
import {
  tasksApi,
  buildTaskTree,
  computeWbsNumbers,
  flattenTaskTree,
  formatSp,
  sortTaskTree,
  collectDescendantIds,
  filterTasksWithAncestors,
  unselectablePredecessorIds,
  taskStatusLabels,
  taskPriorityLabels,
  taskIssueTypeLabels,
  taskIssueTypeMeta,
  taskIssueTypeOf,
  issueNodeKindMeta,
  TASK_STATUSES,
  TASK_PRIORITIES,
  TASK_ISSUE_TYPES,
  type Task,
  type TaskStatus,
  type TaskPriority,
  type TaskIssueType,
  type TaskDependency,
  type TaskRole,
  type TaskTreeNode,
  type IssueNodeRef,
  type TaskSortKey,
  type TaskSortDir,
} from '@/lib/tasks';
import { DeletedList, DeletedRows, DeletedToggle, useDeletedItems } from '@/components/known/deleted-filter';

type FormState = {
  title: string;
  description: string;
  status: TaskStatus;
  priority: TaskPriority;
  issueType: TaskIssueType;
  epicId: string;
  storyPoints: string;
  sprint: string;
  parentId: string;
  assigneeName: string;
  assigneeRoleId: string;
  startDate: string;
  dueDate: string;
  progress: number;
  estimatedHours: string;
  actualHours: string;
  milestone: string;
  category: string;
  predecessorIds: string[];
  issueNodeId: string;
};

const emptyForm: FormState = {
  title: '',
  description: '',
  status: 'OPEN',
  priority: 'MEDIUM',
  issueType: 'TASK',
  epicId: '',
  storyPoints: '',
  sprint: '',
  parentId: '',
  assigneeName: '',
  assigneeRoleId: '',
  startDate: '',
  dueDate: '',
  progress: 0,
  estimatedHours: '',
  actualHours: '',
  milestone: '',
  category: '',
  predecessorIds: [],
  issueNodeId: '',
};

const taskGridColumnDefs: ColumnDef<TaskTreeNode>[] = TASK_GRID_COLUMNS.map(
  (column) => ({
    id: column.id,
    header: column.label,
    size: column.size,
    minSize: column.minSize,
    maxSize: column.maxSize,
    enableResizing: column.enableResizing,
  }),
);

const sortableTaskGridColumns = new Set<TaskSortKey>([
  'status',
  'priority',
  'title',
  'assignee',
  'dueDate',
  'progress',
]);

export default function TasksPage() {
  const params = useParams();
  const projectId = params.projectId as string;
  const deleted = useDeletedItems(projectId, ['task']);
  const { canEdit } = useReadOnly();
  const { toast } = useToast();
  const showError = useCallback(
    (title: string, err: unknown) =>
      toast({
        variant: 'destructive',
        title,
        description: err instanceof Error ? err.message : undefined,
      }),
    [toast]
  );

  const [tasks, setTasks] = useState<Task[]>([]);
  const [dependencies, setDependencies] = useState<TaskDependency[]>([]);
  const [roles, setRoles] = useState<TaskRole[]>([]);
  const [issueNodes, setIssueNodes] = useState<IssueNodeRef[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  // 表示モード（一覧 / ボード）。?view=board で深リンク可能
  // （サイドメニューの「看板」はこのクエリ付きで遷移してくる）。
  const searchParams = useSearchParams();
  const view: 'list' | 'board' =
    searchParams.get('view') === 'board' ? 'board' : 'list';

  // フィルタ
  const [filterStatus, setFilterStatus] = useKeptState<string>('filterStatus', 'ALL');
  const [filterAssignee, setFilterAssignee] = useKeptState<string>('filterAssignee', 'ALL');
  const [filterMilestone, setFilterMilestone] = useKeptState<string>('filterMilestone', 'ALL');
  const [filterCategory, setFilterCategory] = useKeptState<string>('filterCategory', 'ALL');
  const [filterIssueType, setFilterIssueType] = useKeptState<string>('filterIssueType', 'ALL');
  const [filterSprint, setFilterSprint] = useKeptState<string>('filterSprint', 'ALL');
  const [query, setQuery] = useKeptState('query', '');
  const [moreFilters, setMoreFilters] = useKeptState('moreFilters', false);
  const showMoreFilters =
    moreFilters || filterMilestone !== 'ALL' || filterCategory !== 'ALL' || filterSprint !== 'ALL';
  // 一覧のカラムソート（null = 手動順 order のまま）
  const [sortKey, setSortKey] = useKeptState<TaskSortKey | null>('sortKey', null);
  const [sortDir, setSortDir] = useKeptState<TaskSortDir>('sortDir', 'asc');

  // ダイアログ
  const [dialogOpen, setDialogOpen] = useState(false);
  // Backlog CSV 取込ダイアログ
  const [importHubOpen, setImportHubOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [jiraImportOpen, setJiraImportOpen] = useState(false);
  const [excelImportOpen, setExcelImportOpen] = useState(false);

  // 取り込み元の選択 → 対応するダイアログを開く。
  const handleSelectImport = (source: ImportSource) => {
    setImportHubOpen(false);
    if (source === 'backlog') setImportOpen(true);
    else if (source === 'jira') setJiraImportOpen(true);
    else if (source === 'excel') setExcelImportOpen(true);
  };
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState<FormState>(emptyForm);
  const [error, setError] = useState<string | null>(null);

  // ---------------------------------------------------------------------
  // データ取得
  // ---------------------------------------------------------------------
  // 全画面の読み込み表示は最初の 1 回だけ。更新のたびに出すと、
  // 開いているダイアログ（取り込み結果など）が閉じてしまう。
  const fetchAll = useCallback(async () => {
    try {
      const [data, roleList, nodeList] = await Promise.all([
        tasksApi.list(projectId),
        tasksApi.listRoles(projectId).catch(() => [] as TaskRole[]),
        tasksApi.listIssueNodes(projectId).catch(() => [] as IssueNodeRef[]),
      ]);
      setTasks(data.tasks ?? []);
      setDependencies(data.dependencies ?? []);
      setRoles(roleList ?? []);
      setIssueNodes(nodeList ?? []);
    } catch (err) {
      showError('タスクの読込に失敗しました', err);
    } finally {
      setLoading(false);
    }
  }, [projectId, showError]);

  useEffect(() => {
    fetchAll();
  }, [fetchAll]);

  // ---------------------------------------------------------------------
  // 派生データ
  // ---------------------------------------------------------------------
  const tree = useMemo(() => buildTaskTree(tasks), [tasks]);
  // WBS 番号は手動順（order）ベースで採番し、ソート中も番号が変わらないようにする
  const wbs = useMemo(() => computeWbsNumbers(tree), [tree]);
  // ソート指定があれば兄弟間を並べ替えた表示用ツリーを使う（階層は保持）
  const displayTree = useMemo(
    () => (sortKey ? sortTaskTree(tree, sortKey, sortDir) : tree),
    [tree, sortKey, sortDir]
  );
  const orderedNodes = useMemo(() => flattenTaskTree(displayTree), [displayTree]);

  // ヘッダクリック: 昇順 → 降順 → 解除 のトグル
  const toggleSort = (key: TaskSortKey) => {
    if (sortKey !== key) {
      setSortKey(key);
      setSortDir('asc');
    } else if (sortDir === 'asc') {
      setSortDir('desc');
    } else {
      setSortKey(null);
      setSortDir('asc');
    }
  };

  const roleNameById = useMemo(() => {
    const m = new Map<string, string>();
    roles.forEach((r) => m.set(r.id, r.name));
    return m;
  }, [roles]);

  const taskTitleById = useMemo(() => {
    const m = new Map<string, string>();
    tasks.forEach((t) => m.set(t.id, t.title));
    return m;
  }, [tasks]);

  // エピック（issueType=EPIC）一覧と id→タイトル（一覧の「エピック」列・フォームの選択肢用）
  const epicTasks = useMemo(
    () =>
      tasks
        .filter((t) => taskIssueTypeOf(t) === 'EPIC')
        .sort(
          (a, b) => a.order - b.order || a.title.localeCompare(b.title, 'ja')
        ),
    [tasks]
  );

  const epicTitleById = useMemo(() => {
    const m = new Map<string, string>();
    epicTasks.forEach((t) => m.set(t.id, t.title));
    return m;
  }, [epicTasks]);

  // スプリント候補（空でないものを昇順）
  const sprintOptions = useMemo(() => {
    const set = new Set<string>();
    tasks.forEach((t) => {
      if (t.sprint) set.add(t.sprint);
    });
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'ja'));
  }, [tasks]);

  const issueNodeById = useMemo(() => {
    const m = new Map<string, IssueNodeRef>();
    issueNodes.forEach((n) => m.set(n.id, n));
    return m;
  }, [issueNodes]);

  // 後続→先行の対応（特定タスクの先行タスク・依存IDを引く）
  const depsBySuccessor = useMemo(() => {
    const m = new Map<string, TaskDependency[]>();
    dependencies.forEach((d) => {
      const arr = m.get(d.successorId) ?? [];
      arr.push(d);
      m.set(d.successorId, arr);
    });
    return m;
  }, [dependencies]);

  const assigneeOptions = useMemo(() => {
    const set = new Set<string>();
    tasks.forEach((t) => {
      if (t.assigneeName) set.add(t.assigneeName);
    });
    return Array.from(set).sort();
  }, [tasks]);

  const categoryOptions = useMemo(() => {
    const set = new Set<string>();
    tasks.forEach((t) => {
      if (t.category) set.add(t.category);
    });
    return Array.from(set).sort();
  }, [tasks]);

  const milestoneOptions = useMemo(
    () =>
      Array.from(
        new Set(tasks.map((t) => t.milestone).filter((m): m is string => !!m))
      ).sort(),
    [tasks]
  );

  // フィルタにマッチする id 集合。子だけがマッチした場合は祖先も表示できるよう
  // ツリー構造（インデント）を保つため、マッチした行とその祖先を残す。
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const matches = (t: Task) => {
      if (filterStatus !== 'ALL' && t.status !== filterStatus) return false;
      if (filterAssignee !== 'ALL' && (t.assigneeName ?? '') !== filterAssignee)
        return false;
      if (filterMilestone === 'YES' && !t.milestone) return false;
      if (filterMilestone === 'NO' && t.milestone) return false;
      if (filterCategory !== 'ALL' && (t.category ?? '') !== filterCategory)
        return false;
      if (filterIssueType !== 'ALL' && taskIssueTypeOf(t) !== filterIssueType)
        return false;
      if (filterSprint !== 'ALL' && (t.sprint ?? '') !== filterSprint)
        return false;
      if (q) {
        const hay = `${t.title} ${t.description ?? ''} ${
          t.assigneeName ?? ''
        } ${t.category ?? ''} ${t.sprint ?? ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    };

    const anyFilter =
      filterStatus !== 'ALL' ||
      filterAssignee !== 'ALL' ||
      filterMilestone !== 'ALL' ||
      filterCategory !== 'ALL' ||
      filterIssueType !== 'ALL' ||
      filterSprint !== 'ALL' ||
      q.length > 0;

    if (!anyFilter) return null; // null = 全件表示

    return filterTasksWithAncestors(tasks, matches);
  }, [
    tasks,
    filterStatus,
    filterAssignee,
    filterMilestone,
    filterCategory,
    filterIssueType,
    filterSprint,
    query,
  ]);

  const rows = useMemo(
    () =>
      orderedNodes.filter((n) => filtered === null || filtered.visible.has(n.id)),
    [orderedNodes, filtered]
  );

  const [taskColumnSizing, setTaskColumnSizing] = useTableWidthState('tasks');
  const cellText = useCellText('tasks', { initial: 'line' });
  const taskGrid = useReactTable({
    data: rows,
    columns: taskGridColumnDefs,
    getCoreRowModel: getCoreRowModel(),
    columnResizeMode: 'onChange',
    state: { columnSizing: taskColumnSizing },
    onColumnSizingChange: setTaskColumnSizing,
  });
  const taskTable = useRef<HTMLTableElement>(null);
  const taskRoom = useRoomWidth(taskTable);
  const taskColumns = taskGrid.getVisibleLeafColumns();
  const taskWidths = fillWidths(taskColumns.map((column) => column.getSize()), taskRoom);
  const taskWidthOf = (id: string) => taskWidths[taskColumns.findIndex((column) => column.id === id)];

  // ボード用：表示中タスク（フィルタ後）を状態ごとにグルーピング。
  // サブタスクも含めフラットに、それぞれの状態カラムへ並べる。
  // 階層を見せないので、条件に合わない祖先は出さない。
  const tasksByStatus = useMemo(() => {
    const map: Record<TaskStatus, TaskTreeNode[]> = {
      OPEN: [],
      IN_PROGRESS: [],
      RESOLVED: [],
      CLOSED: [],
    };
    for (const node of rows) {
      if (filtered && !filtered.matched.has(node.id)) continue;
      map[node.status]?.push(node);
    }
    return map;
  }, [rows, filtered]);

  const hasActiveFilters =
    filterStatus !== 'ALL' ||
    filterAssignee !== 'ALL' ||
    filterMilestone !== 'ALL' ||
    filterCategory !== 'ALL' ||
    filterIssueType !== 'ALL' ||
    filterSprint !== 'ALL' ||
    query.trim().length > 0;

  const resetFilters = () => {
    setFilterStatus('ALL');
    setFilterAssignee('ALL');
    setFilterMilestone('ALL');
    setFilterCategory('ALL');
    setFilterIssueType('ALL');
    setFilterSprint('ALL');
    setQuery('');
  };

  // ---------------------------------------------------------------------
  // ダイアログ操作
  // ---------------------------------------------------------------------
  const openCreate = (parentId?: string) => {
    if (!canEdit) return;
    setEditingId(null);
    setForm({ ...emptyForm, parentId: parentId ?? '' });
    setError(null);
    setDialogOpen(true);
  };

  const openEdit = (task: Task) => {
    setEditingId(task.id);
    const preds = (depsBySuccessor.get(task.id) ?? []).map(
      (d) => d.predecessorId
    );
    setForm({
      title: task.title,
      description: task.description ?? '',
      status: task.status,
      priority: task.priority,
      issueType: taskIssueTypeOf(task),
      epicId: task.epicId ?? '',
      storyPoints: task.storyPoints != null ? String(task.storyPoints) : '',
      sprint: task.sprint ?? '',
      parentId: task.parentId ?? '',
      assigneeName: task.assigneeName ?? '',
      assigneeRoleId: task.assigneeRoleId ?? '',
      startDate: task.startDate ? task.startDate.slice(0, 10) : '',
      dueDate: task.dueDate ? task.dueDate.slice(0, 10) : '',
      progress: task.progress ?? 0,
      estimatedHours:
        task.estimatedHours != null ? String(task.estimatedHours) : '',
      actualHours: task.actualHours != null ? String(task.actualHours) : '',
      milestone: task.milestone ?? '',
      category: task.category ?? '',
      predecessorIds: preds,
      issueNodeId: task.issueNodeId ?? '',
    });
    setError(null);
    setDialogOpen(true);
  };

  // 親セレクトの選択肢：編集中タスク自身とその子孫を除外（循環防止）
  const parentOptions = useMemo(() => {
    const excluded = editingId
      ? (() => {
          const d = collectDescendantIds(tasks, editingId);
          d.add(editingId);
          return d;
        })()
      : new Set<string>();
    return orderedNodes
      .filter((n) => !excluded.has(n.id))
      .map((n) => ({ value: n.id, label: `${wbs.get(n.id) ?? ''} ${n.title}` }));
  }, [orderedNodes, editingId, tasks, wbs]);

  // エピック選択肢：種別 EPIC のタスク。編集中タスク自身は除外（自己参照防止）。
  const epicOptions = useMemo(
    () =>
      epicTasks
        .filter((e) => e.id !== editingId)
        .map((e) => ({ value: e.id, label: e.title })),
    [epicTasks, editingId]
  );

  // 先行タスク候補：自分自身・子孫と、選んだ親・その祖先を除外
  const unselectablePredecessors = useMemo(
    () => unselectablePredecessorIds(tasks, editingId, form.parentId),
    [tasks, editingId, form.parentId]
  );
  const predecessorOptions = useMemo(
    () =>
      orderedNodes
        .filter((n) => !unselectablePredecessors.has(n.id))
        .map((n) => ({ value: n.id, label: `${wbs.get(n.id) ?? ''} ${n.title}` })),
    [orderedNodes, unselectablePredecessors, wbs]
  );

  const buildPayload = () => ({
    title: form.title.trim(),
    description: form.description.trim() || null,
    status: form.status,
    priority: form.priority,
    issueType: form.issueType,
    // 種別が EPIC のタスクはエピックに属さない（自己参照防止）
    epicId: form.issueType === 'EPIC' ? null : form.epicId || null,
    storyPoints: form.storyPoints === '' ? null : Number(form.storyPoints),
    sprint: form.sprint.trim() || null,
    parentId: form.parentId || null,
    assigneeName: form.assigneeName.trim() || null,
    assigneeRoleId: form.assigneeRoleId || null,
    startDate: form.startDate || null,
    dueDate: form.dueDate || null,
    progress: clampProgress(form.progress),
    estimatedHours:
      form.estimatedHours === '' ? null : Number(form.estimatedHours),
    actualHours: form.actualHours === '' ? null : Number(form.actualHours),
    milestone: form.milestone.trim() || null,
    category: form.category.trim() || null,
    issueNodeId: form.issueNodeId || null,
  });

  // 依存関係（先行タスク）の差分を反映
  const syncDependencies = async (successorId: string) => {
    const existing = depsBySuccessor.get(successorId) ?? [];
    const existingIds = new Set(existing.map((d) => d.predecessorId));
    // 選んだ後に親を変えて候補から外れたものは含めない
    const target = new Set(
      form.predecessorIds.filter((id) => !unselectablePredecessors.has(id))
    );

    const toAdd = Array.from(target).filter((id) => !existingIds.has(id));
    const toRemove = existing.filter((d) => !target.has(d.predecessorId));

    await Promise.all([
      ...toAdd.map((predId) => tasksApi.addDep(successorId, predId)),
      ...toRemove.map((d) => tasksApi.removeDep(d.id)),
    ]);
  };

  const handleSave = async () => {
    if (!canEdit) return;
    if (!form.title.trim()) {
      setError('タイトルは必須です');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      if (editingId) {
        await tasksApi.update(editingId, buildPayload());
        await syncDependencies(editingId);
      } else {
        const created = await tasksApi.create(projectId, buildPayload());
        // 作成直後に編集モードへ切り替える。先行タスクの保存に失敗して「保存」を
        // 押し直しても、同じタスクの更新になり二重に作られない。
        setEditingId(created.id);
        await syncDependencies(created.id);
      }
      setDialogOpen(false);
      await fetchAll();
    } catch (err: any) {
      setError(err?.message || '保存に失敗しました');
      // 途中まで保存された内容を取り込み、押し直したときの差分を正しくする
      await fetchAll();
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (task: Task) => {
    if (!canEdit) return;
    if (
      !confirm(
        `「${task.title}」を削除しますか？\nサブタスクがある場合は併せて削除される可能性があります。`
      )
    )
      return;
    try {
      await tasksApi.delete(task.id);
      await fetchAll();
    } catch (err) {
      showError('タスクを削除できませんでした', err);
    }
  };

  const handleInlineStatus = async (task: Task, status: TaskStatus) => {
    if (!canEdit) return;
    // 楽観的更新
    setTasks((prev) =>
      prev.map((t) => (t.id === task.id ? { ...t, status } : t))
    );
    try {
      await tasksApi.update(task.id, { status });
    } catch (err) {
      showError('状態を変更できませんでした', err);
      await fetchAll();
    }
  };

  // ボードでカードを別の状態カラムへドロップしたとき：状態を楽観的更新→失敗時はロールバック
  const handleBoardDragEnd = async (result: DropResult) => {
    if (!canEdit) return;
    const { destination, source, draggableId } = result;
    if (!destination) return;
    if (
      destination.droppableId === source.droppableId &&
      destination.index === source.index
    ) {
      return;
    }
    const newStatus = destination.droppableId as TaskStatus;
    if (!TASK_STATUSES.includes(newStatus)) return;

    const current = tasks.find((t) => t.id === draggableId);
    if (!current || current.status === newStatus) return; // 同一カラム内の並べ替えはローカル状態のみ

    const prevStatus = current.status;
    setTasks((prev) =>
      prev.map((t) => (t.id === draggableId ? { ...t, status: newStatus } : t))
    );
    try {
      await tasksApi.update(draggableId, { status: newStatus });
    } catch (err) {
      showError('状態を変更できませんでした', err);
      // ロールバック
      setTasks((prev) =>
        prev.map((t) =>
          t.id === draggableId ? { ...t, status: prevStatus } : t
        )
      );
    }
  };

  // ---------------------------------------------------------------------
  // 描画
  // ---------------------------------------------------------------------
  if (loading) {
    return (
      <div className="flex items-center justify-center h-[400px]">
        <Loader2 className="w-8 h-8 animate-spin text-blue-600" />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="タスク管理"
        description="タスクを親子関係で整理し、状態・担当・期限を管理します。"
        help="タスクを親子（WBS）構造で管理します。マイルストーンや先行タスク（依存関係）も登録でき、ガントチャートと連動します。"
        backHref={`/dashboard/projects/${projectId}`}
        tabs={
          <>
            <TaskViewNav projectId={projectId} current={view} />
            <TaskDraftLink projectId={projectId} />
          </>
        }
        toolbar={
          <>
            <BarSearch label="タスクを検索" value={query} onChange={setQuery} placeholder="キーワードで検索（タイトル・説明・担当・カテゴリ）" />
            <BarFilter
              label="状態"
              value={filterStatus}
              onChange={setFilterStatus}
              items={[{ value: 'ALL', label: 'すべて' }, ...TASK_STATUSES.map((s) => ({ value: s as string, label: taskStatusLabels[s].label }))]}
            />
            <PickField
              label="絞込対象の担当"
              options={textOptions(assigneeOptions)}
              value={filterAssignee === 'ALL' ? '' : filterAssignee}
              onChange={(v) => setFilterAssignee(v || 'ALL')}
              emptyLabel="すべての担当"
              className="h-8 w-auto max-w-[11rem] text-xs"
            />
            <BarFilter
              label="種別"
              value={filterIssueType}
              onChange={setFilterIssueType}
              items={[{ value: 'ALL', label: 'すべて' }, ...TASK_ISSUE_TYPES.map((it) => ({ value: it as string, label: taskIssueTypeLabels[it].label }))]}
            />
            {showMoreFilters ? (
              <>
                <BarFilter
                  label="マイルストーン"
                  value={filterMilestone}
                  onChange={setFilterMilestone}
                  items={[
                    { value: 'ALL', label: 'すべて' },
                    { value: 'YES', label: 'マイルストーンのみ' },
                    { value: 'NO', label: '通常タスクのみ' },
                  ]}
                />
                <PickField
                  label="絞込対象のカテゴリ"
                  options={textOptions(categoryOptions)}
                  value={filterCategory === 'ALL' ? '' : filterCategory}
                  onChange={(v) => setFilterCategory(v || 'ALL')}
                  emptyLabel="すべてのカテゴリ"
                  className="h-8 w-auto max-w-[11rem] text-xs"
                />
                <PickField
                  label="絞込対象のスプリント"
                  options={textOptions(sprintOptions)}
                  value={filterSprint === 'ALL' ? '' : filterSprint}
                  onChange={(v) => setFilterSprint(v || 'ALL')}
                  emptyLabel="すべてのスプリント"
                  className="h-8 w-auto max-w-[11rem] text-xs"
                />
              </>
            ) : (
              <button type="button" onClick={() => setMoreFilters(true)} className="h-8 rounded-md px-2 text-xs text-gray-600 hover:bg-gray-100">
                その他の条件
              </button>
            )}
            {hasActiveFilters && (
              <button type="button" onClick={resetFilters} className="inline-flex h-8 items-center gap-1 rounded-md px-2 text-xs text-gray-600 hover:bg-gray-100">
                <X className="h-3.5 w-3.5" aria-hidden="true" />
                クリア
              </button>
            )}
          </>
        }
        actions={
          <>
            <HowToPanel
              steps={[
                '「タスクを追加」でタイトル・状態・優先度・担当・期限・進捗などを入力します。',
                '種別（EPIC/STORY/TASK/SUBTASK/BUG）・エピック・SP（ストーリーポイント）・スプリントを設定すると、アジャイル（エピックボード）で集計されます。',
                '親タスクを選択するとサブタスクになり、WBS 番号（例 1.2.3）付きでインデント表示されます。',
                '先行タスクを指定すると依存関係が登録され、ガント／WBS 画面に反映されます。',
                '各行の状態バッジでステータスを変更、鉛筆で編集、ゴミ箱で削除できます。',
                '上部の「一覧／ボード／ガント／アジャイル」で表示を切り替えられます。ボードではカードを別の列にドラッグして状態を変更できます（スマホではカード下の状態セレクトで変更）。',
                '上部で、状態・担当・マイルストーン・カテゴリ・種別・スプリント・キーワードによる絞込ができます。',
              ]}
            />
            <ManualButton feature="tasks" />
            <FeatureSectionIo
              projectId={projectId}
              sectionKey="tasks"
              label="タスク"
              canEdit={canEdit}
              onDone={() => void fetchAll()}
            />
            {canEdit && (
              <HeaderMenuAction
                label="他のツールから取込"
                hint="Backlog・Jira のCSVと、Excel"
                icon={Download}
                onSelect={() => setImportHubOpen(true)}
              />
            )}
            {canEdit && (
              <Button
                onClick={() => openCreate()}
                size="sm"
                className="h-8 gap-1"
              >
                <Plus className="h-4 w-4" />
                タスクを追加
              </Button>
            )}
          </>
        }
      />

      {/* 一覧 / ボード */}
      {tasks.length === 0 ? (
        <Card className="bg-white border-gray-200">
          <CardContent className="flex flex-col items-center justify-center py-12">
            <div className="w-16 h-16 rounded-full bg-gray-100 flex items-center justify-center mb-4">
              <ListTodo className="h-8 w-8 text-gray-400" />
            </div>
            <p className="text-gray-500 mb-2">タスクがありません</p>
            <Button
              onClick={() => openCreate()}
              className="bg-blue-600 hover:bg-blue-700 gap-1.5"
            >
              <Plus className="h-4 w-4" />
              タスクを追加
            </Button>
          </CardContent>
        </Card>
      ) : view === 'board' ? (
        <KanbanBoard
          tasksByStatus={tasksByStatus}
          wbs={wbs}
          roleNameById={roleNameById}
          onDragEnd={handleBoardDragEnd}
          onStatusChange={handleInlineStatus}
        />
      ) : (
        <Card className="bg-white border-gray-200 overflow-hidden">
          {cellText.choice}
          {cellText.tip}
          <div className="max-w-full overflow-x-auto">
            <table
              {...cellText.tableProps}
              ref={taskTable}
              data-sized=""
              className="table-fixed text-sm"
              style={{ width: taskWidths.reduce((total, width) => total + width, 0) }}
            >
              <thead className="sticky top-0 z-10">
                {taskGrid.getHeaderGroups().map((headerGroup) => (
                  <tr
                    key={headerGroup.id}
                    className="border-b border-gray-200 bg-slate-50 text-left text-xs font-medium text-gray-500"
                  >
                    {headerGroup.headers.map((header) => {
                      const columnId = header.column.id;
                      const key = columnId as TaskSortKey;
                      const sortable = sortableTaskGridColumns.has(key);
                      const label = String(header.column.columnDef.header ?? '');
                      return (
                        <th
                          key={header.id}
                          className="group/header relative h-9 border-r border-gray-200 px-3 last:border-r-0"
                          style={{ width: taskWidthOf(columnId) }}
                          aria-sort={
                            sortable
                              ? taskGridAriaSort(key, sortKey, sortDir)
                              : undefined
                          }
                        >
                          {sortable ? (
                            <button
                              type="button"
                              onClick={() => toggleSort(key)}
                              className="inline-flex max-w-full items-center gap-1 hover:text-gray-800"
                              title={
                                sortKey === key
                                  ? sortDir === 'asc'
                                    ? '降順に切替'
                                    : 'ソート解除（手動順に戻す）'
                                  : `${label}で昇順ソート`
                              }
                            >
                              <span className="truncate">{label}</span>
                              {sortKey === key ? (
                                sortDir === 'asc' ? (
                                  <ArrowUp className="h-3 w-3 shrink-0 text-blue-600" />
                                ) : (
                                  <ArrowDown className="h-3 w-3 shrink-0 text-blue-600" />
                                )
                              ) : (
                                <ArrowUpDown className="h-3 w-3 shrink-0 opacity-40" />
                              )}
                            </button>
                          ) : (
                            <span
                              className={
                                columnId === 'storyPoints' || columnId === 'actions'
                                  ? 'block text-right'
                                  : ''
                              }
                            >
                              {label}
                            </span>
                          )}
                          {header.column.getCanResize() ? (
                            <button
                              type="button"
                              aria-label={`${label}列の幅を変更`}
                              title="ドラッグで列幅変更・ダブルクリックで初期幅に戻す"
                              onPointerDown={(e) => {
                                e.preventDefault();
                                const at = taskColumns.findIndex((column) => column.id === columnId);
                                const resize = (width: number) =>
                                  setTaskColumnSizing(
                                    Object.fromEntries(dragWidths(taskWidths, at, width, taskRoom).map((size, i) => [taskColumns[i].id, size])),
                                  );
                                dragColumn({
                                  within: e.currentTarget,
                                  startX: e.clientX,
                                  from: taskWidthOf(columnId),
                                  min: header.column.columnDef.minSize ?? 48,
                                  onWidth: resize,
                                  onEnd: resize,
                                });
                              }}
                              onDoubleClick={() => header.column.resetSize()}
                              className="absolute -right-1 top-0 z-10 h-full w-2 cursor-col-resize touch-none select-none after:absolute after:left-1/2 after:top-1 after:h-7 after:w-px after:bg-gray-300 hover:after:bg-blue-500 active:after:bg-blue-600"
                            />
                          ) : null}
                        </th>
                      );
                    })}
                  </tr>
                ))}
              </thead>
              <tbody>
                {rows.length === 0 ? (
                  <tr>
                    <td
                      colSpan={11}
                      className="px-3 py-8 text-center text-gray-400"
                    >
                      条件に一致するタスクがありません
                    </td>
                  </tr>
                ) : (
                  rows.map((node) => {
                    const status = taskStatusLabels[node.status];
                    const priority = taskPriorityLabels[node.priority];
                    const depth = node.depth;
                    const assignee =
                      node.assigneeName ||
                      (node.assigneeRoleId
                        ? roleNameById.get(node.assigneeRoleId)
                        : '') ||
                      '';
                    const predecessorTitles = (
                      depsBySuccessor.get(node.id) ?? []
                    ).map(
                      (dependency) =>
                        taskTitleById.get(dependency.predecessorId) ?? '?',
                    );
                    const originNode = node.issueNodeId
                      ? issueNodeById.get(node.issueNodeId)
                      : undefined;
                    const originLabel =
                      originNode?.label ?? node.issueNodeLabel ?? null;
                    const originKind =
                      originNode?.kind ?? node.issueNodeKind ?? null;
                    return (
                      <tr
                        key={node.id}
                        className="group h-11 border-b border-gray-100 hover:bg-blue-50/40"
                      >
                        {/* 状態（インライン変更） */}
                        <td className="overflow-hidden px-3 py-1 align-middle">
                          <Select
                            value={node.status}
                            disabled={!canEdit}
                            onValueChange={(v) =>
                              handleInlineStatus(node, v as TaskStatus)
                            }
                          >
                            <SelectTrigger
                              className={`h-7 px-2 text-xs border ${status.color}`}
                            >
                              <span className="flex items-center gap-1.5">
                                <span
                                  className={`h-1.5 w-1.5 rounded-full ${status.dot}`}
                                />
                                {status.label}
                              </span>
                            </SelectTrigger>
                            <SelectContent className="bg-white">
                              {TASK_STATUSES.map((s) => (
                                <SelectItem key={s} value={s}>
                                  {taskStatusLabels[s].label}
                                </SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                        </td>

                        {/* 種別/優先度 */}
                        <td className="overflow-hidden px-3 py-1 align-middle">
                          <span
                            className={`inline-flex items-center rounded border px-1.5 py-0.5 text-xs ${priority.color}`}
                          >
                            {priority.label}
                          </span>
                        </td>

                        {/* タイトル（WBS番号＋インデント） */}
                        <td className="overflow-hidden px-3 py-1 align-middle">
                          <div
                            className="flex min-w-0 items-center gap-1.5"
                            style={{ paddingLeft: Math.min(depth, 6) * 14 }}
                          >
                            <span className="shrink-0 font-mono text-[11px] tabular-nums text-gray-400">
                              {wbs.get(node.id)}
                            </span>
                            {node.milestone ? (
                              <span title={`マイルストーン: ${node.milestone}`}>
                                <Flag className="h-3.5 w-3.5 shrink-0 text-amber-500" />
                              </span>
                            ) : null}
                            <Link
                              href={`./tasks/${node.id}`}
                              className="min-w-0 flex-1 font-medium text-gray-900 hover:text-blue-600 hover:underline"
                            >
                              <span className="block truncate">
                                  {node.title}
                              </span>
                            </Link>
                            {node.category ? (
                              <span className="max-w-24 shrink-0 rounded bg-gray-100 px-1.5 py-0.5 text-[10px] text-gray-500">
                                <span className="block truncate">
                                  {node.category}
                                </span>
                              </span>
                            ) : null}
                            {predecessorTitles.length > 0 ? (
                              <span
                                className="shrink-0 text-[10px] text-gray-400"
                                title={`先行: ${predecessorTitles.join(', ')}`}
                              >
                                先行{predecessorTitles.length}
                              </span>
                            ) : null}
                            {node.issueNodeId && originLabel && originKind ? (
                              originNode?.treeId ? (
                                <Link
                                  href={`/dashboard/projects/${projectId}/issue-trees/${originNode.treeId}`}
                                  className="shrink-0 text-gray-400 hover:text-blue-600"
                                  title={`由来: ${issueNodeKindMeta(originKind).label} ${originLabel}`}
                                >
                                  <GitBranch className="h-3.5 w-3.5" />
                                </Link>
                              ) : (
                                <span
                                  className="shrink-0 text-gray-400"
                                  title={`由来: ${issueNodeKindMeta(originKind).label} ${originLabel}`}
                                >
                                  <GitBranch className="h-3.5 w-3.5" />
                                </span>
                              )
                            ) : null}
                          </div>
                        </td>

                        {/* 担当 */}
                        <td className="overflow-hidden px-3 py-1 align-middle text-gray-700">
                          {assignee ? (
                            <span className="flex min-w-0 items-center gap-1.5">
                              <UserAvatar name={assignee} size={18} />
                              <span className="block truncate">
                                {assignee}
                              </span>
                            </span>
                          ) : (
                            <span className="text-gray-300">未割当</span>
                          )}
                        </td>

                        {/* 期限 */}
                        <td className="overflow-hidden px-3 py-1 align-middle text-gray-600 tabular-nums">
                          {node.dueDate ? node.dueDate.slice(0, 10) : '-'}
                        </td>

                        {/* 進捗 */}
                        <td className="overflow-hidden px-3 py-1 align-middle">
                          <div className="flex items-center gap-2">
                            <div className="h-1.5 flex-1 rounded-full bg-gray-100">
                              <div
                                className="h-1.5 rounded-full bg-blue-500"
                                style={{
                                  width: `${clampProgress(node.progress)}%`,
                                }}
                              />
                            </div>
                            <span className="w-9 text-right text-[11px] text-gray-500 tabular-nums">
                              {clampProgress(node.progress)}%
                            </span>
                          </div>
                        </td>

                        {/* 種別（issueType バッジ） */}
                        <td className="overflow-hidden px-3 py-1 align-middle">
                          {(() => {
                            const it = taskIssueTypeOf(node);
                            const meta = taskIssueTypeMeta(it);
                            return (
                              <span
                                className={`inline-flex items-center rounded border px-1.5 py-0.5 text-[11px] font-medium ${meta.color}`}
                              >
                                {meta.label}
                              </span>
                            );
                          })()}
                        </td>

                        {/* エピック名 */}
                        <td className="overflow-hidden px-3 py-1 align-middle text-gray-600">
                          {node.epicId && epicTitleById.get(node.epicId) ? (
                            <span className="block truncate">
                              {epicTitleById.get(node.epicId)}
                            </span>
                          ) : (
                            <span className="text-gray-300">-</span>
                          )}
                        </td>

                        {/* SP（ストーリーポイント） */}
                        <td className="overflow-hidden px-3 py-1 text-right align-middle text-gray-600 tabular-nums">
                          {node.storyPoints != null ? (
                            formatSp(node.storyPoints)
                          ) : (
                            <span className="text-gray-300">-</span>
                          )}
                        </td>

                        {/* スプリント */}
                        <td className="overflow-hidden px-3 py-1 align-middle">
                          {node.sprint ? (
                            <span className="block rounded border border-indigo-200 bg-indigo-50 px-1.5 py-0.5 text-[11px] text-indigo-600">
                              <span className="block truncate">
                                {node.sprint}
                              </span>
                            </span>
                          ) : (
                            <span className="text-gray-300">-</span>
                          )}
                        </td>

                        {/* 操作 */}
                        <td className="overflow-hidden px-3 py-1 align-middle">
                          <div className="flex justify-end gap-1 transition-opacity group-hover:opacity-100 sm:opacity-0">
                            <Button
                              variant="ghost"
                              size="sm"
                              className="h-7 w-7 p-0"
                              title="サブタスクを追加"
                              onClick={() => openCreate(node.id)}
                            >
                              <Plus className="h-4 w-4" />
                            </Button>
                            <Button
                              variant="ghost"
                              size="sm"
                              className="h-7 w-7 p-0"
                              title="編集"
                              onClick={() => openEdit(node)}
                            >
                              <Pencil className="h-4 w-4" />
                            </Button>
                            <Button
                              variant="ghost"
                              size="sm"
                              className="h-7 w-7 p-0 text-red-500 hover:bg-red-50 hover:text-red-600"
                              title="削除"
                              onClick={() => handleDelete(node)}
                            >
                              <Trash2 className="h-4 w-4" />
                            </Button>
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
                <DeletedRows deleted={deleted} colSpan={11} query={query} />
              </tbody>
            </table>
          </div>
        </Card>
      )}

      <DeletedToggle deleted={deleted} />
      {tasks.length === 0 && <DeletedList deleted={deleted} query={query} />}
      {/* 作成/編集ダイアログ */}
      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent size="lg">
          <DialogHeader>
            <DialogTitle className="text-gray-900">
              {editingId ? 'タスクを編集' : 'タスクを追加'}
            </DialogTitle>
            <DialogDescription className="sr-only">
              タイトル・状態・担当・期限・進捗・依存関係を設定します
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4 py-2">
            <Field label="タイトル">
              <Input
                placeholder="例：在庫マスタの設計"
                value={form.title}
                onChange={(e) => setForm({ ...form, title: e.target.value })}
                className="bg-white border-gray-300"
              />
            </Field>

            <Field label="説明">
              <Textarea
                placeholder="タスクの詳細..."
                value={form.description}
                onChange={(e) =>
                  setForm({ ...form, description: e.target.value })
                }
                className="bg-white border-gray-300 min-h-[70px]"
              />
            </Field>

            <div className="grid grid-cols-2 gap-4">
              <Field label="状態">
                <Select
                  value={form.status}
                  onValueChange={(v) =>
                    setForm({ ...form, status: v as TaskStatus })
                  }
                >
                  <SelectTrigger className="bg-white border-gray-300">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent className="bg-white">
                    {TASK_STATUSES.map((s) => (
                      <SelectItem key={s} value={s}>
                        {taskStatusLabels[s].label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </Field>

              <Field label="優先度">
                <Select
                  value={form.priority}
                  onValueChange={(v) =>
                    setForm({ ...form, priority: v as TaskPriority })
                  }
                >
                  <SelectTrigger className="bg-white border-gray-300">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent className="bg-white">
                    {TASK_PRIORITIES.map((p) => (
                      <SelectItem key={p} value={p}>
                        {taskPriorityLabels[p].label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </Field>
            </div>

            {/* アジャイル: 種別 / エピック / SP / スプリント */}
            <div className="grid grid-cols-2 gap-4">
              <Field
                label="種別"
                help="EPIC（大きな単位）/ STORY / TASK / SUBTASK / BUG / OTHER。EPIC はエピックボードのグループになります。"
              >
                <Select
                  value={form.issueType}
                  onValueChange={(v) =>
                    setForm({
                      ...form,
                      issueType: v as TaskIssueType,
                      // EPIC を選んだら所属エピックはクリア（自己参照防止）
                      epicId: v === 'EPIC' ? '' : form.epicId,
                    })
                  }
                >
                  <SelectTrigger className="bg-white border-gray-300">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent className="bg-white">
                    {TASK_ISSUE_TYPES.map((it) => (
                      <SelectItem key={it} value={it}>
                        {taskIssueTypeLabels[it].label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </Field>

              <Field
                label="エピック"
                help="このタスクが属するエピック（種別 EPIC のタスク）を選択します。種別が EPIC のときは選択できません。"
              >
                <PickField
                  label="エピック"
                  options={epicOptions}
                  value={form.epicId}
                  onChange={(epicId) => setForm({ ...form, epicId })}
                  emptyLabel="（エピック未割当）"
                  disabled={form.issueType === 'EPIC'}
                />
              </Field>
            </div>

            <div className="grid grid-cols-2 gap-4">
              <Field
                label="ストーリーポイント（SP）"
                help="見積の相対値。エピックボードでエピックごとに合計されます。"
              >
                <Input
                  type="number"
                  min={0}
                  step={0.5}
                  placeholder="例：3"
                  value={form.storyPoints}
                  onChange={(e) =>
                    setForm({ ...form, storyPoints: e.target.value })
                  }
                  className="bg-white border-gray-300"
                />
              </Field>
              <Field
                label="スプリント"
                help="スプリント識別子（任意の文字列）。例：Sprint 1 / 2026-S1。"
              >
                <PickField
                  label="スプリント"
                  options={textOptions(sprintOptions)}
                  value={form.sprint}
                  onChange={(sprint) => setForm({ ...form, sprint })}
                  emptyLabel="（未設定）"
                  placeholder="例：Sprint 1"
                  allowNew
                />
              </Field>
            </div>

            <Field
              label="親タスク"
              help="選択するとサブタスクになります。自分自身とその子孫は選択できません。"
            >
              <PickField
                label="親タスク"
                options={parentOptions}
                value={form.parentId}
                onChange={(parentId) => setForm({ ...form, parentId })}
                emptyLabel="（トップレベル）"
              />
            </Field>

            <div className="grid grid-cols-2 gap-4">
              <Field label="担当（氏名）">
                <NameField
                  projectId={projectId}
                  from="person"
                  label="担当（氏名）"
                  value={form.assigneeName}
                  onChange={(assigneeName) => setForm({ ...form, assigneeName })}
                />
              </Field>

              <Field label="担当ロール">
                <PickField
                  label="担当ロール"
                  options={roleOptions(roles)}
                  value={form.assigneeRoleId}
                  onChange={(assigneeRoleId) => setForm({ ...form, assigneeRoleId })}
                  emptyLabel="（未選択）"
                />
              </Field>
            </div>

            <div className="grid grid-cols-2 gap-4">
              <Field label="開始日">
                <Input
                  type="date"
                  value={form.startDate}
                  onChange={(e) =>
                    setForm({ ...form, startDate: e.target.value })
                  }
                  className="bg-white border-gray-300"
                />
              </Field>
              <Field label="期限">
                <Input
                  type="date"
                  value={form.dueDate}
                  onChange={(e) =>
                    setForm({ ...form, dueDate: e.target.value })
                  }
                  className="bg-white border-gray-300"
                />
              </Field>
            </div>

            <Field label={`進捗（${clampProgress(form.progress)}%）`}>
              <input
                type="range"
                min={0}
                max={100}
                step={5}
                value={clampProgress(form.progress)}
                onChange={(e) =>
                  setForm({ ...form, progress: Number(e.target.value) })
                }
                className="w-full accent-blue-600"
              />
            </Field>

            <div className="grid grid-cols-2 gap-4">
              <Field label="予定工数（h）">
                <Input
                  type="number"
                  min={0}
                  step={0.5}
                  value={form.estimatedHours}
                  onChange={(e) =>
                    setForm({ ...form, estimatedHours: e.target.value })
                  }
                  className="bg-white border-gray-300"
                />
              </Field>
              <Field label="実績工数（h）">
                <Input
                  type="number"
                  min={0}
                  step={0.5}
                  value={form.actualHours}
                  onChange={(e) =>
                    setForm({ ...form, actualHours: e.target.value })
                  }
                  className="bg-white border-gray-300"
                />
              </Field>
            </div>

            <div className="grid grid-cols-2 gap-4">
              <Field label="カテゴリ">
                <PickField
                  label="カテゴリ"
                  options={textOptions(categoryOptions)}
                  value={form.category}
                  onChange={(category) => setForm({ ...form, category })}
                  emptyLabel="（なし）"
                  allowNew
                />
              </Field>
              <Field
                label="マイルストーン"
                help="節目の名前。開始日と期限が同じ日のタスクは、ガントに ◆ で表示されます。"
              >
                <PickField
                  label="マイルストーン"
                  options={textOptions(milestoneOptions)}
                  value={form.milestone}
                  onChange={(milestone) => setForm({ ...form, milestone })}
                  emptyLabel="（未設定）"
                  placeholder="例：要件定義完了"
                  allowNew
                />
              </Field>
            </div>

            <Field
              label="先行タスク（依存関係）"
              help="このタスクの前に完了している必要があるタスクを選択します。"
            >
              {predecessorOptions.length === 0 ? (
                <p className="text-xs text-gray-400">
                  選択できる他のタスクがありません
                </p>
              ) : (
                <PickManyField
                  label="先行タスク"
                  options={predecessorOptions}
                  // 親を変えて選べなくなったものは、保存もされないので見せない
                  values={form.predecessorIds.filter((id) => !unselectablePredecessors.has(id))}
                  onChange={(predecessorIds) => setForm({ ...form, predecessorIds })}
                />
              )}
            </Field>

            <Field
              label="関連ノード（打ち手/調査）"
              help="課題ツリーの「打ち手」や「なぜ/調査」ノードに紐付けると、このタスクの由来として表示されます。"
            >
              {issueNodes.length === 0 ? (
                <p className="text-xs text-gray-400">
                  紐付けできる課題ノードがありません（課題ツリーで打ち手・調査を作成してください）
                </p>
              ) : (
                <div className="flex items-center gap-2">
                  <PickField
                    label="関連ノード"
                    options={issueNodeOptions(issueNodes)}
                    value={form.issueNodeId}
                    onChange={(issueNodeId) => setForm({ ...form, issueNodeId })}
                    emptyLabel="（紐付けなし）"
                  />
                  {form.issueNodeId && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() => setForm({ ...form, issueNodeId: '' })}
                      className="shrink-0 gap-1 text-gray-500"
                    >
                      <X className="h-3.5 w-3.5" />
                      クリア
                    </Button>
                  )}
                </div>
              )}
            </Field>

            {error && (
              <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">
                {error}
              </div>
            )}
          </div>

          <DialogFooter>
            <Button variant="outline" onClick={() => setDialogOpen(false)}>
              キャンセル
            </Button>
            <Button
              onClick={handleSave}
              disabled={!form.title.trim() || saving}
              className="bg-blue-600 hover:bg-blue-700"
            >
              {saving ? (
                <>
                  <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                  保存中...
                </>
              ) : editingId ? (
                '更新'
              ) : (
                '追加'
              )}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Backlog CSV 取込ダイアログ（文字コード対応・結果表示・一覧リフレッシュ） */}
      {/* 取り込み入口モーダル（元を選択 → 各取り込みダイアログへ） */}
      <ImportSourceDialog
        open={importHubOpen}
        onOpenChange={setImportHubOpen}
        onSelect={handleSelectImport}
      />

      <BacklogImportDialog
        open={importOpen}
        onOpenChange={setImportOpen}
        projectId={projectId}
        onImported={fetchAll}
      />

      {/* Jira CSV 取込ダイアログ（sourceKey 冪等 upsert・作成/更新/スキップ表示） */}
      <JiraImportDialog
        open={jiraImportOpen}
        onOpenChange={setJiraImportOpen}
        projectId={projectId}
        onImported={fetchAll}
      />

      {/* Excel(.xlsx) を生成AIで読み取り、階層付きタスクを自動生成 */}
      <ExcelAiImportDialog
        open={excelImportOpen}
        onOpenChange={setExcelImportOpen}
        projectId={projectId}
        onImported={fetchAll}
      />
    </div>
  );
}

// ---------------------------------------------------------------------------
// 小コンポーネント / ヘルパー
// ---------------------------------------------------------------------------

function clampProgress(n: number): number {
  if (Number.isNaN(n)) return 0;
  return Math.max(0, Math.min(100, Math.round(n)));
}

function Field({
  label,
  help,
  children,
}: {
  label: string;
  help?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="space-y-1.5">
      <div className="flex items-center gap-1.5">
        <Label className="text-gray-700">{label}</Label>
        {help && <HelpTooltip text={help} />}
      </div>
      {children}
    </div>
  );
}

function FilterSelect({
  value,
  onChange,
  options,
  placeholder,
  width,
}: {
  value: string;
  onChange: (v: string) => void;
  options: { value: string; label: string }[];
  placeholder: string;
  width: string;
}) {
  return (
    <Select value={value} onValueChange={onChange}>
      <SelectTrigger className={`${width} bg-white border-gray-300 h-9`}>
        <SelectValue placeholder={placeholder} />
      </SelectTrigger>
      <SelectContent className="bg-white">
        {options.map((o) => (
          <SelectItem key={o.value} value={o.value}>
            {o.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

// ---------------------------------------------------------------------------
// KANBAN ボード
// ---------------------------------------------------------------------------

function KanbanBoard({
  tasksByStatus,
  wbs,
  roleNameById,
  onDragEnd,
  onStatusChange,
}: {
  tasksByStatus: Record<TaskStatus, TaskTreeNode[]>;
  wbs: Map<string, string>;
  roleNameById: Map<string, string>;
  onDragEnd: (result: DropResult) => void;
  onStatusChange: (task: TaskTreeNode, status: TaskStatus) => void;
}) {
  return (
    <DragDropContext onDragEnd={onDragEnd}>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {TASK_STATUSES.map((status) => {
          const meta = taskStatusLabels[status];
          const cards = tasksByStatus[status] ?? [];
          return (
            <Droppable droppableId={status} key={status}>
              {(provided, snapshot) => (
                <div
                  ref={provided.innerRef}
                  {...provided.droppableProps}
                  className={`flex min-h-[160px] flex-col rounded-lg border bg-gray-50/60 transition-colors ${
                    snapshot.isDraggingOver
                      ? 'border-blue-300 bg-blue-50/60'
                      : 'border-gray-200'
                  }`}
                >
                  {/* カラムヘッダ */}
                  <div className="flex items-center justify-between border-b border-gray-200 px-3 py-2">
                    <span
                      className={`inline-flex items-center gap-1.5 rounded border px-2 py-0.5 text-xs font-medium ${meta.color}`}
                    >
                      <span className={`h-1.5 w-1.5 rounded-full ${meta.dot}`} />
                      {meta.label}
                    </span>
                    <span className="text-xs font-medium text-gray-400 tabular-nums">
                      {cards.length}
                    </span>
                  </div>

                  {/* カード一覧 */}
                  <div className="flex-1 space-y-2 p-2">
                    {cards.length === 0 && !snapshot.isDraggingOver && (
                      <p className="px-1 py-6 text-center text-xs text-gray-300">
                        タスクなし
                      </p>
                    )}
                    {cards.map((node, index) => (
                      <KanbanCard
                        key={node.id}
                        node={node}
                        index={index}
                        wbsNo={wbs.get(node.id)}
                        roleNameById={roleNameById}
                        onStatusChange={onStatusChange}
                      />
                    ))}
                    {provided.placeholder}
                  </div>
                </div>
              )}
            </Droppable>
          );
        })}
      </div>
    </DragDropContext>
  );
}

function KanbanCard({
  node,
  index,
  wbsNo,
  roleNameById,
  onStatusChange,
}: {
  node: TaskTreeNode;
  index: number;
  wbsNo?: string;
  roleNameById: Map<string, string>;
  onStatusChange: (task: TaskTreeNode, status: TaskStatus) => void;
}) {
  const { canEdit } = useReadOnly();
  const priority = taskPriorityLabels[node.priority];
  const issueTypeMeta = taskIssueTypeMeta(taskIssueTypeOf(node));
  const assignee =
    node.assigneeName ||
    (node.assigneeRoleId ? roleNameById.get(node.assigneeRoleId) : '') ||
    '';
  const progress = clampProgress(node.progress);

  return (
    <Draggable draggableId={node.id} index={index} isDragDisabled={!canEdit}>
      {(provided, snapshot) => (
        <div
          ref={provided.innerRef}
          {...provided.draggableProps}
          {...provided.dragHandleProps}
          style={provided.draggableProps.style as React.CSSProperties}
          className={`rounded-md border bg-white p-2.5 shadow-sm transition-shadow ${
            snapshot.isDragging
              ? 'border-blue-300 shadow-md ring-1 ring-blue-200'
              : 'border-gray-200 hover:border-gray-300 hover:shadow'
          }`}
        >
          {/* 上段：種別・優先度・WBS */}
          <div className="mb-1.5 flex items-center gap-1.5">
            <span
              className={`inline-flex items-center rounded border px-1.5 py-0.5 text-[10px] font-medium ${issueTypeMeta.color}`}
            >
              {issueTypeMeta.label}
            </span>
            <span
              className={`inline-flex items-center rounded border px-1.5 py-0.5 text-[10px] font-medium ${priority.color}`}
            >
              優先度 {priority.label}
            </span>
            {wbsNo && (
              <span className="ml-auto font-mono text-[10px] tabular-nums text-gray-400">
                {wbsNo}
              </span>
            )}
          </div>

          {/* タイトル（クリックで詳細へ） */}
          <div className="flex items-start gap-1.5">
            {node.milestone && (
              <Flag className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-500" />
            )}
            <Link
              href={`./tasks/${node.id}`}
              className="block text-sm font-medium leading-snug text-gray-900 hover:text-blue-600 hover:underline"
            >
              {node.title}
            </Link>
          </div>

          {node.category && (
            <span className="mt-1 inline-block rounded bg-gray-100 px-1.5 py-0.5 text-[10px] text-gray-500">
              {node.category}
            </span>
          )}

          {/* メタ：担当・期限 */}
          <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-gray-500">
            <span className="inline-flex items-center gap-1">
              {assignee ? (
                <>
                  <UserAvatar name={assignee} size={16} />
                  <span>{assignee}</span>
                </>
              ) : (
                <>
                  <User className="h-3 w-3 text-gray-400" />
                  <span className="text-gray-300">未割当</span>
                </>
              )}
            </span>
            <span className="inline-flex items-center gap-1 tabular-nums">
              <CalendarDays className="h-3 w-3 text-gray-400" />
              {node.dueDate ? node.dueDate.slice(0, 10) : '-'}
            </span>
            {node.storyPoints != null && (
              <span className="rounded bg-gray-100 px-1.5 py-0.5 text-[10px] text-gray-600 tabular-nums">
                {formatSp(node.storyPoints)} SP
              </span>
            )}
            {node.sprint && (
              <span className="rounded bg-indigo-50 px-1.5 py-0.5 text-[10px] text-indigo-600 border border-indigo-200">
                {node.sprint}
              </span>
            )}
          </div>

          {/* 進捗 */}
          <div className="mt-2 flex items-center gap-2">
            <div className="h-1.5 flex-1 rounded-full bg-gray-100">
              <div
                className="h-1.5 rounded-full bg-blue-500"
                style={{ width: `${progress}%` }}
              />
            </div>
            <span className="w-8 text-right text-[10px] tabular-nums text-gray-500">
              {progress}%
            </span>
          </div>

          {/* モバイル用：状態を直接変更（カラムが縦積みになる幅ではドラッグより確実） */}
          {canEdit && (
            <select
              value={node.status}
              onChange={(e) =>
                onStatusChange(node, e.target.value as TaskStatus)
              }
              onClick={(e) => e.stopPropagation()}
              aria-label="状態を変更"
              className="mt-2 w-full rounded border border-gray-200 bg-gray-50 px-1.5 py-1 text-[11px] text-gray-600 sm:hidden"
            >
              {TASK_STATUSES.map((s) => (
                <option key={s} value={s}>
                  {taskStatusLabels[s].label}
                </option>
              ))}
            </select>
          )}
        </div>
      )}
    </Draggable>
  );
}
