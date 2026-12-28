'use client';

// 一覧の絞込「削除済みを除く」。はじめは除いていて、外すと、削除した行が同じ表の下にグレーで並び、その行から復元できる。

import { useCallback, useEffect, useState } from 'react';
import { useKeptState, useReloadPage, useRestored } from '@/components/history/page-history';
import { DeletedRow } from '@/components/known/known-items';
import { BAR_FIELD, BarTools } from '@/components/ui/page-bar-tools';
import { deletedItemsApi, type DeletedItem } from '@/lib/known-items';
import { onDeleted } from '@/lib/operation-history';
import { cn } from '@/lib/utils';

export interface DeletedItems {
  projectId: string;
  /** 削除済みも出しているか */
  shown: boolean;
  setShown: (shown: boolean) => void;
  /** 読込中は null */
  items: DeletedItem[] | null;
  error: string | null;
  onRestored: () => void;
  /** 専用の戻し方があるとき（背景・目的の表など） */
  restore?: (item: DeletedItem) => Promise<unknown>;
}

interface Options {
  /** 同じ種類が別の一覧にも分かれているとき、この一覧の分（例: 'BUSINESS'） */
  group?: string;
  /** 復元したあとの読み直し。渡さなければ、ページの読み直し方に任せる */
  reload?: () => unknown;
}

/** models は、その一覧に並ぶ種類（例: ['risk']） */
export function useDeletedItems(projectId: string, models: readonly string[], { group, reload }: Options = {}): DeletedItems {
  const kinds = models.join(',');
  const [shown, setShown] = useKeptState(`deleted:${kinds}`, false);
  const [items, setItems] = useState<DeletedItem[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const reloadPage = useReloadPage();

  const load = useCallback(async () => {
    setError(null);
    try {
      const found = await deletedItemsApi.list(projectId, kinds.split(','));
      setItems(group ? found.filter((item) => !item.group || item.group === group) : found);
    } catch (e) {
      setError(e instanceof Error ? e.message : '削除済みの項目を取得できませんでした。');
    }
  }, [projectId, kinds, group]);
  // ⌘Z で戻したとき・このページで削除したときも、読み直す
  const undone = useRestored();
  useEffect(() => {
    if (!shown) return setItems(null);
    void load();
    return onDeleted(() => void load());
  }, [shown, load, undone]);

  const onRestored = () => {
    void load();
    void (reload ?? reloadPage)();
  };
  return { projectId, shown, setShown, items, error, onRestored };
}

/** ページの上の帯に出る絞込。印を外すと、削除済みも出る */
export function DeletedToggle({ deleted: { shown, setShown } }: { deleted: Pick<DeletedItems, 'shown' | 'setShown'> }) {
  return (
    <BarTools>
      <label className={cn(BAR_FIELD, 'inline-flex cursor-pointer items-center gap-1.5 whitespace-nowrap hover:bg-gray-50', shown && 'border-blue-400 bg-blue-50 text-blue-800')}>
        <input type="checkbox" checked={!shown} onChange={(e) => setShown(!e.target.checked)} className="h-3.5 w-3.5 accent-blue-600" />
        削除済みを除く
      </label>
    </BarTools>
  );
}

const matches = (item: DeletedItem, query: string) =>
  [item.name, ...(item.details ?? []).map(({ value }) => value)].join('\n').toLowerCase().includes(query.trim().toLowerCase());

/** 出す行。1件も無いときの文と、読めなかった理由も */
function contentOf({ projectId, items, error, onRestored, restore }: DeletedItems, query: string): { key: string; node: React.ReactNode }[] {
  if (error) return [{ key: 'error', node: <p role="alert" className="text-sm text-red-700">{error}</p> }];
  if (!items) return [{ key: 'loading', node: <p role="status" className="text-sm text-gray-500">削除済みの項目を読込中…</p> }];
  const found = items.filter((item) => matches(item, query));
  if (found.length === 0) {
    return [{ key: 'none', node: <p className="text-sm text-gray-500">{items.length > 0 ? '条件に合う削除済みの項目はありません。' : '削除済みの項目はありません。'}</p> }];
  }
  return found.map((item) => ({ key: `${item.model}:${item.id}`, node: <DeletedRow projectId={projectId} item={item} onRestored={onRestored} restoreItem={restore} /> }));
}

/** 表の本体（tbody）の最後に置く。stacked は、狭い画面で行を縦に積む表のとき */
export function DeletedRows({ deleted, colSpan, query = '', stacked }: { deleted: DeletedItems; colSpan: number; query?: string; stacked?: boolean }) {
  if (!deleted.shown) return null;
  return (
    <>
      {contentOf(deleted, query).map(({ key, node }) => (
        <tr key={key} className={cn('border-t border-gray-200 bg-gray-100', stacked && 'block md:table-row')}>
          <td colSpan={colSpan} className={cn('px-3 py-2', stacked && 'block md:table-cell')}>{node}</td>
        </tr>
      ))}
    </>
  );
}

/** 表に行が1つも無くて表を出さないときや、カードの一覧の下に置く */
export function DeletedList({ deleted, query = '' }: { deleted: DeletedItems; query?: string }) {
  if (!deleted.shown) return null;
  return (
    <section aria-label="削除済み" className="overflow-hidden rounded-lg border border-gray-200 bg-gray-100">
      <h2 className="border-b border-gray-200 px-3 py-1.5 text-xs font-semibold text-gray-600">削除済み{deleted.items && ` ${deleted.items.length}件`}</h2>
      <ul className="divide-y divide-gray-200">
        {contentOf(deleted, query).map(({ key, node }) => <li key={key} className="px-3 py-2">{node}</li>)}
      </ul>
    </section>
  );
}

/** 帯の絞込と、一覧の下の削除済みを、まとめて置く */
export function DeletedSection({ projectId, models, query, ...options }: Options & { projectId: string; models: readonly string[]; query?: string }) {
  const deleted = useDeletedItems(projectId, models, options);
  return (
    <>
      <DeletedToggle deleted={deleted} />
      <DeletedList deleted={deleted} query={query} />
    </>
  );
}
