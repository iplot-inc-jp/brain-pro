'use client';

import { useState } from 'react';
import { ArchiveRestore, Loader2 } from 'lucide-react';
import { cn } from '@/lib/utils';
import { useReadOnly } from '@/components/read-only-context';
import { deletedItemsApi, type DeletedItem, type KnownItem } from '@/lib/known-items';

/** AI の候補のうち、もう登録されているものと、前に削除したもの。新しい候補の下に置く */
export function KnownItems({
  projectId,
  items,
  onRestored,
  restoreItem,
  className,
}: {
  projectId: string;
  items: readonly KnownItem[] | undefined;
  /** 復元したあと、一覧を読み直す */
  onRestored?: () => unknown;
  /** 復元のしかた。渡さなければ、削除済みの項目の共通の API を使う */
  restoreItem?: (item: DeletedItem) => Promise<unknown>;
  className?: string;
}) {
  const live = items?.filter((item) => item.state !== 'DELETED') ?? [];
  const deleted = items?.filter((item) => item.state === 'DELETED') ?? [];
  if (live.length + deleted.length === 0) return null;
  return (
    <div className={cn('space-y-2', className)}>
      <Group title="登録済み" items={live} projectId={projectId} />
      <Group title="削除済み" items={deleted} projectId={projectId} onRestored={onRestored} restoreItem={restoreItem} />
    </div>
  );
}

function Group({ title, items, projectId, onRestored, restoreItem }: { title: string; items: KnownItem[] } & Pick<Parameters<typeof KnownItems>[0], 'projectId' | 'onRestored' | 'restoreItem'>) {
  if (items.length === 0) return null;
  const heading = `${title} ${items.length}件`;
  return (
    <section aria-label={heading} className="rounded-md border border-gray-200 bg-gray-50">
      <h3 className="border-b border-gray-200 px-3 py-1.5 text-xs font-semibold text-gray-600">{heading}</h3>
      <ul className="max-h-56 divide-y divide-gray-100 overflow-y-auto">
        {items.map((item) => (
          <li key={`${item.model}:${item.id}`} className="px-3 py-1.5">
            {item.state === 'DELETED' ? (
              <DeletedRow projectId={projectId} item={item} reason={item.reason} onRestored={onRestored} restoreItem={restoreItem} />
            ) : (
              <div className="flex items-start gap-2 text-sm">
                <span className="min-w-0 flex-1 break-words text-gray-700">
                  {item.name}
                  {item.reason && <span className="block text-xs text-gray-500">{item.reason}</span>}
                </span>
                <span
                  className={cn(
                    'shrink-0 rounded px-1.5 py-0.5 text-xs',
                    item.state === 'DONE' ? 'bg-gray-200 text-gray-700' : 'bg-emerald-50 text-emerald-800',
                  )}
                >
                  {item.status}
                </span>
              </div>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}

/** 削除した1件。押すと、一緒に消えたものとつながりごと元に戻る */
export function DeletedRow({
  projectId,
  item,
  reason,
  onRestored,
  restoreItem = (target) => deletedItemsApi.restore(projectId, target),
}: {
  projectId: string;
  item: DeletedItem;
  reason?: string | null;
  onRestored?: () => unknown;
  restoreItem?: (item: DeletedItem) => Promise<unknown>;
}) {
  const { canEdit } = useReadOnly();
  const [state, setState] = useState<'idle' | 'busy' | 'done'>('idle');
  const [error, setError] = useState<string | null>(null);
  const restore = async () => {
    setState('busy');
    setError(null);
    try {
      await restoreItem(item);
      setState('done');
      onRestored?.();
    } catch (e) {
      setError(e instanceof Error ? e.message : '復元できませんでした。');
      setState('idle');
    }
  };
  return (
    <>
      <div className="flex items-start gap-2 text-sm">
        <span className="min-w-0 flex-1 break-words text-gray-700">
          {item.name}
          <span className="block text-xs text-gray-500">
            {item.status}
            {reason && ` ・ ${reason}`}
          </span>
          {item.details && item.details.length > 0 && (
            <span className="mt-0.5 flex flex-wrap gap-x-3 gap-y-0.5 text-xs text-gray-500">
              {item.details.map(({ label, value }) => (
                <span key={label} className="line-clamp-2 max-w-full">
                  {label}: <span>{value}</span>
                </span>
              ))}
            </span>
          )}
        </span>
        {state === 'done' ? (
          <span role="status" className="shrink-0 py-0.5 text-xs font-medium text-emerald-700">復元済み</span>
        ) : canEdit && (
          <button
            type="button"
            onClick={() => void restore()}
            disabled={state === 'busy'}
            aria-label={`「${item.name}」を復元`}
            className="inline-flex shrink-0 items-center gap-1 rounded border border-gray-300 bg-white px-2 py-0.5 text-xs font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-50"
          >
            {state === 'busy' ? <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" /> : <ArchiveRestore className="h-3 w-3" aria-hidden="true" />}
            復元
          </button>
        )}
      </div>
      {error && <p role="alert" className="mt-1 text-xs text-red-700">{error}</p>}
    </>
  );
}
