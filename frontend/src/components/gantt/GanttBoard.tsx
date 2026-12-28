'use client';

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import {
  ArrowLeft,
  ArrowRight,
  ChevronDown,
  ChevronRight,
  GripVertical,
  PanelRightOpen,
  Plus,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { addDays, daysBetween, isWeekend, parseDay } from '@/lib/gantt';
import {
  GANTT_COLUMNS,
  GANTT_ZOOMS,
  dependencyPath,
  timelineHeader,
  type GanttColumnKey,
  type GanttRowItem,
  type GanttSortKey,
  type GanttView,
  type RowDropZone,
} from '@/lib/gantt-view';
import {
  effectiveSpans,
  isDone,
  isMilestonePoint,
  moveTask,
  ownSpan,
  toYmd,
  type ScheduleAnalysis,
  type Span,
} from '@/lib/schedule';
import {
  TASK_ISSUE_TYPES,
  formatSp,
  taskIssueTypeLabels,
  taskIssueTypeOf,
  type Task,
  type TaskDependency,
  type TaskIssueType,
} from '@/lib/tasks';
import { DependencyMenu } from './DependencyMenu';
import {
  DateField,
  NumberField,
  PickerCell,
  type PickerField,
  type TaskFieldOptions,
  type TaskPatch,
} from './fields';

const ROW = 36;
const HEADER = 52;
const OVERSCAN = 6;
const MIN_TITLE = 200;
const MAX_TITLE = 640;

/** 列見出しのクリックで並べ替えられる列。 */
const COLUMN_SORT: Partial<Record<GanttColumnKey, GanttSortKey>> = {
  status: 'status',
  assignee: 'assignee',
  storyPoints: 'storyPoints',
  priority: 'priority',
  start: 'start',
  due: 'due',
};

/** 種別を表す小さな四角の色。 */
const TYPE_DOT: Record<TaskIssueType, string> = {
  EPIC: 'bg-purple-500',
  STORY: 'bg-emerald-500',
  TASK: 'bg-blue-500',
  SUBTASK: 'bg-sky-400',
  BUG: 'bg-red-500',
  OTHER: 'bg-gray-400',
};

const ARROW_COLOR = { gray: '#94a3b8', rose: '#f43f5e', red: '#dc2626' };

type TaskRow = Extract<GanttRowItem, { kind: 'task' }>;

const formatDay = (d: Date) => `${d.getUTCMonth() + 1}/${d.getUTCDate()}`;
const formatSpan = (s: Span) =>
  +s.start === +s.end ? formatDay(s.start) : `${formatDay(s.start)}〜${formatDay(s.end)}`;

export interface GanttBoardProps {
  tasks: Task[];
  dependencies: TaskDependency[];
  rows: GanttRowItem[];
  view: GanttView;
  analysis: ScheduleAnalysis;
  /** 親・エピックを含む、表示用の進捗。 */
  progress: Map<string, number>;
  /** WBS 番号（グループ化も並べ替えもしていないときだけ表示する）。 */
  wbs: Map<string, string>;
  today: Date;
  canEdit: boolean;
  options: TaskFieldOptions;
  selection: Set<string>;
  openTaskId: string | null;
  onSelectionChange: (next: Set<string>) => void;
  onToggle: (rowId: string) => void;
  onOpen: (taskId: string) => void;
  onSort: (key: GanttSortKey) => void;
  onPatch: (taskId: string, patch: TaskPatch) => void;
  onSchedule: (taskId: string, span: Span) => void;
  onConnect: (predecessorId: string, successorId: string) => void;
  onUpdateDependency: (dep: TaskDependency) => void;
  onRemoveDependency: (dep: TaskDependency) => void;
  onDropRow: (taskId: string, target: GanttRowItem, zone: RowDropZone) => void;
  onCreate: (groupKey: string, title: string, issueType: TaskIssueType) => Promise<void>;
  onCreateChild: (parentId: string) => void;
}

/**
 * 表とタイムラインを 1 つのスクロール領域に並べたガント。左の表は横スクロールしても固定され、
 * 行とバーは必ず同じ高さに揃う。画面に見えている行だけを描く。
 */
export function GanttBoard(props: GanttBoardProps) {
  const { tasks, dependencies, rows, view, analysis, progress, today, canEdit, options } = props;
  const scroller = useRef<HTMLDivElement>(null);
  const [viewport, setViewport] = useState({ left: 0, top: 0, width: 1200, height: 600 });
  const [titleWidth, setTitleWidth] = useState(300);
  const [barDrag, setBarDrag] = useState<{ id: string; span: Span } | null>(null);
  const [progressDrag, setProgressDrag] = useState<{ id: string; value: number } | null>(null);
  const [link, setLink] = useState<{ from: string; x: number; y: number; over: string | null } | null>(null);
  const [rowDrag, setRowDrag] = useState<{ id: string; index: number; zone: RowDropZone } | null>(null);
  const [depMenu, setDepMenu] = useState<{ dep: TaskDependency; x: number; y: number } | null>(null);

  const columns = GANTT_COLUMNS.filter((c) => view.columns.includes(c.key));
  const tableWidth = titleWidth + columns.reduce((sum, c) => sum + c.width, 0);
  const px = GANTT_ZOOMS.find((z) => z.key === view.zoom)!.pxPerDay;

  // ドラッグ中は、確定したらこうなるという日程（ずれる後続も含む）で描く。
  const preview = useMemo(() => {
    if (!barDrag) return tasks;
    const changes = new Map(
      moveTask(tasks, dependencies, barDrag.id, barDrag.span, { cascade: view.autoShift }).map(
        (c) => [c.id, c],
      ),
    );
    return tasks.map((t) => ({ ...t, ...changes.get(t.id) }));
  }, [tasks, dependencies, barDrag, view.autoShift]);
  const spans = useMemo(() => effectiveSpans(preview), [preview]);
  /** 子に日付があり、期間が子から決まるタスク。 */
  const summaryIds = useMemo(
    () => new Set(preview.filter((t) => t.parentId && spans.has(t.id)).map((t) => t.parentId!)),
    [preview, spans],
  );

  // -------------------------------------------------------------------------
  // 表示する日付の範囲とスクロール位置
  // -------------------------------------------------------------------------
  const timelineWidth = Math.max(200, viewport.width - tableWidth);
  const { rangeStart, totalDays } = useMemo(() => {
    let min = today;
    let max = today;
    const include = (s: Span | null) => {
      if (!s) return;
      if (s.start < min) min = s.start;
      if (s.end > max) max = s.end;
    };
    for (const t of tasks) {
      include(ownSpan(t));
      include(ownSpan({ startDate: t.baselineStartDate ?? null, dueDate: t.baselineDueDate ?? null }));
    }
    const pad = Math.ceil(700 / px);
    const start = addDays(min, -pad);
    return {
      rangeStart: start,
      totalDays: Math.max(daysBetween(start, max) + pad * 2, Math.ceil(timelineWidth / px) + pad),
    };
  }, [tasks, today, px, timelineWidth]);
  const totalWidth = totalDays * px;
  const xOf = useCallback((d: Date) => daysBetween(rangeStart, d) * px, [rangeStart, px]);

  // 表示範囲や粒度が変わっても、左端に見えている日付を保つ。最初は今日（予定がすべて
  // 先か過去なら、最初のタスク）の少し手前から見せる。
  const anchor = useRef<number | null>(null);
  const scale = useRef({ start: rangeStart.getTime(), px });
  useLayoutEffect(() => {
    scale.current = { start: rangeStart.getTime(), px };
    if (anchor.current === null) {
      const all = Array.from(spans.values());
      if (all.length === 0 && tasks.length > 0) return;
      const first = all.reduce<Date | null>((m, s) => (!m || s.start < m ? s.start : m), null);
      const last = all.reduce<Date | null>((m, s) => (!m || s.end > m ? s.end : m), null);
      const inPlan = first && last && first <= today && today <= last;
      anchor.current = (inPlan || !first ? today : first).getTime() - (100 / px) * 86400000;
    }
    scroller.current!.scrollLeft = ((anchor.current - rangeStart.getTime()) / 86400000) * px;
    // spans は初期位置を決めるときだけ使う（編集のたびにスクロールを動かさない）。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rangeStart, px]);

  useEffect(() => {
    const el = scroller.current!;
    let frame = 0;
    const read = () => {
      frame = 0;
      if (anchor.current !== null) {
        anchor.current = scale.current.start + (el.scrollLeft / scale.current.px) * 86400000;
      }
      setViewport({
        left: el.scrollLeft,
        top: el.scrollTop,
        width: el.clientWidth,
        height: el.clientHeight,
      });
    };
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(read);
    };
    read();
    el.addEventListener('scroll', schedule, { passive: true });
    const observer = new ResizeObserver(schedule);
    observer.observe(el);
    return () => {
      el.removeEventListener('scroll', schedule);
      observer.disconnect();
      cancelAnimationFrame(frame);
    };
  }, []);

  const scrollToDate = (d: Date) =>
    scroller.current!.scrollTo({ left: Math.max(0, xOf(d) - 100), behavior: 'smooth' });

  // -------------------------------------------------------------------------
  // ドラッグ（バーの移動・伸縮・新規、進捗、依存、行の並べ替え、列幅）
  // -------------------------------------------------------------------------

  /** ポインタを離すまで追跡する。Esc で取り消し。 */
  const track = (
    e: ReactPointerEvent,
    onMove: (ev: PointerEvent) => void,
    onEnd: (committed: boolean, ev: PointerEvent | null) => void,
  ) => {
    e.preventDefault();
    e.stopPropagation();
    const end = (committed: boolean, ev: PointerEvent | null) => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', cancel);
      window.removeEventListener('keydown', key, true);
      onEnd(committed, ev);
    };
    const up = (ev: PointerEvent) => end(true, ev);
    const cancel = () => end(false, null);
    const key = (ev: KeyboardEvent) => {
      if (ev.key !== 'Escape') return;
      ev.preventDefault();
      ev.stopPropagation();
      end(false, null);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', cancel);
    window.addEventListener('keydown', key, true);
  };

  /** ポインタの位置を、タイムライン左端・1 行目上端からの座標にする。 */
  const toBoard = (ev: { clientX: number; clientY: number }) => {
    const el = scroller.current!;
    const rect = el.getBoundingClientRect();
    return {
      x: ev.clientX - rect.left + el.scrollLeft - tableWidth,
      y: ev.clientY - rect.top + el.scrollTop - HEADER,
    };
  };

  const startBarDrag = (e: ReactPointerEvent, id: string, mode: 'move' | 'start' | 'end', origin: Span) => {
    if (e.button !== 0) return;
    const x0 = toBoard(e).x;
    let span = origin;
    let moved = false;
    track(
      e,
      (ev) => {
        const dx = toBoard(ev).x - x0;
        if (!moved && Math.abs(dx) < 4) return;
        moved = true;
        const days = Math.round(dx / px);
        const start = mode === 'end' ? origin.start : addDays(origin.start, days);
        const end = mode === 'start' ? origin.end : addDays(origin.end, days);
        span =
          mode === 'start'
            ? { start: start > end ? end : start, end }
            : { start, end: end < start ? start : end };
        setBarDrag({ id, span });
      },
      (committed) => {
        setBarDrag(null);
        if (!moved) props.onOpen(id);
        else if (committed && (+span.start !== +origin.start || +span.end !== +origin.end)) {
          props.onSchedule(id, span);
        }
      },
    );
  };

  /** 日程の無い行: クリックした日（ドラッグすればその範囲）で日程を入れる。 */
  const startCreateBar = (e: ReactPointerEvent, id: string) => {
    if (e.button !== 0) return;
    const dayAt = (ev: { clientX: number; clientY: number }) =>
      addDays(rangeStart, Math.floor(toBoard(ev).x / px));
    const first = dayAt(e);
    let span: Span = { start: first, end: first };
    setBarDrag({ id, span });
    track(
      e,
      (ev) => {
        const day = dayAt(ev);
        span = day < first ? { start: day, end: first } : { start: first, end: day };
        setBarDrag({ id, span });
      },
      (committed) => {
        setBarDrag(null);
        if (committed) props.onSchedule(id, span);
      },
    );
  };

  const startProgressDrag = (e: ReactPointerEvent, id: string, x: number, width: number) => {
    let value = progress.get(id) ?? 0;
    track(
      e,
      (ev) => {
        value = Math.round(Math.max(0, Math.min(100, ((toBoard(ev).x - x) / width) * 100)) / 5) * 5;
        setProgressDrag({ id, value });
      },
      (committed) => {
        setProgressDrag(null);
        if (committed && value !== progress.get(id)) props.onPatch(id, { progress: value });
      },
    );
  };

  const startLink = (e: ReactPointerEvent, from: string) => {
    const targetAt = (ev: PointerEvent): string | null => {
      const row = rows[Math.floor(toBoard(ev).y / ROW)];
      return row?.kind === 'task' && row.id !== from ? row.id : null;
    };
    setLink({ from, ...toBoard(e), over: null });
    track(
      e,
      (ev) => setLink({ from, ...toBoard(ev), over: targetAt(ev) }),
      (committed, ev) => {
        setLink(null);
        const to = committed && ev ? targetAt(ev) : null;
        if (to) props.onConnect(from, to);
      },
    );
  };

  const startRowDrag = (e: ReactPointerEvent, id: string) => {
    let drop: { index: number; zone: RowDropZone } | null = null;
    track(
      e,
      (ev) => {
        const el = scroller.current!;
        const rect = el.getBoundingClientRect();
        if (ev.clientY < rect.top + HEADER + 24) el.scrollTop -= 12;
        else if (ev.clientY > rect.bottom - 24) el.scrollTop += 12;
        const y = toBoard(ev).y;
        const index = Math.max(0, Math.min(rows.length - 1, Math.floor(y / ROW)));
        const part = y / ROW - index;
        const zone: RowDropZone =
          rows[index].kind !== 'task' ? 'inside' : part < 0.28 ? 'before' : part > 0.72 ? 'after' : 'inside';
        drop = { index, zone };
        setRowDrag({ id, ...drop });
      },
      (committed) => {
        setRowDrag(null);
        if (committed && drop) props.onDropRow(id, rows[drop.index], drop.zone);
      },
    );
  };

  const startTitleResize = (e: ReactPointerEvent) => {
    const x0 = e.clientX;
    track(
      e,
      (ev) => setTitleWidth(Math.max(MIN_TITLE, Math.min(MAX_TITLE, titleWidth + ev.clientX - x0))),
      () => undefined,
    );
  };

  // -------------------------------------------------------------------------
  // 描画
  // -------------------------------------------------------------------------
  const firstRow = Math.max(0, Math.floor(viewport.top / ROW) - OVERSCAN);
  const lastRow = Math.min(rows.length, Math.ceil((viewport.top + viewport.height) / ROW) + OVERSCAN);
  const inView = (x: number, width: number) =>
    x + width >= viewport.left - 400 && x <= viewport.left + timelineWidth + 400;

  const header = useMemo(
    () => timelineHeader(rangeStart, totalDays, view.zoom),
    [rangeStart, totalDays, view.zoom],
  );
  const showWeekends = view.zoom === 'day' || view.zoom === 'week';
  const visibleDays = useMemo(() => {
    const from = Math.max(0, Math.floor(viewport.left / px) - 10);
    const to = Math.min(totalDays, Math.ceil((viewport.left + timelineWidth) / px) + 10);
    return Array.from({ length: Math.max(0, to - from) }, (_, i) => from + i);
  }, [viewport.left, timelineWidth, px, totalDays]);

  const rowIndex = useMemo(() => {
    const map = new Map<string, number>();
    rows.forEach((r, i) => {
      if (r.kind === 'task') map.set(r.id, i);
    });
    return map;
  }, [rows]);

  const barGeometry = (id: string): { x: number; width: number } | null => {
    const span = spans.get(id);
    return span ? { x: xOf(span.start), width: (daysBetween(span.start, span.end) + 1) * px } : null;
  };
  const taskById = useMemo(() => new Map(preview.map((t) => [t.id, t])), [preview]);

  const arrows = view.showDependencies
    ? dependencies.flatMap((dep) => {
        const a = rowIndex.get(dep.predecessorId);
        const b = rowIndex.get(dep.successorId);
        const from = barGeometry(dep.predecessorId);
        const to = barGeometry(dep.successorId);
        if (a === undefined || b === undefined || !from || !to) return [];
        if (Math.max(a, b) < firstRow || Math.min(a, b) > lastRow) return [];
        const type = dep.type ?? 'FS';
        const fromSide = type === 'FS' || type === 'FF' ? 'right' : 'left';
        const toSide = type === 'FF' || type === 'SF' ? 'right' : 'left';
        // ◆ は 1 日の中央に描くので、矢印の端もそこへ合わせる。
        const edge = (g: { x: number; width: number }, side: 'left' | 'right', id: string) => {
          if (!isMilestonePoint(taskById.get(id)!)) return side === 'right' ? g.x + g.width : g.x;
          return g.x + g.width / 2 + (side === 'right' ? 9 : -9);
        };
        return [
          {
            dep,
            violated: analysis.violations.has(dep.id),
            critical:
              view.showCritical &&
              analysis.critical.has(dep.predecessorId) &&
              analysis.critical.has(dep.successorId),
            path: dependencyPath(
              { x: edge(from, fromSide, dep.predecessorId), y: a * ROW + ROW / 2, side: fromSide },
              { x: edge(to, toSide, dep.successorId), y: b * ROW + ROW / 2, side: toSide },
              ROW,
            ),
          },
        ];
      })
    : [];

  /** 行を選ぶ / 外す。Shift を押していれば、直前に操作した行からここまでを同じ状態にする。 */
  const lastSelected = useRef<string | null>(null);
  const toggleSelected = (id: string, range: boolean) => {
    const ids = rows.filter((r) => r.kind === 'task').map((r) => r.id);
    const from = range && lastSelected.current ? ids.indexOf(lastSelected.current) : -1;
    const to = ids.indexOf(id);
    const targets = from < 0 ? [id] : ids.slice(Math.min(from, to), Math.max(from, to) + 1);
    const next = new Set(props.selection);
    const select = !next.has(id);
    for (const t of targets) {
      if (select) next.add(t);
      else next.delete(t);
    }
    lastSelected.current = id;
    props.onSelectionChange(next);
  };

  const bodyHeight = rows.length * ROW;
  const todayX = xOf(today);
  const plain = view.groupBy === 'none' && view.sortKey === 'manual';

  return (
    <div
      ref={scroller}
      className={cn(
        'relative min-h-0 flex-1 overflow-auto overscroll-contain bg-white',
        (barDrag || link || rowDrag || progressDrag) && 'select-none',
      )}
    >
      <div className="relative" style={{ width: tableWidth + totalWidth, height: HEADER + bodyHeight }}>
        {/* 見出し */}
        <div className="sticky top-0 z-30 flex bg-gray-50" style={{ height: HEADER }}>
          <div
            className="sticky left-0 z-10 flex shrink-0 items-end border-b border-r border-gray-200 bg-gray-50 text-[11px] font-medium text-gray-500"
            style={{ width: tableWidth }}
          >
            <div className="relative flex h-full items-end justify-between pb-1.5 pl-9 pr-2" style={{ width: titleWidth }}>
              <span>タスク</span>
              <button
                type="button"
                onClick={() => scrollToDate(today)}
                className="rounded border border-gray-300 bg-white px-2 py-0.5 text-[11px] text-gray-600 hover:bg-gray-100"
              >
                今日へ
              </button>
              <div
                onPointerDown={startTitleResize}
                title="ドラッグで幅を変更"
                className="absolute inset-y-0 right-0 w-1.5 cursor-col-resize hover:bg-blue-300"
              />
            </div>
            {columns.map((c) => {
              const sort = COLUMN_SORT[c.key];
              const active = sort && view.sortKey === sort;
              return (
                <button
                  key={c.key}
                  type="button"
                  disabled={!sort}
                  onClick={() => sort && props.onSort(sort)}
                  title={sort ? 'クリックで並べ替え' : undefined}
                  className={cn(
                    'h-full shrink-0 truncate border-l border-gray-200 px-2 pb-1.5 pt-7 text-left',
                    sort && 'hover:bg-gray-100',
                    active && 'text-blue-700',
                  )}
                  style={{ width: c.width }}
                >
                  {c.label}
                  {active && (view.sortDir === 'asc' ? ' ↑' : ' ↓')}
                </button>
              );
            })}
          </div>
          <div className="relative border-b border-gray-200" style={{ width: totalWidth }}>
            {header.top
              .filter((s) => inView(s.offset * px, s.days * px))
              .map((s) => (
                <div
                  key={s.offset}
                  className="absolute top-0 h-6 border-l border-gray-200 text-[11px] font-medium text-gray-600"
                  style={{ left: s.offset * px, width: s.days * px }}
                >
                  <span className="sticky inline-block whitespace-nowrap px-1.5 leading-6" style={{ left: tableWidth }}>
                    {s.days * px > 24 ? s.label : ''}
                  </span>
                </div>
              ))}
            {header.bottom
              .filter((s) => inView(s.offset * px, s.days * px))
              .map((s) => {
                const isToday = view.zoom === 'day' && +s.date === +today;
                return (
                  <div
                    key={s.offset}
                    className={cn(
                      'absolute bottom-0 h-7 overflow-hidden border-l border-gray-100 text-center text-[11px] leading-7 text-gray-500',
                      view.zoom === 'day' && isWeekend(s.date) && 'text-gray-300',
                    )}
                    style={{ left: s.offset * px, width: s.days * px }}
                  >
                    <span className={cn(isToday && 'rounded-full bg-red-500 px-1.5 py-0.5 text-white')}>
                      {s.label}
                    </span>
                  </div>
                );
              })}
          </div>
        </div>

        {/* 背景（土日・今日） */}
        <div className="pointer-events-none absolute" style={{ left: tableWidth, top: HEADER, width: totalWidth, height: bodyHeight }}>
          {showWeekends &&
            visibleDays
              .filter((d) => isWeekend(addDays(rangeStart, d)))
              .map((d) => (
                <div key={d} className="absolute inset-y-0 bg-gray-50" style={{ left: d * px, width: px }} />
              ))}
          <div className="absolute inset-y-0 w-px bg-red-400" style={{ left: todayX + px / 2 }} />
        </div>

        {/* 依存の矢印 */}
        <svg
          className="pointer-events-none absolute z-[5]"
          style={{ left: tableWidth, top: HEADER }}
          width={totalWidth}
          height={Math.max(bodyHeight, 1)}
        >
          <defs>
            {(['gray', 'rose', 'red'] as const).map((c) => (
              <marker key={c} id={`gantt-arrow-${c}`} viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto">
                <path d="M0,0 L8,4 L0,8 z" fill={ARROW_COLOR[c]} />
              </marker>
            ))}
          </defs>
          {arrows.map(({ dep, path, violated, critical }) => {
            const color = violated ? 'red' : critical ? 'rose' : 'gray';
            return (
              <g key={dep.id} data-dependency={dep.id}>
                <path
                  d={path}
                  fill="none"
                  stroke={ARROW_COLOR[color]}
                  strokeWidth={color === 'gray' ? 1.3 : 1.8}
                  strokeDasharray={violated ? '4 3' : undefined}
                  markerEnd={`url(#gantt-arrow-${color})`}
                />
                <path
                  d={path}
                  fill="none"
                  stroke="transparent"
                  strokeWidth={10}
                  style={{ pointerEvents: 'stroke', cursor: 'pointer' }}
                  onClick={(e) => setDepMenu({ dep, x: e.clientX, y: e.clientY })}
                >
                  <title>
                    {violated
                      ? `日程が ${analysis.violations.get(dep.id)} 日足りません（クリックで編集）`
                      : 'クリックで依存を編集'}
                  </title>
                </path>
              </g>
            );
          })}
          {link && (
            <line
              x1={(barGeometry(link.from)?.x ?? 0) + (barGeometry(link.from)?.width ?? 0)}
              y1={(rowIndex.get(link.from) ?? 0) * ROW + ROW / 2}
              x2={link.x}
              y2={link.y}
              stroke="#2563eb"
              strokeWidth={1.5}
              strokeDasharray="4 3"
            />
          )}
        </svg>

        {/* 行 */}
        {rows.slice(firstRow, lastRow).map((row, i) => {
          const index = firstRow + i;
          return (
            <div
              key={`${row.id}@${row.groupKey}`}
              className="group/row absolute left-0 flex"
              style={{ top: HEADER + index * ROW, width: tableWidth + totalWidth, height: ROW }}
            >
              {row.kind === 'group' && renderGroup(row)}
              {row.kind === 'add' && (
                <div
                  className="sticky left-0 z-20 flex items-center border-b border-r border-gray-200 bg-white"
                  style={{ width: tableWidth }}
                >
                  {canEdit && (
                    <AddRow
                      defaultType={view.groupBy === 'issueType' ? (row.groupKey as TaskIssueType) : 'TASK'}
                      // スプリント別ではエピックを並べないので、追加した直後に消えたように見せない。
                      types={
                        view.groupBy === 'sprint'
                          ? TASK_ISSUE_TYPES.filter((t) => t !== 'EPIC')
                          : TASK_ISSUE_TYPES
                      }
                      onCreate={(title, type) => props.onCreate(row.groupKey, title, type)}
                    />
                  )}
                </div>
              )}
              {row.kind === 'task' && renderTask(row)}
              {rowDrag?.index === index && (
                <div
                  className={cn(
                    'pointer-events-none absolute left-0 z-[25]',
                    rowDrag.zone === 'inside'
                      ? 'inset-y-0 rounded bg-blue-500/10 ring-2 ring-inset ring-blue-500'
                      : 'h-0.5 bg-blue-600',
                  )}
                  style={{
                    width: tableWidth,
                    ...(rowDrag.zone === 'before' ? { top: 0 } : rowDrag.zone === 'after' ? { bottom: 0 } : {}),
                  }}
                />
              )}
            </div>
          );
        })}
      </div>

      {depMenu && (
        <DependencyMenu
          dep={dependencies.find((d) => d.id === depMenu.dep.id) ?? depMenu.dep}
          x={depMenu.x}
          y={depMenu.y}
          predecessor={taskById.get(depMenu.dep.predecessorId)?.title ?? ''}
          successor={taskById.get(depMenu.dep.successorId)?.title ?? ''}
          shortage={analysis.violations.get(depMenu.dep.id)}
          canEdit={canEdit}
          onChange={props.onUpdateDependency}
          onRemove={(dep) => {
            setDepMenu(null);
            props.onRemoveDependency(dep);
          }}
          onClose={() => setDepMenu(null)}
        />
      )}
    </div>
  );

  function renderGroup(row: Extract<GanttRowItem, { kind: 'group' }>) {
    const span = row.span;
    const pct = row.epicId
      ? (progress.get(row.epicId) ?? 0)
      : row.count > 0
        ? Math.round((row.doneCount / row.count) * 100)
        : 0;
    return (
      <>
        <div
          className="sticky left-0 z-20 flex items-center gap-1.5 border-b border-r border-gray-200 bg-gray-50 pl-2 pr-2"
          style={{ width: tableWidth }}
        >
          <button
            type="button"
            onClick={() => props.onToggle(row.id)}
            aria-expanded={!row.collapsed}
            aria-label={`${row.label}を${row.collapsed ? '展開' : '折りたたむ'}`}
            className="flex min-w-0 items-center gap-1.5 text-sm font-semibold text-gray-800"
          >
            {row.collapsed ? <ChevronRight className="h-4 w-4 shrink-0" /> : <ChevronDown className="h-4 w-4 shrink-0" />}
            {row.epicId && <span className={`h-2.5 w-2.5 shrink-0 rounded-sm ${TYPE_DOT.EPIC}`} />}
            <span className="truncate">{row.label}</span>
          </button>
          <span className="shrink-0 text-[11px] tabular-nums text-gray-500" title="完了 / 件数">
            {row.doneCount}/{row.count}
          </span>
          {row.storyPoints > 0 && (
            <span className="shrink-0 rounded bg-white px-1.5 text-[11px] tabular-nums text-gray-600 ring-1 ring-gray-200">
              {formatSp(row.storyPoints)} SP
            </span>
          )}
          {row.epicId && (
            <button
              type="button"
              onClick={() => props.onOpen(row.epicId!)}
              className="ml-auto shrink-0 rounded px-1.5 py-0.5 text-[11px] text-blue-600 hover:bg-blue-50"
            >
              開く
            </button>
          )}
        </div>
        <div className="relative border-b border-gray-200 bg-gray-50/60" style={{ width: totalWidth }}>
          {span && (
            <div
              className="absolute top-3.5 h-2 overflow-hidden rounded-full bg-gray-300"
              style={{ left: xOf(span.start), width: (daysBetween(span.start, span.end) + 1) * px }}
              title={`${row.label}  ${formatSpan(span)}  完了 ${pct}%`}
            >
              <div
                className={cn('h-full', row.epicId ? 'bg-purple-500' : 'bg-gray-500')}
                style={{ width: `${pct}%` }}
              />
            </div>
          )}
        </div>
      </>
    );
  }

  function renderTask(row: TaskRow) {
    const task = taskById.get(row.id) ?? row.task;
    const type = taskIssueTypeOf(task);
    const selected = props.selection.has(row.id);
    const background = selected || props.openTaskId === row.id ? 'bg-blue-50' : 'bg-white group-hover/row:bg-gray-50';
    return (
      <>
        <div
          className={cn(
            'sticky left-0 z-20 flex items-stretch border-b border-r border-gray-200',
            background,
            (row.dimmed || rowDrag?.id === row.id) && '[&>*]:opacity-50',
          )}
          style={{ width: tableWidth }}
        >
          <div className="flex min-w-0 items-center pr-1" style={{ width: titleWidth }}>
            {canEdit ? (
              <span className="flex w-9 shrink-0 items-center">
                <span
                  onPointerDown={(e) => startRowDrag(e, row.id)}
                  title="ドラッグで並べ替え・階層やグループの変更"
                  className="flex h-6 w-4 cursor-grab touch-none items-center justify-center text-gray-300 opacity-0 hover:text-gray-600 group-hover/row:opacity-100"
                >
                  <GripVertical className="h-3.5 w-3.5" />
                </span>
                <input
                  type="checkbox"
                  checked={selected}
                  onChange={(e) =>
                    toggleSelected(row.id, !!(e.nativeEvent as unknown as MouseEvent).shiftKey)
                  }
                  aria-label={`${task.title}を選択`}
                  className={cn('h-3.5 w-3.5 accent-blue-600', !selected && 'opacity-0 focus:opacity-100 group-hover/row:opacity-100')}
                />
              </span>
            ) : (
              <span className="w-3 shrink-0" />
            )}
            <span style={{ width: row.depth * 16 }} className="shrink-0" />
            {row.hasChildren ? (
              <button
                type="button"
                onClick={() => props.onToggle(row.id)}
                aria-expanded={!row.collapsed}
                aria-label={`${task.title}を${row.collapsed ? '展開' : '折りたたむ'}`}
                className="flex h-5 w-5 shrink-0 items-center justify-center rounded text-gray-500 hover:bg-gray-200"
              >
                {row.collapsed ? <ChevronRight className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
              </button>
            ) : (
              <span className="w-5 shrink-0" />
            )}
            <span
              className={`mr-1.5 h-2.5 w-2.5 shrink-0 rounded-sm ${TYPE_DOT[type]}`}
              title={taskIssueTypeLabels[type].label}
            />
            {plain && (
              <span className="mr-1.5 shrink-0 font-mono text-[10px] tabular-nums text-gray-400">
                {props.wbs.get(row.id)}
              </span>
            )}
            <TitleCell
              title={task.title}
              done={isDone(task)}
              canEdit={canEdit}
              onCommit={(title) => props.onPatch(row.id, { title })}
            />
            <span className="ml-auto hidden shrink-0 items-center group-focus-within/row:flex group-hover/row:flex">
              {canEdit && (
                <button
                  type="button"
                  onClick={() => props.onCreateChild(row.id)}
                  title="サブタスクを追加"
                  aria-label={`${task.title}にサブタスクを追加`}
                  className="rounded p-1 text-gray-400 hover:bg-gray-200 hover:text-gray-700"
                >
                  <Plus className="h-3.5 w-3.5" />
                </button>
              )}
              <button
                type="button"
                onClick={() => props.onOpen(row.id)}
                title="詳細を開く"
                aria-label={`${task.title}の詳細を開く`}
                className="rounded p-1 text-gray-400 hover:bg-gray-200 hover:text-gray-700"
              >
                <PanelRightOpen className="h-3.5 w-3.5" />
              </button>
            </span>
          </div>
          {columns.map((c) => (
            <div
              key={c.key}
              className="flex shrink-0 items-center overflow-hidden border-l border-gray-100"
              style={{ width: c.width }}
            >
              {renderCell(c.key, task, row)}
            </div>
          ))}
        </div>
        <div
          className={cn('relative border-b border-gray-100', selected && 'bg-blue-50/40')}
          style={{ width: totalWidth }}
        >
          {renderBar(task, row)}
        </div>
      </>
    );
  }

  function renderCell(key: GanttColumnKey, task: Task, row: TaskRow) {
    const patch = (p: TaskPatch) => props.onPatch(task.id, p);
    switch (key) {
      case 'start':
      case 'due': {
        // 子に日付がある親の期間は、子から自動で決まる。
        const summary = summaryIds.has(row.id);
        const span = spans.get(task.id);
        const value = summary && span ? toYmd(key === 'start' ? span.start : span.end) : key === 'start' ? task.startDate : task.dueDate;
        const overdue = key === 'due' && !isDone(task) && !!parseDay(value) && parseDay(value)! < today;
        return (
          <DateField
            label={`${task.title}の${key === 'start' ? '開始日' : '期限'}`}
            value={value}
            disabled={!canEdit || summary}
            onCommit={(next) => {
              const day = parseDay(next);
              const other = parseDay(key === 'start' ? task.dueDate : task.startDate);
              if (!day) patch(key === 'start' ? { startDate: null } : { dueDate: null });
              else if (!other) patch(key === 'start' ? { startDate: next } : { dueDate: next });
              // 両端が揃っていれば、バーを動かしたときと同じく後続の調整まで行う。
              else if (key === 'start') props.onSchedule(task.id, { start: day, end: day > other ? day : other });
              else props.onSchedule(task.id, { start: day < other ? day : other, end: day });
            }}
            className={cn('px-1.5', overdue && 'font-medium text-red-600')}
          />
        );
      }
      case 'progress': {
        const value = progress.get(task.id) ?? 0;
        const own = canEdit && !row.hasChildren && taskIssueTypeOf(task) !== 'EPIC' && !isDone(task);
        return (
          <span className="flex w-full items-center px-2 text-xs tabular-nums text-gray-700">
            {own ? (
              <NumberField
                label={`${task.title}の進捗`}
                value={task.progress}
                max={100}
                step={5}
                required
                disabled={false}
                onCommit={(v) => patch({ progress: Math.round(v ?? 0) })}
              />
            ) : (
              value
            )}
            <span className="ml-0.5 text-gray-400">%</span>
          </span>
        );
      }
      case 'storyPoints':
        return (
          <NumberField
            label={`${task.title}のストーリーポイント`}
            value={task.storyPoints ?? null}
            step={0.5}
            disabled={!canEdit}
            onCommit={(v) => patch({ storyPoints: v })}
            className="px-2"
          />
        );
      case 'float': {
        const value = analysis.float.get(task.id);
        if (value === undefined || isDone(task)) return <span className="px-2 text-xs text-gray-300">—</span>;
        return (
          <span className={cn('px-2 text-xs tabular-nums', value <= 0 ? 'font-medium text-rose-600' : 'text-gray-600')}>
            {value} 日
          </span>
        );
      }
      default:
        return (
          <PickerCell
            field={key as PickerField}
            task={task}
            options={options}
            disabled={!canEdit}
            onPatch={patch}
            className="h-full w-full px-2"
          />
        );
    }
  }

  function renderBar(task: Task, row: TaskRow) {
    const span = spans.get(task.id);
    if (!span) {
      if (!canEdit) return null;
      return (
        <div
          onPointerDown={(e) => startCreateBar(e, task.id)}
          title="クリックした日に日程を設定（ドラッグで期間）"
          className="absolute inset-0 cursor-cell touch-none hover:bg-blue-50/50"
        />
      );
    }
    const x = xOf(span.start);
    const width = (daysBetween(span.start, span.end) + 1) * px;
    const summary = summaryIds.has(task.id);
    const derived = !!span.derived;
    const epic = taskIssueTypeOf(task) === 'EPIC';
    const done = isDone(task);
    const point = isMilestonePoint(task) && !summary;
    const critical = view.showCritical && analysis.critical.has(task.id);
    const overdue = !done && span.end < today;
    const value = progressDrag?.id === task.id ? progressDrag.value : (progress.get(task.id) ?? 0);
    const movable = canEdit && !derived;
    const baseline = view.showBaseline
      ? ownSpan({ startDate: task.baselineStartDate ?? null, dueDate: task.baselineDueDate ?? null })
      : null;
    const slip = baseline ? daysBetween(baseline.end, span.end) : 0;
    const tip = [
      task.title,
      `${formatSpan(span)}（${daysBetween(span.start, span.end) + 1}日）  進捗 ${value}%`,
      baseline && slip !== 0 && `計画より ${Math.abs(slip)} 日${slip > 0 ? '遅れ' : '前倒し'}`,
      overdue && '期限を過ぎています',
      derived && '所属するタスクの期間です',
    ]
      .filter(Boolean)
      .join('\n');
    const open = () => props.onOpen(task.id);
    const labelLeft = (point ? x + width / 2 + 12 : x + width) + 8;

    return (
      <>
        {baseline && (
          <div
            className="absolute bottom-1 h-1 rounded-full bg-gray-400/70"
            style={{ left: xOf(baseline.start), width: (daysBetween(baseline.start, baseline.end) + 1) * px }}
            title={`ベースライン ${formatSpan(baseline)}`}
          />
        )}
        <div
          data-bar={task.id}
          role="button"
          tabIndex={0}
          aria-label={`${task.title} ${formatSpan(span)}`}
          title={tip}
          onPointerDown={(e) => movable && startBarDrag(e, task.id, 'move', span)}
          onClick={() => !movable && open()}
          onKeyDown={(e) => e.key === 'Enter' && open()}
          className={cn(
            'group/bar absolute z-10 touch-none outline-none focus-visible:ring-2 focus-visible:ring-blue-500',
            movable ? 'cursor-grab active:cursor-grabbing' : 'cursor-pointer',
            link?.over === task.id && 'ring-2 ring-blue-500',
            row.dimmed && 'opacity-40',
          )}
          style={point ? { left: x + width / 2 - 9, width: 18, top: 9, height: 18 } : { left: x, width, top: 8, height: 20 }}
        >
          {point ? (
            <span
              className={cn(
                'absolute inset-[2.5px] rotate-45 rounded-[2px]',
                done ? 'bg-emerald-500' : overdue || critical ? 'bg-rose-500' : 'bg-amber-500',
              )}
            />
          ) : summary || epic ? (
            <span
              className={cn(
                'absolute inset-x-0 top-1 h-2.5 overflow-hidden rounded-sm',
                epic ? 'bg-purple-200' : 'bg-slate-300',
                derived && 'opacity-70',
                critical && 'ring-2 ring-rose-500',
              )}
            >
              <span className={cn('block h-full', epic ? 'bg-purple-600' : 'bg-slate-600')} style={{ width: `${value}%` }} />
            </span>
          ) : (
            <span
              className={cn(
                'absolute inset-0 overflow-hidden rounded border',
                done
                  ? 'border-emerald-300 bg-emerald-100'
                  : task.status === 'IN_PROGRESS'
                    ? 'border-blue-300 bg-blue-100'
                    : 'border-slate-300 bg-slate-100',
                critical && 'border-rose-500 ring-1 ring-rose-500',
                !critical && overdue && 'border-red-400',
              )}
            >
              <span
                className={cn('block h-full', done ? 'bg-emerald-400' : task.status === 'IN_PROGRESS' ? 'bg-blue-400' : 'bg-slate-300')}
                style={{ width: `${value}%` }}
              />
            </span>
          )}

          {movable && !summary && !point && (
            <>
              <Handle side="left" onPointerDown={(e) => startBarDrag(e, task.id, 'start', span)} />
              <Handle side="right" onPointerDown={(e) => startBarDrag(e, task.id, 'end', span)} />
              {!done && !epic && (
                <span
                  onPointerDown={(e) => startProgressDrag(e, task.id, x, width)}
                  title={`進捗 ${value}%（ドラッグで変更）`}
                  className="absolute -bottom-1.5 h-2.5 w-2.5 -translate-x-1/2 cursor-ew-resize touch-none rounded-full border-2 border-white bg-blue-600 opacity-0 shadow group-hover/bar:opacity-100"
                  style={{ left: `${Math.max(4, Math.min(96, value))}%` }}
                />
              )}
            </>
          )}
          {movable && (
            <span
              onPointerDown={(e) => startLink(e, task.id)}
              title="後続のタスクへドラッグして依存を作成"
              className="absolute -right-4 top-1/2 h-3 w-3 -translate-y-1/2 cursor-crosshair touch-none rounded-full border-2 border-blue-500 bg-white opacity-0 group-hover/bar:opacity-100"
            />
          )}
        </div>
        <span
          className="pointer-events-none absolute top-0 flex h-full items-center gap-1.5 whitespace-nowrap pl-3 text-xs text-gray-600"
          style={{ left: labelLeft }}
        >
          {task.title}
          {value > 0 && !done && <span className="text-[10px] tabular-nums text-gray-400">{value}%</span>}
          {overdue && <span className="text-[10px] font-medium text-red-600">期限切れ</span>}
          {slip > 0 && <span className="text-[10px] text-amber-600">+{slip}日</span>}
        </span>
        {(x + width < viewport.left || x > viewport.left + timelineWidth) && (
          <button
            type="button"
            onClick={() => scrollToDate(span.start)}
            title={`${formatSpan(span)} へ移動`}
            aria-label={`${task.title}のバーへ移動`}
            className="absolute top-2 z-10 rounded border border-gray-200 bg-white p-0.5 text-gray-400 opacity-60 hover:text-gray-800 hover:opacity-100"
            style={{ left: x > viewport.left ? viewport.left + timelineWidth - 34 : viewport.left + 6 }}
          >
            {x > viewport.left ? <ArrowRight className="h-3.5 w-3.5" /> : <ArrowLeft className="h-3.5 w-3.5" />}
          </button>
        )}
      </>
    );
  }
}

/** バーの両端をつかむ部分。 */
function Handle({
  side,
  onPointerDown,
}: {
  side: 'left' | 'right';
  onPointerDown: (e: ReactPointerEvent) => void;
}) {
  return (
    <span
      onPointerDown={onPointerDown}
      className={cn(
        'absolute inset-y-0 w-1.5 cursor-ew-resize touch-none rounded bg-gray-500/60 opacity-0 group-hover/bar:opacity-100',
        side === 'left' ? 'left-0' : 'right-0',
      )}
    />
  );
}

/** タイトル。クリックでその場で編集する。 */
function TitleCell({
  title,
  done,
  canEdit,
  onCommit,
}: {
  title: string;
  done: boolean;
  canEdit: boolean;
  onCommit: (title: string) => void;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const text = cn('min-w-0 truncate text-left text-sm', done ? 'text-gray-400 line-through' : 'text-gray-800');
  if (!canEdit) return <span className={text} title={title}>{title}</span>;
  if (draft === null) {
    return (
      <button type="button" title={title} onClick={() => setDraft(title)} className={cn(text, 'cursor-text')}>
        {title}
      </button>
    );
  }
  const commit = () => {
    const next = draft.trim();
    setDraft(null);
    if (next && next !== title) onCommit(next);
  };
  return (
    <input
      autoFocus
      value={draft}
      aria-label="タスク名"
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.nativeEvent.isComposing) return;
        if (e.key === 'Enter') commit();
        if (e.key === 'Escape') {
          e.stopPropagation();
          setDraft(null);
        }
      }}
      className="min-w-0 flex-1 rounded border border-blue-400 bg-white px-1 text-sm text-gray-800 focus:outline-none"
    />
  );
}

/** 「＋ 新規」。Enter のたびに追加し、続けて入力できる。 */
function AddRow({
  defaultType,
  types,
  onCreate,
}: {
  defaultType: TaskIssueType;
  types: readonly TaskIssueType[];
  onCreate: (title: string, type: TaskIssueType) => Promise<void>;
}) {
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState('');
  const [type, setType] = useState(defaultType);
  if (!open) {
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="flex h-full w-full items-center gap-1.5 pl-9 text-sm text-gray-400 hover:bg-gray-50 hover:text-gray-700"
      >
        <Plus className="h-4 w-4" />
        新規
      </button>
    );
  }
  return (
    <div
      className="flex w-full items-center gap-1.5 pl-9 pr-2"
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget) && !title.trim()) setOpen(false);
      }}
    >
      <select
        value={type}
        onChange={(e) => setType(e.target.value as TaskIssueType)}
        aria-label="種別"
        className="rounded border border-gray-300 bg-white py-0.5 text-xs text-gray-700"
      >
        {types.map((t) => (
          <option key={t} value={t}>
            {taskIssueTypeLabels[t].label}
          </option>
        ))}
      </select>
      <input
        autoFocus
        value={title}
        placeholder="名前を入力して Enter"
        aria-label="新しいタスクの名前"
        onChange={(e) => setTitle(e.target.value)}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return;
          if (e.key === 'Escape') {
            e.stopPropagation();
            setTitle('');
            setOpen(false);
          }
          if (e.key === 'Enter' && title.trim()) {
            const name = title.trim();
            setTitle('');
            // 失敗したら、打ち直さなくて済むよう入力を戻す。
            onCreate(name, type).catch(() => setTitle(name));
          }
        }}
        className="min-w-0 flex-1 rounded border border-gray-300 px-2 py-1 text-sm focus:border-blue-400 focus:outline-none"
      />
    </div>
  );
}
