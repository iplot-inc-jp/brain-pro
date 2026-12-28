'use client';

import { useCallback, useEffect, useState } from 'react';
import { ChevronDown, ChevronRight } from 'lucide-react';
import { usePageHistory } from '@/components/history/page-history';
import { periodColumn } from '@/components/ui/period-panel';
import { SheetTable, type SheetChange } from '@/components/ui/sheet-table';
import { roadmapPhaseApi, type RoadmapPhase } from '@/lib/roadmap-phases';
import { formatYen, parseYen } from '@/lib/yen';

/** ロードマップのフェーズを読む。読めるまでは null */
export function useRoadmapPhases(projectId: string) {
  const [phases, setPhases] = useState<RoadmapPhase[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(
    () => roadmapPhaseApi.list(projectId).then((list) => { setPhases(list); setError(null); }, (e) => setError(e instanceof Error ? e.message : 'ロードマップを取得できませんでした。')),
    [projectId],
  );
  useEffect(() => void load(), [load]);
  usePageHistory({ refresh: load });
  const onSaved = useCallback((phase: RoadmapPhase) => setPhases((now) => now?.map((p) => (p.id === phase.id ? phase : p)) ?? null), []);
  return { phases, error, onSaved };
}

const COLUMNS = [
  { key: 'name', label: 'フェーズ', width: '24%', readOnly: true },
  periodColumn({ key: 'period', label: '時期', width: '22%' }),
  { key: 'budget', label: '予算', width: '18%', className: 'tabular-nums' },
  { key: 'budgetNote', label: '内訳・条件', width: '36%' },
];

/** 列の見出しに出す、時期と予算 */
export const phasePlanText = ({ period, budget }: Pick<RoadmapPhase, 'period' | 'budget'>): string =>
  [period, budget === null ? null : formatYen(budget)].filter(Boolean).join('　');

/** ロードマップの上に置く、時期と予算の表。ふだんは閉じておく */
export function PhasePlan({ phases, onSaved }: { phases: RoadmapPhase[]; onSaved: (phase: RoadmapPhase) => void }) {
  const [open, setOpen] = useState(false);
  const Arrow = open ? ChevronDown : ChevronRight;
  const total = phases.reduce((sum, { budget }) => sum + (budget ?? 0), 0);
  return (
    <section className="space-y-2">
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="inline-flex items-center gap-1 rounded px-1 py-0.5 text-sm font-medium text-gray-700 hover:bg-gray-100">
        <Arrow className="h-4 w-4" aria-hidden="true" />
        時期・予算
        {total > 0 && <span className="ml-1 font-normal text-gray-500">合計{formatYen(total)}</span>}
      </button>
      {open && <PhasePlanTable title="フェーズの時期と予算" phases={phases} onSaved={onSaved} />}
    </section>
  );
}

/** フェーズごとの、時期と予算の表。フェーズの追加・改名・並べ替えは、ロードマップの画面でする。 */
export function PhasePlanTable({ title, phases, onSaved }: { title: string; phases: RoadmapPhase[]; onSaved: (phase: RoadmapPhase) => void }) {
  const [error, setError] = useState<string | null>(null);
  const rows = phases.map(({ id, name, period, budget, budgetNote }) => ({ id, name, period: period ?? '', budget: budget === null ? '' : formatYen(budget), budgetNote: budgetNote ?? '' }));
  const total = phases.reduce((sum, { budget }) => sum + (budget ?? 0), 0);

  const save = async (changes: SheetChange[]) => {
    setError(null);
    const problems: string[] = [];
    for (const { id, budget, ...cells } of changes) {
      const name = phases.find((phase) => phase.id === id)?.name ?? '';
      const yen = budget === undefined ? undefined : parseYen(String(budget));
      const unreadable = budget !== undefined && yen === undefined;
      if (unreadable) problems.push(`${name}の予算：「${budget}」は、金額として読み取れません（例：1,800万円）。補足は「内訳・条件」に入力してください。`);
      const patch = { ...cells, ...(yen !== undefined && { budget: yen }) };
      if (Object.keys(patch).length === 0) continue;
      try {
        onSaved(await roadmapPhaseApi.update(id, patch));
      } catch (e) {
        problems.push(`${name}：${e instanceof Error ? e.message : '保存できませんでした。'}`);
      }
    }
    if (problems.length > 0) setError(problems.join('\n'));
  };

  return (
    <div className="space-y-2">
      {error && <p role="alert" className="whitespace-pre-wrap rounded border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">{error}</p>}
      <SheetTable
        title={title}
        hideTitle
        hideHint
        fixedRows
        tableId="phase-plan"
        minWidth="44rem"
        columns={COLUMNS}
        rows={rows}
        onChange={(changes) => void save(changes)}
        footer={() => (
          <tr className="bg-gray-50 text-sm font-semibold text-gray-900">
            <td colSpan={3} className="border-b border-r border-gray-300 px-1.5 py-1 text-right">合計</td>
            <td className="border-b border-r border-gray-300 px-1.5 py-1 tabular-nums">{formatYen(total)}</td>
            <td className="border-b border-r border-gray-300" />
          </tr>
        )}
      />
    </div>
  );
}
