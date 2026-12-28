import Link from 'next/link';
import { SEGMENTED, segmentClass } from '@/components/ui/canvas-page';

const VIEWS = [
  { key: 'list', label: '一覧', path: '' },
  { key: 'board', label: 'ボード', path: '?view=board' },
  { key: 'gantt', label: 'ガント', path: '/gantt' },
  { key: 'agile', label: 'アジャイル', path: '/agile' },
] as const;

/** タスクの見方（一覧・ボード・ガント・アジャイル）の切り替え。 */
export function TaskViewNav({ projectId, current }: { projectId: string; current: (typeof VIEWS)[number]['key'] }) {
  return (
    <nav aria-label="タスクの表示形式" className={SEGMENTED}>
      {VIEWS.map(({ key, label, path }) => (
        <Link
          key={key}
          href={`/dashboard/projects/${projectId}/tasks${path}`}
          aria-current={key === current ? 'page' : undefined}
          className={segmentClass(key === current)}
        >
          {label}
        </Link>
      ))}
    </nav>
  );
}
