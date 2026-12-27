import { dayOffName, parseJstDay } from '../../../domain';
import type { TaskOutput } from './task.output';

/** 全体の日程（登録済みのタスク）と見比べて、これから入れる日付の問題を見つける。AI は使わない。 */

export type ScheduledTask = Pick<
  TaskOutput,
  'id' | 'title' | 'status' | 'issueType' | 'parentId' | 'assigneeName' | 'milestone' | 'startDate' | 'dueDate'
>;

export interface Milestone {
  name: string;
  /** YYYY-MM-DD */
  date: string;
}

/** これから日付を入れるタスク。日付は YYYY-MM-DD。 */
export interface PlannedTask {
  /** 登録済みのタスクの日付を直すときの id */
  taskId?: string | null;
  title?: string | null;
  startDate?: string | null;
  dueDate?: string | null;
  assigneeName?: string | null;
  milestone?: string | null;
  /** 先に終わらせる、登録済みのタスク */
  predecessorIds?: string[];
  /** 先に終わらせるタスクが、同じ一覧の中にあるときの位置（0 から） */
  predecessorIndexes?: number[];
}

/** 同じ人の仕事が、同じ期間にこれだけ重なったら知らせる */
const TOO_MANY = 4;

export const isDone = (task: Pick<ScheduledTask, 'status'>) => task.status === 'RESOLVED' || task.status === 'CLOSED';
export const ymd = (day: Date | null) => day?.toISOString().slice(0, 10) ?? null;
/** マイルストーンの名前。印だけが付いているタスク（'true'）は、題名を名前とみなす */
const milestoneName = (task: Pick<ScheduledTask, 'milestone' | 'title'>) => {
  const name = task.milestone?.trim();
  return !name || name === 'false' ? null : name === 'true' ? task.title : name;
};
const short = (day: Date) => `${day.getUTCMonth() + 1}/${day.getUTCDate()}`;
const toDay = (value: string | null | undefined) => (value ? parseJstDay(value) : null);

/** マイルストーンとその日付（早い順）。1日だけのタスクがあればその日、なければ名前の付いたタスクの最後の日。 */
export function milestonesOf(tasks: readonly ScheduledTask[]): Milestone[] {
  const found = new Map<string, { point: string | null; last: string; open: boolean }>();
  for (const task of tasks) {
    const name = milestoneName(task);
    const last = ymd(task.dueDate ?? task.startDate);
    if (!name || !last) continue;
    const isPoint = ymd(task.startDate ?? task.dueDate) === last;
    const before = found.get(name) ?? { point: null, last: '', open: false };
    found.set(name, {
      point: isPoint && last > (before.point ?? '') ? last : before.point,
      last: last > before.last ? last : before.last,
      open: before.open || !isDone(task),
    });
  }
  return Array.from(found, ([name, { point, last, open }]) => ({ name, date: point ?? last, open }))
    .filter(({ open }) => open)
    .map(({ name, date }) => ({ name, date }))
    .sort((a, b) => a.date.localeCompare(b.date));
}

/** 1件ごとに、日付の問題を文で返す（なければ空）。 */
export function checkTaskDates(
  planned: readonly PlannedTask[],
  tasks: readonly ScheduledTask[],
  today: Date,
): string[][] {
  const byId = new Map(tasks.map((task) => [task.id, task]));
  const milestones = new Map(milestonesOf(tasks).map(({ name, date }) => [name, date]));
  const items = planned.map((item) => ({ ...item, start: toDay(item.startDate), due: toDay(item.dueDate) }));

  // 担当の重なりを数えるもとになる仕事。いま直しているタスク・親・エピック・終わったものは除く
  const editing = new Set(planned.map((item) => item.taskId));
  const parents = new Set(tasks.map((task) => task.parentId));
  const work = [
    ...tasks
      .filter((t) => !editing.has(t.id) && !parents.has(t.id) && t.issueType !== 'EPIC' && !isDone(t))
      .map((t) => ({ item: null, who: t.assigneeName, start: t.startDate ?? t.dueDate, due: t.dueDate ?? t.startDate })),
    ...items.map((item) => ({ item, who: item.assigneeName, start: item.start ?? item.due, due: item.due ?? item.start })),
  ];

  return items.map((item) => {
    const { start, due } = item;
    const warnings: string[] = [];
    if (start && due && start > due) warnings.push('期限が開始日より前になっています。');
    if (due && due < today) warnings.push(`期限（${short(due)}）が、もう過ぎています。`);
    for (const [label, day] of [['開始日', start], ['期限', due]] as const) {
      const off = day && day >= today && dayOffName(day);
      if (off) warnings.push(`${label}の${short(day)}は休みです（${off}）。`);
    }

    const goal = item.milestone && milestones.get(item.milestone);
    if (goal && due && due > new Date(goal)) {
      warnings.push(`マイルストーン「${item.milestone}」（${short(new Date(goal))}）に間に合いません。`);
    }

    const before = [
      ...(item.predecessorIds ?? []).flatMap((id) => {
        const task = byId.get(id);
        return task && !isDone(task) ? { title: task.title, due: task.dueDate } : [];
      }),
      ...(item.predecessorIndexes ?? []).flatMap((i) => items[i] ?? []),
    ];
    for (const { title, due: end } of before) {
      if (start && end && start <= end) {
        warnings.push(`先に終わらせる「${title ?? ''}」（${short(end)}まで）が終わる前に始まります。`);
      }
    }

    const from = start ?? due;
    const to = due ?? start;
    if (item.assigneeName && from && to) {
      const others = work.filter(
        (w) => w.item !== item && w.who === item.assigneeName && w.start && w.due && w.start <= to && w.due >= from,
      ).length;
      if (others >= TOO_MANY) warnings.push(`同じ期間に、${item.assigneeName}さんのほかのタスクが${others}件あります。`);
    }
    return warnings;
  });
}
