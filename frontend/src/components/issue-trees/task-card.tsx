'use client';

import { memo } from 'react';
import Link from 'next/link';
import { Handle, Position, type NodeProps } from '@xyflow/react';
import { ListChecks } from 'lucide-react';
import { localDateString } from '@/lib/local-date';
import { shortDate } from '@/lib/record-fields';
import { taskStatusLabels, type Task } from '@/lib/tasks';

export type TaskCardData = { task: Task; href: string };

/** 打ち手や原因の右に並ぶ、タスクのカード。押すとタスクが開く。 */
export const TaskCard = memo(function TaskCard({ data }: NodeProps) {
  const { task, href } = data as unknown as TaskCardData;
  const status = taskStatusLabels[task.status];
  const done = task.status === 'RESOLVED' || task.status === 'CLOSED';
  const late = !done && !!task.dueDate && task.dueDate.slice(0, 10) < localDateString();
  return (
    <Link
      href={href}
      title={`タスクを開く：${task.title}`}
      // 動かせず選べないカードは、図の側では押せない扱いになるので、ここで戻す
      style={{ pointerEvents: 'all' }}
      className="nodrag nopan block w-[220px] rounded-lg border-2 border-gray-400 bg-gray-50 px-3 py-2 shadow-sm transition hover:border-blue-500 hover:bg-blue-50"
    >
      <Handle type="target" position={Position.Left} isConnectable={false} className="!bg-gray-300" />
      <span className="mb-1 flex items-center justify-between gap-1">
        <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-gray-600">
          <ListChecks className="h-3 w-3" aria-hidden="true" />
          タスク
        </span>
        <span className={`rounded border px-1.5 py-0.5 text-[10px] font-medium ${status?.color ?? 'border-gray-200 bg-gray-100 text-gray-600'}`}>
          {status?.label ?? task.status}
        </span>
      </span>
      <span className={`block break-words text-sm leading-snug ${done ? 'text-gray-500' : 'text-gray-900'}`}>{task.title}</span>
      <span className="mt-1 flex flex-wrap items-center gap-x-2 text-[11px] text-gray-600">
        <span>{task.assigneeName || '担当なし'}</span>
        <span className={late ? 'font-semibold text-red-700' : undefined}>
          {task.dueDate ? `${shortDate(task.dueDate)}${late ? '（期限切れ）' : ''}` : '期限なし'}
        </span>
        {task.progress > 0 && <span className="tabular-nums">{task.progress}%</span>}
      </span>
    </Link>
  );
});
