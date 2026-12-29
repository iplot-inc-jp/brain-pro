'use client';

import { useEffect, useRef, useState } from 'react';
import { Sparkles } from 'lucide-react';
import { KnownItems } from '@/components/known/known-items';
import { ActionButton, DialogActions, DialogError, DialogWaiting } from '@/components/risks/risk-dialog-parts';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import type { SheetChange } from '@/components/ui/sheet-table';
import { judgeText, type CharterDetails, type CharterTable } from '@/lib/charter-details';
import {
  CHARTER_EXAMPLES, rowsOfTable, SUGGEST_TARGETS, suggestCharterRows,
  type CharterCandidate, type CharterSuggestResult, type CharterSuggestTarget,
} from '@/lib/charter-suggest';

const plain = (value: unknown) => (typeof value === 'string' ? value.replace(/\s/g, '') : '');

/** 実現すること・数値目標・成功基準・人もの金の候補。AI の提案と記入例から選んだものだけを、表に入れる。 */
export function CharterSuggestDialog({
  projectId,
  target,
  details,
  people,
  onAdd,
  onRestore,
  onClose,
}: {
  projectId: string;
  target: CharterSuggestTarget;
  details: CharterDetails;
  people: readonly { id: string; name: string }[];
  /** 表ごとに、入れる行を渡す。登録済みの行なら、空欄だった列だけ */
  onAdd: (table: CharterTable, changes: SheetChange[]) => void;
  /** 前に削除した行を元に戻す */
  onRestore: (table: CharterTable, id: string) => void;
  onClose: () => void;
}) {
  const { label, columns, groups } = SUGGEST_TARGETS[target];
  const name = columns[0].key;
  // 開いている間に表へ入れるまで、同じ並びを保つ
  const [examples] = useState<(CharterCandidate & { theme: string })[]>(() => {
    const written = new Set(rowsOfTable(details, groups[0].table).map((row) => plain(row[name])));
    return (CHARTER_EXAMPLES[target] ?? [])
      .filter(({ values }) => !written.has(plain(values[name])))
      .map(({ theme, values }) => ({ table: groups[0].table, rowId: null, values, theme }));
  });
  const [focus, setFocus] = useState('');
  const [result, setResult] = useState<CharterSuggestResult | null>(null);
  const [chosen, setChosen] = useState<ReadonlySet<CharterCandidate>>(new Set());
  const [reading, setReading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), []);

  const run = async () => {
    const controller = new AbortController();
    request.current = controller;
    setReading(true);
    setError(null);
    try {
      const next = await suggestCharterRows(projectId, target, focus, controller.signal);
      setResult(next);
      setChosen((now) => new Set([...examples.filter((example) => now.has(example)), ...next.suggestions]));
    } catch (e) {
      if (controller.signal.aborted) return;
      setError(e instanceof Error && e.message ? e.message : '候補を作成できませんでした。再度お試しください。');
    }
    setReading(false);
  };
  const toggle = (item: CharterCandidate) =>
    setChosen((now) => {
      const next = new Set(now);
      if (!next.delete(item)) next.add(item);
      return next;
    });
  const suggestions = result?.suggestions ?? [];
  const picked = [...suggestions, ...examples].filter((item) => chosen.has(item));
  const add = () => {
    for (const { table } of groups) {
      const changes = picked.filter((item) => item.table === table).map(({ rowId, values }) => ({ id: rowId ?? crypto.randomUUID(), ...values }));
      if (changes.length > 0) onAdd(table, changes);
    }
    onClose();
  };

  const candidate = (item: CharterCandidate, key: number, theme?: string) => {
    const row = item.rowId ? rowsOfTable(details, item.table).find(({ id }) => id === item.rowId) : undefined;
    const cell = ({ key: column }: { key: string }) =>
      column === 'judge' && Array.isArray(item.values.judgeIds)
        ? judgeText({ judgeIds: item.values.judgeIds, judge: '' }, people)
        : String(item.values[column] ?? '');
    // 名前の無い行（項目を書いていない人・もの・金など）は、書いてある最初の列で示す
    const title = columns.map(({ key: column }) => String(row?.[column] ?? '') || cell({ key: column })).find(Boolean) ?? '';
    const cells = columns.map((column) => ({ ...column, text: cell(column) })).filter(({ text }) => text && text !== title);
    return (
      <li key={key} className="rounded-md border border-gray-200 has-[:checked]:border-primary has-[:checked]:bg-blue-50/40">
        <label className="flex cursor-pointer items-start gap-2.5 px-3 py-2">
          <input type="checkbox" checked={chosen.has(item)} onChange={() => toggle(item)} aria-label={title} className="mt-0.5 h-4 w-4 shrink-0" />
          <span className="min-w-0 flex-1 space-y-1">
            <span className="flex flex-wrap items-baseline gap-x-2 text-sm font-medium text-gray-900">
              {title}
              {row && <span className="rounded bg-amber-100 px-1.5 text-xs font-normal text-amber-900">空欄の補完</span>}
              {theme && <span className="rounded bg-gray-100 px-1.5 text-xs font-normal text-gray-600">{theme}</span>}
            </span>
            {cells.length > 0 && (
              <span className="flex flex-wrap gap-x-4 gap-y-0.5 text-sm text-gray-800">
                {cells.map((column) => (
                  <span key={column.key} className="min-w-0 break-words">
                    <span className="mr-1.5 text-xs text-gray-500">{column.label}</span>
                    {column.text}
                  </span>
                ))}
              </span>
            )}
            {item.reason && <span className="block text-xs text-gray-700">{item.reason}</span>}
            {item.evidence?.map((e, i) => (
              <span key={i} className="block text-xs leading-5 text-gray-600">
                <span className="mr-1.5 rounded bg-gray-100 px-1.5 py-0.5 text-gray-700">{e.label}</span>
                {e.text}
              </span>
            ))}
          </span>
        </label>
      </li>
    );
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent size="lg">
        <DialogHeader>
          <DialogTitle className="text-base">{label}の候補</DialogTitle>
          <DialogDescription>
            {examples.length > 0 ? 'AIの提案と記入例から選択し、表に追加します。追加後に編集できます。' : '背景・目的の内容と登録済みの記録から、不足している点をAIが提案します。選択したものだけを表に追加します。'}
          </DialogDescription>
        </DialogHeader>

        <label className="block text-xs font-medium text-gray-600">
          重視すること（任意）
          <textarea
            value={focus}
            onChange={(e) => setFocus(e.target.value)}
            rows={2}
            maxLength={1000}
            disabled={reading}
            placeholder="例：事務の負担を減らすことを中心に"
            className="mt-1 w-full resize-y rounded-md border border-gray-300 bg-white px-2.5 py-1.5 text-sm font-normal text-gray-800 focus:border-primary focus:outline-none focus:ring-1 focus:ring-primary"
          />
        </label>
        <div>
          <ActionButton onClick={() => void run()} disabled={reading} primary={!result}>
            <Sparkles className="h-4 w-4" />
            {result ? '再提案' : 'AIで提案'}
          </ActionButton>
        </div>
        <DialogError>{error}</DialogError>

        {reading ? (
          <DialogWaiting>記録を読み込んでいます。1〜2分かかることがあります。この画面を開いたままお待ちください。</DialogWaiting>
        ) : (
          result && (
            <div className="space-y-2">
              {result.sources.length > 0 && (
                <p className="text-xs text-gray-500">読み込んだ記録: {result.sources.map((s) => `${s.label} ${s.count}件`).join('・')}</p>
              )}
              {suggestions.length === 0 && <p className="rounded-md bg-gray-50 p-4 text-sm text-gray-600">現在の記録から、新しい候補は見つかりませんでした。</p>}
              {JSON.stringify(suggestions.map(({ values }) => values)).includes('（案）') && (
                <p className="rounded-md bg-amber-50 px-3 py-2 text-xs text-amber-900">「（案）」は、記録に無くAIが仮に置いた値です。確認してから修正してください。</p>
              )}
              {groups.map(({ table, label: group }) => {
                const items = suggestions.filter((item) => item.table === table);
                if (items.length === 0) return null;
                const list = <ul className="space-y-2">{items.map((item, i) => candidate(item, i))}</ul>;
                return group ? (
                  <section key={table} aria-label={group} className="space-y-1.5">
                    <h3 className="text-sm font-semibold text-[#050f3e]">{group}</h3>
                    {list}
                  </section>
                ) : (
                  <div key={table}>{list}</div>
                );
              })}
              <KnownItems projectId={projectId} items={result.known} restoreItem={async ({ model, id }) => onRestore(model as CharterTable, id)} />
            </div>
          )
        )}

        {examples.length > 0 && (
          <section aria-label="記入例" className="space-y-1.5">
            <h3 className="text-sm font-semibold text-[#050f3e]">記入例</h3>
            <ul className="space-y-2">{examples.map((item, i) => candidate(item, i, item.theme))}</ul>
          </section>
        )}

        <DialogActions>
          <ActionButton onClick={onClose}>キャンセル</ActionButton>
          <ActionButton onClick={add} disabled={reading || picked.length === 0} primary={!!result || picked.length > 0}>
            {picked.length > 0 ? `${picked.length}件を追加` : '追加'}
          </ActionButton>
        </DialogActions>
      </DialogContent>
    </Dialog>
  );
}
