/** GAP（課題）から、タスクの案を作る。 */

import { api } from './api';
import type { GapItemLite } from './gap-items';
import type { MeetingTaskPlan, MeetingTaskResult } from './meeting-tasks';
import type { TaskPriority } from './tasks';

/** 課題と、背景・目的の「人・もの・金」の1行 */
export interface GapSource {
  /** GAP一覧に登録済みなら、その id */
  gapItemId?: string;
  businessArea: string;
  asisDescription: string;
  tobeDescription: string;
  gapDescription: string;
  ownerName?: string | null;
  priority?: TaskPriority;
}
export type CreatedGap = Pick<GapItemLite, 'id' | 'businessArea' | 'gapDescription'>;

/** 1回に AI へ渡せる GAP の数 */
export const MAX_GAPS = 50;
const TITLE_CHARS = 100;

const textsOf = ({ asisDescription, tobeDescription, gapDescription }: GapSource) =>
  Object.fromEntries(Object.entries({ asisDescription, tobeDescription, gapDescription }).filter(([, text]) => text.trim()));

/** GAP一覧に足す。 */
export const addGapItem = (projectId: string, gap: GapSource): Promise<CreatedGap> =>
  api<CreatedGap>(`/projects/${projectId}/gap-items`, { method: 'POST', body: JSON.stringify({ businessArea: gap.businessArea, ...textsOf(gap) }) });

/** GAP から、作業ごとのタスクと日程を AI で作る（登録はしない）。 */
export const suggestGapTasks = (projectId: string, gaps: readonly GapSource[], focus: string, signal?: AbortSignal) =>
  api<MeetingTaskResult>(`/projects/${projectId}/tasks/suggest-from-gaps`, {
    method: 'POST',
    body: JSON.stringify({
      gaps: gaps.map((gap) => (gap.gapItemId ? { gapItemId: gap.gapItemId } : { businessArea: gap.businessArea, ...textsOf(gap) })),
      ...(focus.trim() && { focus: focus.trim() }),
    }),
    signal,
  });

/** AI を使わない案。GAP 1つにつき1件 */
export function planFromGap(gap: GapSource, gapIndex: number, existing: string[] = []): MeetingTaskPlan {
  const { businessArea, asisDescription, tobeDescription, gapDescription } = gap;
  const line = [gapDescription, tobeDescription, asisDescription].find((text) => text.trim())?.trim().split('\n')[0] ?? '';
  const title = [businessArea.trim(), line].filter(Boolean).join('：');
  const states = [['現状', asisDescription], ['目指す姿', tobeDescription], ['差', gapDescription]];
  return {
    taskId: null, current: null, startDate: null, dueDate: null, milestone: null, reason: null, predecessors: [], evidence: [], warnings: [],
    title: title.length > TITLE_CHARS ? `${title.slice(0, TITLE_CHARS - 1)}…` : title,
    description: states.flatMap(([label, text]) => (text.trim() ? `${label}: ${text.trim()}` : [])).join('\n') || null,
    assigneeName: gap.ownerName ?? null,
    priority: gap.priority ?? 'MEDIUM',
    gapIndex,
    existing,
  };
}
