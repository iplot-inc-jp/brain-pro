import { pickScore, riskScore, scoreBand, scoreBandBadgeClasses } from '@/lib/risks';
import { SIZE_LABELS } from '@/lib/risk-view';

/** リスクの大きさ（起きやすさ × 影響の大きさ）。 */
export function RiskSize({
  probability,
  impact,
}: {
  probability: number | null | undefined;
  impact: number | null | undefined;
}) {
  const score = riskScore(probability, impact);
  if (score === null) {
    return <span className="shrink-0 whitespace-nowrap text-xs text-gray-400">未評価</span>;
  }
  const band = scoreBand(score);
  return (
    <span
      title={`発生確率 ${pickScore(probability)} × 影響 ${pickScore(impact)} = ${score}`}
      className={`inline-flex shrink-0 items-baseline gap-1 whitespace-nowrap rounded-full border px-2 py-0.5 text-xs font-bold tabular-nums ${scoreBandBadgeClasses[band]}`}
    >
      {SIZE_LABELS[band]}
      <span className="font-medium">{score}</span>
    </span>
  );
}
