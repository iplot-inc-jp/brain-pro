import { nameKey, toMatch, type KnownItem } from '../../../infrastructure/known-items/known-items';
import type { SuggestMeetingTasksOutput } from './suggest-meeting-tasks.use-case';
import { checkTaskDates, isDone, milestonesOf, ymd } from './task-dates';
import type { TaskOutput } from './task.output';

/** 作っておいた候補を、いまのタスクに合わせる。その後に登録・削除・完了・日程の変更があったものは外し、日程の問題を見直す。 */
export function refreshTaskPlans(
  stored: SuggestMeetingTasksOutput,
  tasks: readonly TaskOutput[],
  gone: readonly KnownItem[],
  today: Date,
): SuggestMeetingTasksOutput {
  const byId = new Map(tasks.map((task) => [task.id, task]));
  const byName = new Map(tasks.map((task) => [nameKey(task.title), task]));
  const goneByName = new Map(gone.map((item) => [nameKey(item.name), item]));
  const known = new Map(stored.known.filter(({ id }) => gone.some((item) => item.id === id)).map((item) => [item.id, item]));

  const kept = stored.tasks.flatMap((plan, i) => {
    if (plan.taskId) {
      const task = byId.get(plan.taskId);
      const untouched = task && ymd(task.startDate) === plan.current?.startDate && ymd(task.dueDate) === plan.current?.dueDate;
      return untouched && !isDone(task) ? [i] : [];
    }
    const name = nameKey(plan.title);
    if (byName.has(name)) return [];
    const deleted = goneByName.get(name);
    if (deleted) known.set(deleted.id, toMatch(deleted));
    return deleted ? [] : [i];
  });
  const plans = kept.map((i) => ({
    ...stored.tasks[i],
    predecessors: stored.tasks[i].predecessors.flatMap((before) => {
      if (before.index === null) return byId.has(before.taskId ?? '') ? [before] : [];
      const index = kept.indexOf(before.index);
      if (index >= 0) return [{ ...before, index }];
      const source = stored.tasks[before.index];
      const task = byId.get(source.taskId ?? '') ?? byName.get(nameKey(source.title));
      return task ? [{ taskId: task.id, index: null, title: task.title }] : [];
    }),
  }));
  const warnings = checkTaskDates(
    plans.map((plan) => ({
      ...plan,
      predecessorIds: plan.predecessors.flatMap((p) => p.taskId ?? []),
      predecessorIndexes: plan.predecessors.flatMap((p) => p.index ?? []),
    })),
    tasks,
    today,
  );
  return {
    tasks: plans.map((plan, i) => ({ ...plan, warnings: warnings[i] })),
    known: Array.from(known.values()),
    milestones: milestonesOf(tasks),
    cut: stored.cut,
  };
}
