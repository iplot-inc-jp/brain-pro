// 日程計算（PMBOK のスケジュール管理）の純粋関数。
//
// 依存関係（FS / SS / FF / SF ＋ ラグ）から、余裕日数・クリティカルパス・日程の矛盾を求め、
// タスクを動かしたときに後続をどうずらすかを決める。進捗の積み上げと EVM もここで扱う。
// 日付は「その日いっぱい」を表す両端込みの日単位（1/3〜1/5 は 3 日間）。

import { addDays, daysBetween, parseDay } from './gantt';
import type { Task, TaskDependency } from './tasks';

export interface Span {
  start: Date;
  end: Date;
}

/** 日程の変更 1 件（一括更新 API にそのまま渡せる 'YYYY-MM-DD'）。 */
export interface ScheduleChange {
  id: string;
  startDate: string;
  dueDate: string;
}

export const toYmd = (d: Date): string => d.toISOString().slice(0, 10);

export const isDone = (t: Pick<Task, 'status'>): boolean =>
  t.status === 'RESOLVED' || t.status === 'CLOSED';

/** タスク自身の日付から期間を作る。片方だけなら 1 日、両方無ければ null。 */
export function ownSpan(t: Pick<Task, 'startDate' | 'dueDate'>): Span | null {
  const s = parseDay(t.startDate);
  const e = parseDay(t.dueDate);
  if (!s && !e) return null;
  const start = s ?? e!;
  const end = e ?? s!;
  return start <= end ? { start, end } : { start: end, end: start };
}

/** ◆ で描く「点」のマイルストーンか。期間のあるタスクは、名前が付いていても通常のバーにする。 */
export function isMilestonePoint(t: Pick<Task, 'milestone' | 'startDate' | 'dueDate'>): boolean {
  if (!t.milestone) return false;
  const span = ownSpan(t);
  return !!span && daysBetween(span.start, span.end) === 0;
}

function childrenIndex(tasks: Task[]): Map<string, Task[]> {
  const ids = new Set(tasks.map((t) => t.id));
  const map = new Map<string, Task[]>();
  for (const t of tasks) {
    if (!t.parentId || !ids.has(t.parentId)) continue;
    const list = map.get(t.parentId);
    if (list) list.push(t);
    else map.set(t.parentId, [t]);
  }
  return map;
}

/**
 * 画面に描く期間。子に日付がある親は子の期間（サーバーの集計と同じ）、日付の無いエピックは
 * 所属するタスクの期間を使う（derived = 本人の日付ではないので、動かせない）。
 */
export function effectiveSpans(tasks: Task[]): Map<string, Span & { derived?: boolean }> {
  const children = childrenIndex(tasks);
  const result = new Map<string, Span & { derived?: boolean }>();
  const visiting = new Set<string>();
  const union = (list: Span[]): Span | null =>
    list.length === 0
      ? null
      : {
          start: new Date(Math.min(...list.map((s) => s.start.getTime()))),
          end: new Date(Math.max(...list.map((s) => s.end.getTime()))),
        };
  const spanOf = (t: Task): Span | null => {
    const known = result.get(t.id);
    if (known) return known;
    if (visiting.has(t.id)) return null;
    visiting.add(t.id);
    const kids = (children.get(t.id) ?? []).map(spanOf).filter((s): s is Span => !!s);
    const span = union(kids) ?? ownSpan(t);
    visiting.delete(t.id);
    if (span) result.set(t.id, span);
    return span;
  };
  tasks.forEach(spanOf);
  for (const t of tasks) {
    if (t.issueType !== 'EPIC' || result.has(t.id)) continue;
    const span = union(
      tasks.flatMap((m) => (m.epicId === t.id && result.get(m.id)) || []),
    );
    if (span) result.set(t.id, { ...span, derived: true });
  }
  return result;
}

/** 依存が許す余り日数。0 なら隙間なし、負なら足りない（矛盾）。 */
function dependencySlack(dep: TaskDependency, succ: Task, p: Span, s: Span): number {
  const lag = dep.lagDays ?? 0;
  switch (dep.type ?? 'FS') {
    case 'SS':
      return daysBetween(p.start, s.start) - lag;
    case 'FF':
      return daysBetween(p.end, s.end) - lag;
    case 'SF':
      return daysBetween(p.start, s.end) + 1 - lag;
    default:
      // 通常は翌日から開始。マイルストーンはその日の終わりに達成するものなので、同日に置ける。
      return daysBetween(p.end, s.start) - lag - (isMilestonePoint(succ) ? 0 : 1);
  }
}

export interface ScheduleAnalysis {
  /** 余裕日数。全体の終了日と後続に影響せず、何日遅らせられるか。負はすでに矛盾あり。 */
  float: Map<string, number>;
  /** 余裕が無い未完了タスク（遅れると全体が遅れる）。 */
  critical: Set<string>;
  /** 矛盾している依存の id → 足りない日数。 */
  violations: Map<string, number>;
  /** 全体の終了日。 */
  projectEnd: Date | null;
}

export function analyzeSchedule(tasks: Task[], dependencies: TaskDependency[]): ScheduleAnalysis {
  const byId = new Map(tasks.map((t) => [t.id, t]));
  const children = childrenIndex(tasks);
  const spans = new Map<string, Span>();
  let projectEnd: Date | null = null;
  for (const t of tasks) {
    const span = ownSpan(t);
    if (!span) continue;
    spans.set(t.id, span);
    if (!projectEnd || span.end > projectEnd) projectEnd = span.end;
  }

  const violations = new Map<string, number>();
  const outgoing = new Map<string, Array<{ dep: TaskDependency; slack: number }>>();
  for (const dep of dependencies) {
    const p = spans.get(dep.predecessorId);
    const s = spans.get(dep.successorId);
    if (!p || !s) continue;
    const slack = dependencySlack(dep, byId.get(dep.successorId)!, p, s);
    if (slack < 0) violations.set(dep.id, -slack);
    const list = outgoing.get(dep.predecessorId);
    if (list) list.push({ dep, slack });
    else outgoing.set(dep.predecessorId, [{ dep, slack }]);
  }

  const float = new Map<string, number>();
  const visiting = new Set<string>();
  const floatOf = (id: string): number => {
    const known = float.get(id);
    if (known !== undefined) return known;
    const span = spans.get(id);
    if (!span || visiting.has(id)) return Infinity; // 日付なし / 循環した既存データ
    visiting.add(id);

    let value = daysBetween(span.end, projectEnd!);
    for (const { dep, slack } of outgoing.get(id) ?? []) {
      value = Math.min(value, slack + floatOf(dep.successorId));
    }
    // 親に張られた依存は、親の開始日・終了日を決めている子に効く。終了側はその子が
    // 親の終了日に届くまでの日数だけ余裕が増え、開始側は最初に始まる子だけが対象になる。
    const seen = new Set([id]);
    for (
      let parent = byId.get(byId.get(id)!.parentId ?? '');
      parent && !seen.has(parent.id);
      parent = byId.get(parent.parentId ?? '')
    ) {
      seen.add(parent.id);
      const parentSpan = spans.get(parent.id);
      if (!parentSpan) continue;
      for (const { dep, slack } of outgoing.get(parent.id) ?? []) {
        const byStart = dep.type === 'SS' || dep.type === 'SF';
        if (byStart && span.start > parentSpan.start) continue;
        const spare = byStart ? 0 : daysBetween(span.end, parentSpan.end);
        value = Math.min(value, slack + spare + floatOf(dep.successorId));
      }
    }
    // 親の余裕は、配下でいちばん余裕の無いタスクと同じ。
    for (const child of children.get(id) ?? []) value = Math.min(value, floatOf(child.id));

    visiting.delete(id);
    float.set(id, value);
    return value;
  };
  for (const id of Array.from(spans.keys())) floatOf(id);

  const critical = new Set<string>();
  float.forEach((value, id) => {
    if (value <= 0 && !isDone(byId.get(id)!)) critical.add(id);
  });
  return { float, critical, violations, projectEnd };
}

/**
 * タスクを新しい期間へ動かしたときの、全タスクの日程変更を返す。
 *
 * - 子に日付がある親は、配下をまとめて同じ日数だけ動かす。親自身の日付はサーバーが
 *   子から求め直すので、変更には含めない。
 * - cascade なら、依存に収まらなくなった後続を必要な分だけ後ろへずらす（隙間は吸収し、
 *   前倒しはしない）。完了したタスクは動かさない。
 */
export function moveTask(
  tasks: Task[],
  dependencies: TaskDependency[],
  taskId: string,
  next: Span,
  options: { cascade?: boolean } = {},
): ScheduleChange[] {
  const byId = new Map(tasks.map((t) => [t.id, t]));
  const children = childrenIndex(tasks);
  const own = new Map<string, Span | null>(tasks.map((t) => [t.id, ownSpan(t)]));
  const changed = new Set<string>();

  const spanOf = (id: string, seen = new Set<string>()): Span | null => {
    if (seen.has(id)) return null;
    seen.add(id);
    const kids = (children.get(id) ?? [])
      .map((c) => spanOf(c.id, seen))
      .filter((s): s is Span => !!s);
    if (kids.length === 0) return own.get(id) ?? null;
    return {
      start: new Date(Math.min(...kids.map((s) => s.start.getTime()))),
      end: new Date(Math.max(...kids.map((s) => s.end.getTime()))),
    };
  };
  const hasDatedChildren = (id: string) => (children.get(id) ?? []).some((c) => spanOf(c.id));

  const shift = (id: string, days: number, seen = new Set<string>()) => {
    if (seen.has(id)) return;
    seen.add(id);
    if (hasDatedChildren(id)) {
      for (const c of children.get(id)!) shift(c.id, days, seen);
      return;
    }
    const span = own.get(id);
    if (!span) return;
    own.set(id, { start: addDays(span.start, days), end: addDays(span.end, days) });
    changed.add(id);
  };

  if (hasDatedChildren(taskId)) {
    shift(taskId, daysBetween(spanOf(taskId)!.start, next.start));
  } else {
    own.set(taskId, next);
    changed.add(taskId);
  }

  if (options.cascade) {
    const outgoing = new Map<string, TaskDependency[]>();
    for (const d of dependencies) {
      outgoing.set(d.predecessorId, [...(outgoing.get(d.predecessorId) ?? []), d]);
    }
    // 動いたタスクと、期間が変わりうる祖先・配下を起点に、後続を順に確かめる。
    const related = (id: string): string[] => {
      const out: string[] = [];
      const seen = new Set<string>();
      const down = (x: string) => {
        if (seen.has(x)) return;
        seen.add(x);
        out.push(x);
        for (const c of children.get(x) ?? []) down(c.id);
      };
      down(id);
      for (let p = byId.get(id)?.parentId; p && !seen.has(p); p = byId.get(p)?.parentId) {
        seen.add(p);
        out.push(p);
      }
      return out;
    };
    const queue = related(taskId);
    // 循環した既存データでも必ず終わるように、1 依存あたりの処理回数に上限を置く。
    let budget = (dependencies.length + 1) * 20;
    while (queue.length > 0 && budget > 0) {
      const id = queue.shift()!;
      for (const dep of outgoing.get(id) ?? []) {
        budget -= 1;
        const succ = byId.get(dep.successorId);
        const p = spanOf(id);
        const s = succ && spanOf(succ.id);
        if (!succ || !p || !s || isDone(succ) || succ.id === taskId) continue;
        const slack = dependencySlack(dep, succ, p, s);
        if (slack >= 0) continue;
        shift(succ.id, -slack);
        queue.push(...related(succ.id));
      }
    }
  }

  return tasks
    .filter((t) => changed.has(t.id))
    .map((t) => {
      const span = own.get(t.id)!;
      return { id: t.id, startDate: toYmd(span.start), dueDate: toYmd(span.end) };
    });
}

/**
 * 親とエピックの進捗を、配下の末端タスクの加重平均で求める（末端は自身の進捗。完了は 100%）。
 * 重みは工数 → 日数 → 件数の順で、配下の全タスクに揃っているものを使う。
 */
export function rollupProgress(tasks: Task[]): Map<string, number> {
  const children = childrenIndex(tasks);
  const members = new Map<string, Task[]>();
  for (const t of tasks) {
    if (t.epicId) members.set(t.epicId, [...(members.get(t.epicId) ?? []), t]);
  }
  const leavesOf = (t: Task, seen: Set<string>): Task[] => {
    if (seen.has(t.id)) return [];
    seen.add(t.id);
    const below = [...(children.get(t.id) ?? []), ...(members.get(t.id) ?? [])];
    return below.length === 0 ? [t] : below.flatMap((c) => leavesOf(c, seen));
  };
  const own = (t: Task) => (isDone(t) ? 100 : Math.max(0, Math.min(100, t.progress ?? 0)));

  const result = new Map<string, number>();
  for (const t of tasks) {
    const leaves = leavesOf(t, new Set());
    const hours = leaves.map((l) => l.estimatedHours ?? 0);
    const days = leaves.map((l) => {
      const span = ownSpan(l);
      return span ? daysBetween(span.start, span.end) + 1 : 0;
    });
    const weights = [hours, days].find((w) => w.every((x) => x > 0)) ?? leaves.map(() => 1);
    const total = weights.reduce((a, b) => a + b, 0);
    result.set(
      t.id,
      total === 0
        ? own(t)
        : Math.round(leaves.reduce((sum, l, i) => sum + own(l) * weights[i], 0) / total),
    );
  }
  return result;
}

export interface EarnedValue {
  /** 完成時総予算（予定工数の合計・時間）。 */
  bac: number;
  /** 計画価値：今日までに終わっているはずの工数。 */
  pv: number;
  /** 出来高：実際に終わった工数。 */
  ev: number;
  /** 実績工数。 */
  ac: number;
  /** スケジュール効率（EV / PV）。1 未満は遅れ。 */
  spi: number | null;
  /** コスト効率（EV / AC）。1 未満は工数超過。実績が無ければ null。 */
  cpi: number | null;
  /** 完成時の工数見込み（BAC / CPI）。 */
  eac: number | null;
}

/** 予定工数と日程が揃った末端タスクから EVM を求める。対象が無ければ null。 */
export function earnedValue(tasks: Task[], today: Date): EarnedValue | null {
  const children = childrenIndex(tasks);
  let bac = 0;
  let pv = 0;
  let ev = 0;
  let ac = 0;
  for (const t of tasks) {
    if (children.has(t.id) || !t.estimatedHours) continue;
    // 計画は、承認済みのベースラインがあればそれを使う（引き直した日程で遅れを隠さない）。
    const plan =
      ownSpan({
        startDate: t.baselineStartDate ?? null,
        dueDate: t.baselineDueDate ?? null,
      }) ?? ownSpan(t);
    if (!plan) continue;
    const length = daysBetween(plan.start, plan.end) + 1;
    const elapsed = Math.max(0, Math.min(length, daysBetween(plan.start, today) + 1));
    bac += t.estimatedHours;
    pv += (t.estimatedHours * elapsed) / length;
    ev += t.estimatedHours * (isDone(t) ? 1 : Math.max(0, Math.min(100, t.progress ?? 0)) / 100);
    ac += t.actualHours ?? 0;
  }
  if (bac === 0) return null;
  const cpi = ac > 0 ? ev / ac : null;
  return { bac, pv, ev, ac, spi: pv > 0 ? ev / pv : null, cpi, eac: cpi ? bac / cpi : null };
}
