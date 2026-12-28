'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { ListTodo } from 'lucide-react';
import { useReadOnly } from '@/components/read-only-context';
import { listTaskDrafts, type TaskDraftSummary } from '@/lib/meeting-tasks';

/** 届いた会議から自動で作ったタスク候補のうち、確認待ちのもの。無ければ何も出さない。 */
export function TaskDraftLink({ projectId }: { projectId: string }) {
  const { canEdit } = useReadOnly();
  const [waiting, setWaiting] = useState<TaskDraftSummary[]>([]);
  useEffect(() => {
    if (!canEdit) return;
    let live = true;
    listTaskDrafts(projectId).then(
      (list) => live && setWaiting(list.filter((item) => item.status === 'READY' && item.count > 0)),
      () => undefined,
    );
    return () => { live = false; };
  }, [projectId, canEdit]);
  if (waiting.length === 0) return null;
  const only = waiting.length === 1 ? `?tasks=${waiting[0].occurrenceId}` : '';
  return (
    <Link
      href={`/dashboard/projects/${projectId}/meeting-occurrences${only}`}
      className="ml-2 inline-flex h-7 items-center gap-1 whitespace-nowrap rounded-full bg-blue-700 px-3 text-xs font-medium text-white hover:bg-blue-800"
    >
      <ListTodo className="h-3.5 w-3.5" aria-hidden="true" />
      会議のタスク候補 {waiting.reduce((sum, item) => sum + item.count, 0)}件
    </Link>
  );
}
