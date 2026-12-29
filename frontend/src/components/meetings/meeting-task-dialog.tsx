'use client';

/** 会議の記録から、AI が日程つきのタスクの案を作る。届いた会議では、先に作ってある候補を出す。 */

import { TaskPlanDialog } from '@/components/tasks/task-plan-dialog';
import { localDateString } from '@/lib/local-date';
import { finishTaskDraft, getTaskDraft, planToTask, suggestMeetingTasks, type TaskDraftSummary } from '@/lib/meeting-tasks';

export function MeetingTaskDialog({
  projectId,
  meeting,
  stored,
  onReviewed,
  onClose,
}: {
  projectId: string;
  meeting: { id: string; title: string; heldAt: string | null };
  /** 届いたときに自動で作ってある候補 */
  stored?: TaskDraftSummary;
  /** 自動で作った候補の確認を終えた（登録した・見送った） */
  onReviewed?: () => void;
  onClose: () => void;
}) {
  const ready = !!stored && stored.count > 0;
  const day = meeting.heldAt ? `（${localDateString(new Date(meeting.heldAt))}）` : '';
  return (
    <TaskPlanDialog
      projectId={projectId}
      title="AIでタスクと日程を作成"
      intro={`「${meeting.title}」の議事録・決定事項・ネクストアクションから${ready ? '自動で作成したタスク候補です' : 'タスクを抽出します'}。日付は、登録済みタスクの日程、マイルストーン、今後の会議、祝日・年末年始をもとに決定します。選択したものだけを登録します。`}
      words={{
        make: '案を作成',
        remake: '案を再作成',
        reading: '会議の記録と全体の日程を読み込んでいます。1〜2分かかることがあります。この画面を開いたままお待ちください。',
        empty: 'この会議の記録からは、新しいタスクは見つかりませんでした。',
        cut: '会議の記録が長いため、途中までを読み込みました。後半のタスクは含まれていない場合があります。',
        evidence: '会議での発言・記録',
      }}
      // 一度見送ったものは、選び直してから登録する
      first={ready ? { load: (signal) => getTaskDraft(projectId, stored.occurrenceId, signal), selected: stored.status === 'READY', reading: 'タスク候補を読み込んでいます。', asked: true } : undefined}
      startError={stored?.status === 'FAILED' ? `自動作成に失敗しました。${stored.error ?? ''}` : null}
      suggest={(focus, signal) => suggestMeetingTasks(projectId, { meetingOccurrenceId: meeting.id, focus }, signal)}
      toTask={(plan) => planToTask(plan, `「${meeting.title}」${day}の議事録から`)}
      review={
        stored?.status === 'READY'
          ? async () => {
              await finishTaskDraft(projectId, meeting.id);
              onReviewed?.();
            }
          : undefined
      }
      onClose={onClose}
    />
  );
}
