'use client';

import { useState } from 'react';
import { ArrowUp, CheckCircle2, Equal, Undo2 } from 'lucide-react';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { reviewRisk, riskScore, updateRisk, type Risk, type RiskReviewResult } from '@/lib/risks';
import { riskPlan } from '@/lib/risk-view';
import { ActionButton, DialogActions, DialogError } from './risk-dialog-parts';
import { RiskSize } from './risk-size';

const CHOICES: { result: RiskReviewResult; label: string; hint: string; Icon: typeof Equal }[] = [
  { result: 'SAME', label: '変わらない', hint: 'このまま見守る', Icon: Equal },
  { result: 'GREW', label: '大きくなった', hint: '大きさを1つ上げる', Icon: ArrowUp },
  { result: 'CLOSED', label: '終わった', hint: 'もう起きない・片づいた', Icon: CheckCircle2 },
];

/** 週1回の見直し。大きいものから1件ずつ、押すだけで進む。 */
export function RiskReviewDialog({
  risks,
  ownerName,
  onReviewed,
  onClose,
}: {
  /** 見直すもの。開いたときの並びのまま進む */
  risks: readonly Risk[];
  ownerName: (risk: Risk) => string | undefined;
  onReviewed: () => void;
  onClose: () => void;
}) {
  const [queue] = useState(() =>
    [...risks].sort(
      (a, b) =>
        (riskScore(b.probabilityScore, b.impactScore) ?? 0) - (riskScore(a.probabilityScore, a.impactScore) ?? 0),
    ),
  );
  const [index, setIndex] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const risk = queue[index];
  const before = queue[index - 1];

  const act = async (run: () => Promise<unknown>, next: number) => {
    setBusy(true);
    setError(null);
    try {
      await run();
      setIndex(next);
      onReviewed();
    } catch (e) {
      setError(e instanceof Error ? e.message : '残せませんでした。もう一度お試しください。');
    }
    setBusy(false);
  };

  return (
    <Dialog open onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent className="max-w-xl">
        <DialogHeader>
          <DialogTitle className="text-base">週1回の見直し</DialogTitle>
          <DialogDescription>
            先週から変わったかを、1件ずつ選びます。押すとすぐに残り、次へ進みます。
          </DialogDescription>
        </DialogHeader>

        {risk ? (
          <>
            <p className="text-xs tabular-nums text-gray-500">
              {index + 1} / {queue.length}件
            </p>
            <div className="rounded-lg border border-gray-200 p-4">
              <div className="flex items-start gap-3">
                <p className="min-w-0 flex-1 text-base font-semibold leading-7 text-gray-900">
                  {risk.event?.trim() || '（内容がまだありません）'}
                </p>
                <RiskSize probability={risk.probabilityScore} impact={risk.impactScore} />
              </div>
              <dl className="mt-3 grid gap-x-3 gap-y-1 text-sm leading-6 text-gray-700 sm:grid-cols-[7rem_1fr]">
                {(
                  [
                    ['対応策', riskPlan(risk) || 'まだありません'],
                    ['気づくサイン', risk.trigger],
                    ['担当', ownerName(risk) || '未定'],
                    ['期限', risk.deadline],
                  ] as const
                ).map(
                  ([label, text]) =>
                    text && (
                      <div key={label} className="contents">
                        <dt className="text-xs leading-6 text-gray-500">{label}</dt>
                        <dd>{text}</dd>
                      </div>
                    ),
                )}
              </dl>
            </div>
            <div className="grid gap-2 sm:grid-cols-3">
              {CHOICES.map(({ result, label, hint, Icon }) => (
                <button
                  key={result}
                  type="button"
                  disabled={busy}
                  onClick={() => act(() => reviewRisk(risk.id, result), index + 1)}
                  className="flex flex-col items-center gap-1 rounded-lg border border-gray-300 bg-white px-3 py-4 text-sm font-semibold text-gray-800 hover:border-blue-400 hover:bg-blue-50 disabled:opacity-50"
                >
                  <Icon className="h-5 w-5 text-blue-700" />
                  {label}
                  <span className="text-xs font-normal text-gray-500">{hint}</span>
                </button>
              ))}
            </div>
          </>
        ) : (
          <p className="flex items-center gap-2 rounded-md bg-emerald-50 p-4 text-sm text-emerald-800">
            <CheckCircle2 className="h-4 w-4 shrink-0" />
            今週の見直しが終わりました。次は1週間後に、ここに出ます。
          </p>
        )}

        <DialogError>{error}</DialogError>
        <DialogActions>
          {before && (
            <ActionButton
              disabled={busy}
              onClick={() =>
                act(
                  () =>
                    updateRisk(before.id, {
                      probabilityScore: before.probabilityScore ?? null,
                      impactScore: before.impactScore ?? null,
                      lifecycle: before.lifecycle ?? null,
                      reviewedAt: before.reviewedAt ?? null,
                    }),
                  index - 1,
                )
              }
            >
              <Undo2 className="h-4 w-4" />
              1つ前を取り消す
            </ActionButton>
          )}
          {risk && (
            <ActionButton disabled={busy} onClick={() => setIndex(index + 1)}>
              あとで見る
            </ActionButton>
          )}
          <ActionButton onClick={onClose} disabled={busy} primary={!risk}>
            閉じる
          </ActionButton>
        </DialogActions>
      </DialogContent>
    </Dialog>
  );
}
