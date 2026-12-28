'use client';

import { heatmapCellKey, scoreBand, scoreBandCellClasses } from '@/lib/risks';
import { SIZE_LABELS } from '@/lib/risk-view';

const HIGH_TO_LOW = [5, 4, 3, 2, 1];
const LOW_TO_HIGH = [1, 2, 3, 4, 5];

/** 起きやすさ × 影響の大きさの表。マスを押すと、そのマスのリスクだけになる。 */
export function RiskHeatmap({
  counts,
  selected,
  onSelect,
}: {
  counts: Map<string, number>;
  selected: { p: number; i: number } | null;
  onSelect: (p: number, i: number) => void;
}) {
  return (
    <section aria-label="大きさの分布" className="rounded-lg border border-gray-200 bg-white p-4">
      <h2 className="text-sm font-semibold text-[#050f3e]">大きさの分布</h2>
      <p className="mt-0.5 text-xs text-gray-500">右上ほど大きいリスクです。数字を押すと、該当分だけ表示します。</p>
      <div className="mt-3 flex gap-2">
        <span className="flex items-center text-[11px] text-gray-500 [writing-mode:vertical-rl]">影響度 →</span>
        <div className="min-w-0 flex-1">
          <div className="grid grid-cols-5 gap-1">
            {HIGH_TO_LOW.flatMap((i) =>
              LOW_TO_HIGH.map((p) => {
                const count = counts.get(heatmapCellKey(p, i)) ?? 0;
                const band = scoreBand(p * i);
                const active = selected?.p === p && selected.i === i;
                return (
                  <button
                    key={`${p}-${i}`}
                    type="button"
                    onClick={() => onSelect(p, i)}
                    disabled={count === 0 && !active}
                    aria-pressed={active}
                    aria-label={`発生確率 ${p}、影響 ${i}（${SIZE_LABELS[band]}）: ${count}件`}
                    className={`h-8 rounded text-sm font-bold tabular-nums ${scoreBandCellClasses[band]} ${
                      active ? 'ring-2 ring-blue-500' : ''
                    }`}
                  >
                    {count || ''}
                  </button>
                );
              }),
            )}
          </div>
          <p className="mt-1 text-right text-[11px] text-gray-500">発生確率 →</p>
        </div>
      </div>
    </section>
  );
}
