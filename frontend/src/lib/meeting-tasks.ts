/** 会議の記録から、日程つきのタスクの案を作る。 */

import { parseDay } from './gantt';
import type { KnownItem } from './known-items';
import { localDateString } from './local-date';
import { responseMessage } from './response-message';
import { isMilestonePoint } from './schedule';
import type { TaskInput, TaskPriority } from './tasks';

const API_URL = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:5021';

export interface TaskMilestone {
  name: string;
  /** YYYY-MM-DD */
  date: string;
}

export interface MeetingTaskPlan {
  /** 登録済みのタスクに日程を入れる案なら、その id */
  taskId: string | null;
  /** 登録済みのタスクの、いまの日程 */
  current: { startDate: string | null; dueDate: string | null } | null;
  title: string;
  description: string | null;
  assigneeName: string | null;
  startDate: string | null;
  dueDate: string | null;
  milestone: string | null;
  priority: TaskPriority;
  /** 先に終わらせるもの。登録済みは taskId、同じ案の中のものは index */
  predecessors: { taskId: string | null; index: number | null; title: string }[];
  reason: string | null;
  evidence: { label: string; text: string }[];
  warnings: string[];
}

export interface MeetingTaskResult {
  tasks: MeetingTaskPlan[];
  /** 会議の記録に出てくるが、前に削除したタスク */
  known: KnownItem[];
  milestones: TaskMilestone[];
  /** 記録が長く、途中までしか読めなかった */
  cut: boolean;
}

export interface PlannedDates {
  taskId?: string;
  title?: string;
  startDate?: string;
  dueDate?: string;
  assigneeName?: string;
  milestone?: string;
  predecessorIds?: string[];
  predecessorIndexes?: number[];
}

/** 届いた会議から自動で作ってある、タスク候補の状態。PENDING=作成中 / READY=確認待ち / FAILED=作成失敗 / DONE=確認済み */
export interface TaskDraftSummary {
  occurrenceId: string;
  title: string;
  heldAt: string | null;
  status: 'PENDING' | 'READY' | 'FAILED' | 'DONE';
  /** まだ登録していない候補の件数 */
  count: number;
  error: string | null;
}

async function call(path: string, fallback: string, init: RequestInit = {}): Promise<Response> {
  const token = localStorage.getItem('accessToken');
  const res = await fetch(`${API_URL}/api/projects/${path}`, {
    ...init,
    headers: { 'Content-Type': 'application/json', ...(token && { Authorization: `Bearer ${token}` }) },
  });
  if (!res.ok) throw new Error(await responseMessage(res, fallback));
  return res;
}
const post = async <T>(path: string, body: unknown, fallback: string, signal?: AbortSignal): Promise<T> =>
  (await call(path, fallback, { method: 'POST', body: JSON.stringify(body), signal })).json();

export const listTaskDrafts = async (projectId: string): Promise<TaskDraftSummary[]> =>
  (await call(`${projectId}/meeting-task-drafts`, 'タスク候補を読み込めませんでした。')).json();

/** 自動で作ってある候補。その後に登録・削除したものは除いてある。 */
export const getTaskDraft = async (projectId: string, occurrenceId: string, signal?: AbortSignal): Promise<MeetingTaskResult> =>
  (await call(`${projectId}/meeting-task-drafts/${occurrenceId}`, 'タスク候補を読み込めませんでした。', { signal })).json();

export const finishTaskDraft = async (projectId: string, occurrenceId: string): Promise<void> => {
  await call(`${projectId}/meeting-task-drafts/${occurrenceId}`, 'タスク候補を確認済みにできませんでした。', { method: 'PATCH', body: JSON.stringify({ done: true }) });
};

/** 会議の記録から、日程つきのタスクの案を AI で作る（登録はしない）。 */
export const suggestMeetingTasks = (
  projectId: string,
  { meetingOccurrenceId, focus }: { meetingOccurrenceId: string; focus?: string },
  signal?: AbortSignal,
) =>
  post<MeetingTaskResult>(
    `${projectId}/tasks/suggest-from-meeting`,
    { meetingOccurrenceId, ...(focus?.trim() && { focus: focus.trim() }) },
    '案を作成できませんでした。再度お試しください。',
    signal,
  );

/** 日付を、全体の日程・マイルストーン・休みと見比べる。渡した順に、1件ごとの問題が返る。 */
export const checkTaskDates = async (projectId: string, tasks: PlannedDates[]) =>
  (await post<{ warnings: string[][] }>(`${projectId}/tasks/check-dates`, { tasks }, '日程を確認できませんでした。')).warnings;

/** 登録するときの中身。登録済みのタスクには、日程と、空いている項目だけを入れる。 */
export function planToTask(plan: MeetingTaskPlan, meeting: { title: string; heldAt: string | null }): TaskInput {
  // 1日だけのタスクにマイルストーンの名前を入れると、ガントではマイルストーンそのもの（◆）になる
  const milestone = plan.milestone && !isMilestonePoint(plan) ? plan.milestone : undefined;
  const dates = {
    startDate: plan.startDate || null,
    dueDate: plan.dueDate || null,
    ...(milestone && { milestone }),
    ...(plan.assigneeName?.trim() && { assigneeName: plan.assigneeName.trim() }),
  };
  if (plan.taskId) return dates as TaskInput;
  const day = meeting.heldAt ? `（${localDateString(new Date(meeting.heldAt))}）` : '';
  const from = [
    plan.reason && `日程の理由: ${plan.reason}`,
    plan.milestone && `間に合わせるマイルストーン: ${plan.milestone}`,
    `「${meeting.title}」${day}の議事録から`,
  ].filter(Boolean);
  return {
    ...dates,
    title: plan.title.trim(),
    priority: plan.priority,
    description: [plan.description, from.join('\n')].filter(Boolean).join('\n\n'),
  } as TaskInput;
}

const DAY = 86_400_000;

/** 案とマイルストーンを 1 本の帯に並べるための物差し。最後の期限の次のマイルストーンまでを入れる。 */
export function planScale(plans: Pick<MeetingTaskPlan, 'startDate' | 'dueDate'>[], milestones: TaskMilestone[], today = localDateString()) {
  const time = (day: string | null | undefined) => parseDay(day ?? null)?.getTime();
  const days = plans.flatMap((p) => [time(p.startDate), time(p.dueDate)]).filter((t): t is number => t !== undefined);
  const now = time(today)!;
  const from = Math.min(now, ...days);
  const last = Math.max(now, ...days);
  const shown = milestones.filter((m) => time(m.date)! >= from);
  const next = shown.find((m) => time(m.date)! >= last);
  const to = Math.max(last, next ? time(next.date)! : last) + 3 * DAY;
  const at = (t: number) => ((t - from) / (to - from)) * 100;
  return {
    /** 期間の、左からの位置と長さ（％）。両方の日付を含む */
    span(start: string | null, due: string | null) {
      const [s, e] = [time(start) ?? time(due), time(due) ?? time(start)];
      return s === undefined || e === undefined || e < s ? null : { left: at(s), width: at(e + DAY) - at(s) };
    },
    milestones: shown.filter((m) => time(m.date)! <= to).map((m) => ({ ...m, left: at(time(m.date)! + DAY / 2) })),
  };
}
