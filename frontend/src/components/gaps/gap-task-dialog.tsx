'use client';

/** GAP（課題）からタスクを作る。開くと GAP ごとに1件を並べ、AI に頼むと作業に分けて日程を付ける。 */

import { useRef } from 'react';
import { TaskPlanDialog } from '@/components/tasks/task-plan-dialog';
import { addGapItem, MAX_GAPS, planFromGap, suggestGapTasks, type CreatedGap, type GapSource } from '@/lib/gap-tasks';
import { checkTaskDates, planToTask, type MeetingTaskPlan, type MeetingTaskResult } from '@/lib/meeting-tasks';
import { tasksApi, type Task } from '@/lib/tasks';

export function GapTaskDialog({
  projectId,
  gaps: given,
  onCreated,
  onClose,
}: {
  projectId: string;
  gaps: readonly GapSource[];
  /** GAP一覧に無かった項目を足した。何番目の GAP か */
  onCreated?: (index: number, gap: CreatedGap) => void;
  onClose: () => void;
}) {
  // 足した項目をつなぐと、渡される GAP も変わる。開いたときの並びのまま扱う
  const gaps = useRef(given.slice(0, MAX_GAPS)).current;
  const items = useRef(new Map<number, string>(gaps.flatMap(({ gapItemId }, i) => (gapItemId ? [[i, gapItemId]] : []))));
  const registered = useRef<Task[]>([]);

  const load = async (): Promise<MeetingTaskResult> => {
    const [{ milestones }, { tasks }] = await Promise.all([
      checkTaskDates(projectId, []).catch(() => ({ milestones: [] })),
      tasksApi.list(projectId),
    ]);
    registered.current = tasks;
    return {
      tasks: gaps.map((gap, i) =>
        planFromGap(gap, i, gap.gapItemId ? tasks.filter((task) => task.gapItemId === gap.gapItemId).map(({ title }) => title) : []),
      ),
      known: [],
      milestones,
      cut: false,
    };
  };

  const itemOf = async (index: number) => {
    const saved = items.current.get(index);
    if (saved) return saved;
    const made = await addGapItem(projectId, gaps[index]);
    items.current.set(index, made.id);
    onCreated?.(index, made);
    return made.id;
  };
  const toTask = async (plan: MeetingTaskPlan) => {
    const index = plan.gapIndex ?? -1;
    const gap = gaps[index];
    if (!gap) return planToTask(plan, 'GAPから');
    const input = planToTask(plan, `GAP「${gap.businessArea}」から`);
    // 登録済みのタスクが、ほかの GAP につながっているなら、そのままにする
    const task = registered.current.find(({ id }) => id === plan.taskId);
    return plan.taskId && (!task || task.gapItemId) ? input : { ...input, gapItemId: await itemOf(index) };
  };

  return (
    <TaskPlanDialog
      projectId={projectId}
      title="GAPからタスクを作成"
      intro={
        <>
          タスクの名前・担当・日程を編集し、選択したものだけを登録します。「AIで作成」を押すと、作業ごとに分割し、全体の日程・マイルストーンをもとに日付を決定します。
          {gaps.some(({ gapItemId }) => !gapItemId) && 'GAP一覧に無い項目は、登録時に追加して紐付けます。'}
          {given.length > gaps.length && `件数が多いため、先頭の${MAX_GAPS}件を表示しています。`}
        </>
      }
      words={{
        make: 'AIで作成',
        remake: 'AIで再作成',
        reading: 'GAPと全体の日程を読み込んでいます。1〜2分かかることがあります。この画面を開いたままお待ちください。',
        empty: 'このGAPからは、新しいタスクは見つかりませんでした。',
        evidence: '元のGAP',
      }}
      first={{ load, selected: true, reading: '登録済みのタスクを読み込んでいます。' }}
      suggest={(focus, signal) => suggestGapTasks(projectId, gaps, focus, signal)}
      toTask={toTask}
      onClose={onClose}
    />
  );
}
