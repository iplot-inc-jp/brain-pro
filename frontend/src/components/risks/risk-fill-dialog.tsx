'use client';

import { useEffect, useState } from 'react';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { fillRisks, pickScore, updateRisk, type Risk, type RiskFill } from '@/lib/risks';
import { IMPACT_OPTIONS, PROBABILITY_OPTIONS } from '@/lib/risk-view';
import { RiskCandidate } from './risk-candidate';
import { ActionButton, DialogActions, DialogError, DialogWaiting } from './risk-dialog-parts';
import { useChosen } from './use-chosen';

const scoreLabel = (options: { value: string; label: string }[], score: number | null | undefined) =>
  options.find((o) => o.value === String(score))?.label;

/** 登録済みのリスクの空欄に、AI が案を出す。人は確かめて、選んだものだけを入れる。 */
export function RiskFillDialog({
  projectId,
  risks,
  personName,
  onSaved,
  onClose,
}: {
  projectId: string;
  risks: readonly Risk[];
  personName: (id: string) => string | undefined;
  onSaved: (count: number) => void;
  onClose: () => void;
}) {
  const { items, chosen, saving, show, toggle, save } = useChosen<RiskFill>();
  const [remaining, setRemaining] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    setError(null);
    fillRisks(projectId, controller.signal)
      .then((result) => {
        show(result.fills);
        setRemaining(result.remaining);
      })
      .catch((e) => {
        if (!controller.signal.aborted) setError(e instanceof Error ? e.message : '案を出せませんでした。');
      });
    return () => controller.abort();
    // show は毎回作り直されるが、中身は状態の更新だけ
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId, attempt]);

  const apply = async () => {
    setError(null);
    const { done, failed } = await save(({ riskId, patch }) => updateRisk(riskId, patch));
    if (done > 0) onSaved(done);
    if (failed === 0) return onClose();
    setError(`${failed}件を保存できませんでした。もう一度お試しください。`);
  };

  const loading = remaining === null && !error;
  return (
    <Dialog open onOpenChange={(open) => !open && !saving && onClose()}>
      <DialogContent size="lg">
        <DialogHeader>
          <DialogTitle className="text-base">空欄を AI で埋める</DialogTitle>
          <DialogDescription>
            大きさや対応策が空いているリスクに、AI が記録を読んで案を出します。すでに書いてある項目は変えません。確かめて、選んだものだけを入れます。
          </DialogDescription>
        </DialogHeader>

        {loading && (
          <DialogWaiting>
            記録を読んで、案を考えています。1〜2分かかることがあります。この画面を開いたままお待ちください。
          </DialogWaiting>
        )}
        {remaining !== null && items.length === 0 && (
          <p className="rounded-md bg-gray-50 p-4 text-sm text-gray-600">入れられる案がありませんでした。</p>
        )}
        <ul className="space-y-2">
          {items.map((fill) => {
            const risk = risks.find((r) => r.id === fill.riskId);
            const next = { ...risk, ...fill.patch };
            const { patch } = fill;
            return (
              <RiskCandidate
                key={fill.riskId}
                title={risk?.event?.trim() || '（内容がまだありません）'}
                probability={next.probabilityScore}
                impact={next.impactScore}
                checked={chosen.has(fill)}
                disabled={saving}
                onToggle={(on) => toggle(fill, on)}
                rows={[
                  ['起きやすさ', patch.probabilityScore && scoreLabel(PROBABILITY_OPTIONS, pickScore(patch.probabilityScore))],
                  ['影響の大きさ', patch.impactScore && scoreLabel(IMPACT_OPTIONS, pickScore(patch.impactScore))],
                  ['大きさの理由', fill.reason],
                  ['対応のしかた', patch.strategy],
                  ['対応策', patch.responsePlan],
                  ['起きたときの動き', patch.contingencyPlan],
                  ['気づくサイン', patch.trigger],
                  ['担当の案', patch.ownerStakeholderId && personName(patch.ownerStakeholderId)],
                ]}
              />
            );
          })}
        </ul>
        {!!remaining && (
          <p className="text-xs text-gray-500">
            1回に出すのは20件までです。残り{remaining}件は、保存したあとにもう一度押すと出ます。
          </p>
        )}

        <DialogError>{error}</DialogError>
        <DialogActions>
          <ActionButton onClick={onClose} disabled={saving}>
            やめる
          </ActionButton>
          {error && remaining === null && (
            <ActionButton primary onClick={() => setAttempt((n) => n + 1)}>
              もう一度試す
            </ActionButton>
          )}
          {items.length > 0 && (
            <ActionButton onClick={apply} disabled={saving || chosen.size === 0} busy={saving} primary>
              選んだ{chosen.size}件に入れる
            </ActionButton>
          )}
        </DialogActions>
      </DialogContent>
    </Dialog>
  );
}
