'use client';

import { useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { riskCategoryApi, type RiskCategory } from '@/lib/risks';

/** リスクの種別（PMBOK の RBS カテゴリ）の追加・改名・削除。ふだんは閉じておく。 */
export function RiskCategoryManager({
  projectId,
  categories,
  onChange,
  onDeleted,
}: {
  projectId: string;
  categories: RiskCategory[];
  onChange: (categories: RiskCategory[]) => void;
  onDeleted: (id: string) => void;
}) {
  const [name, setName] = useState('');
  const [error, setError] = useState<string | null>(null);

  const run = async (action: () => Promise<void>, fallback: string) => {
    setError(null);
    try {
      await action();
    } catch (e) {
      setError(e instanceof Error ? e.message : fallback);
    }
  };
  const add = () =>
    run(async () => {
      const order = Math.max(-1, ...categories.map((c) => c.order)) + 1;
      onChange([...categories, await riskCategoryApi.create(projectId, { name: name.trim(), order })]);
      setName('');
    }, '種別の追加に失敗しました');
  const rename = (category: RiskCategory, next: string) => {
    if (!next.trim() || next.trim() === category.name) return;
    void run(async () => {
      const saved = await riskCategoryApi.update(category.id, { name: next.trim() });
      onChange(categories.map((c) => (c.id === saved.id ? saved : c)));
    }, '種別の名前を変更できませんでした');
  };
  const remove = (category: RiskCategory) => {
    if (!confirm(`種別「${category.name}」を削除しますか？\nこの種別が付いたリスクは未分類に戻ります。`)) return;
    void run(async () => {
      await riskCategoryApi.delete(category.id);
      onChange(categories.filter((c) => c.id !== category.id));
      onDeleted(category.id);
    }, '種別の削除に失敗しました');
  };

  return (
    <details className="rounded-lg border border-gray-200 bg-white p-4">
      <summary className="cursor-pointer text-sm font-medium text-gray-700">種別を編集（{categories.length}件）</summary>
      <p className="mt-2 text-xs text-gray-500">名前を変更すると、その種別を付けたリスクの表示も変わります。</p>
      {error && <p role="alert" className="mt-2 text-xs text-red-600">{error}</p>}
      <div className="mt-2 grid gap-1.5 sm:grid-cols-2 lg:grid-cols-3">
        {categories.map((c) => (
          <div key={c.id} className="flex items-center gap-1">
            <input
              aria-label={`${c.name}の名前`}
              defaultValue={c.name}
              onBlur={(e) => rename(c, e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && !e.nativeEvent.isComposing && e.currentTarget.blur()}
              className="w-full rounded-md border border-gray-200 px-2.5 py-1.5 text-sm focus:border-primary focus:outline-none"
            />
            <button
              type="button"
              onClick={() => remove(c)}
              aria-label={`${c.name}を削除`}
              className="rounded-md p-1.5 text-gray-400 hover:bg-red-50 hover:text-red-600"
            >
              <Trash2 className="h-4 w-4" />
            </button>
          </div>
        ))}
      </div>
      <form
        className="mt-3 flex max-w-sm gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (name.trim()) void add();
        }}
      >
        <input
          aria-label="新しい種別の名前"
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="新しい種別の名前"
          className="w-full rounded-md border border-gray-300 px-2.5 py-1.5 text-sm focus:border-primary focus:outline-none"
        />
        <button
          type="submit"
          disabled={!name.trim()}
          className="inline-flex shrink-0 items-center gap-1 rounded-md border border-gray-300 bg-white px-3 py-1.5 text-sm text-gray-700 hover:bg-gray-50 disabled:opacity-50"
        >
          <Plus className="h-4 w-4" />
          追加
        </button>
      </form>
    </details>
  );
}
