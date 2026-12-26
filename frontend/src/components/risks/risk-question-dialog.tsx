'use client';

import { useState } from 'react';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import {
  RISK_ANSWERS,
  RISK_QUESTIONS,
  answersToCandidates,
  type RiskAnswer,
  type RiskAnswerCandidate,
} from '@/lib/risk-questions';
import { createRisk, type Risk, type RiskCategory } from '@/lib/risks';
import { RiskCandidate, planText } from './risk-candidate';
import { ActionButton, DialogActions, DialogError } from './risk-dialog-parts';
import { useChosen } from './use-chosen';

/** 質問に「はい・いいえ・わからない」で答えるだけで、リスクの候補を出す。AI は使わない。 */
export function RiskQuestionDialog({
  projectId,
  risks,
  categories,
  onRegistered,
  onClose,
}: {
  projectId: string;
  risks: readonly Risk[];
  categories: readonly RiskCategory[];
  onRegistered: (count: number) => void;
  onClose: () => void;
}) {
  const [answers, setAnswers] = useState<Partial<Record<string, RiskAnswer>>>({});
  const [step, setStep] = useState<'ask' | 'choose'>('ask');
  const { items, chosen, saving, show, toggle, save } = useChosen<RiskAnswerCandidate>();
  const [error, setError] = useState<string | null>(null);
  const left = RISK_QUESTIONS.filter((q) => !answers[q.key]).length;

  const register = async () => {
    setError(null);
    const { done, failed } = await save(({ input }, n) => createRisk(projectId, { ...input, order: risks.length + n }));
    if (done > 0) onRegistered(done);
    if (failed === 0) return onClose();
    setError(`${failed}件を登録できませんでした。もう一度お試しください。`);
  };

  return (
    <Dialog open onOpenChange={(open) => !open && !saving && onClose()}>
      <DialogContent size="lg">
        <DialogHeader>
          <DialogTitle className="text-base">質問に答えてリスクを見つける</DialogTitle>
          <DialogDescription>
            {step === 'ask'
              ? `${RISK_QUESTIONS.length}個の質問に答えると、気をつけることが候補として出ます。迷ったら「わからない」を選んでください。`
              : '「いいえ」「わからない」と答えたものから、候補を出しました。選んだものだけを登録します。'}
          </DialogDescription>
        </DialogHeader>

        {step === 'ask' ? (
          <ol className="divide-y divide-gray-100 rounded-lg border border-gray-200">
            {RISK_QUESTIONS.map(({ key, question, hint }, i) => (
              <li key={key} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3">
                <div className="min-w-0 flex-1 basis-72">
                  <p id={`risk-question-${key}`} className="text-sm font-medium text-gray-900">
                    {i + 1}. {question}
                  </p>
                  <p className="text-xs leading-5 text-gray-500">{hint}</p>
                </div>
                <div role="radiogroup" aria-labelledby={`risk-question-${key}`} className="flex gap-1">
                  {RISK_ANSWERS.map(({ value, label }) => (
                    <label
                      key={value}
                      className={`cursor-pointer whitespace-nowrap rounded-md border px-2.5 py-1.5 text-sm focus-within:ring-2 focus-within:ring-blue-300 ${
                        answers[key] === value
                          ? 'border-blue-500 bg-blue-50 font-semibold text-blue-800'
                          : 'border-gray-300 text-gray-700 hover:bg-gray-50'
                      }`}
                    >
                      <input
                        type="radio"
                        name={`risk-question-${key}`}
                        checked={answers[key] === value}
                        onChange={() => setAnswers({ ...answers, [key]: value })}
                        className="sr-only"
                      />
                      {label}
                    </label>
                  ))}
                </div>
              </li>
            ))}
          </ol>
        ) : items.length === 0 ? (
          <p className="rounded-md bg-emerald-50 p-4 text-sm text-emerald-800">
            新しく登録する候補はありません。準備ができているか、すでに登録してあります。
          </p>
        ) : (
          <ul className="space-y-2">
            {items.map((item) => (
              <RiskCandidate
                key={item.key}
                title={item.input.event ?? ''}
                probability={item.input.probabilityScore}
                impact={item.input.impactScore}
                checked={chosen.has(item)}
                disabled={saving}
                onToggle={(on) => toggle(item, on)}
                rows={[
                  ['対応策', planText(item.input.strategy, item.input.responsePlan)],
                  ['気づくサイン', item.input.trigger],
                  ['起きたときの動き', item.input.contingencyPlan],
                ]}
              />
            ))}
          </ul>
        )}

        <DialogError>{error}</DialogError>
        <DialogActions>
          {step === 'ask' ? (
            <>
              {left > 0 && <p className="mr-auto self-center text-xs text-gray-500">あと{left}問です</p>}
              <ActionButton onClick={onClose}>やめる</ActionButton>
              <ActionButton
                primary
                disabled={left > 0}
                onClick={() => {
                  show(answersToCandidates(answers, categories, risks.map((r) => r.event ?? '')));
                  setStep('choose');
                }}
              >
                候補を見る
              </ActionButton>
            </>
          ) : (
            <>
              <ActionButton onClick={() => setStep('ask')} disabled={saving}>
                答えを直す
              </ActionButton>
              {items.length === 0 ? (
                <ActionButton primary onClick={onClose}>
                  閉じる
                </ActionButton>
              ) : (
                <ActionButton onClick={register} disabled={saving || chosen.size === 0} busy={saving} primary>
                  選んだ{chosen.size}件を登録
                </ActionButton>
              )}
            </>
          )}
        </DialogActions>
      </DialogContent>
    </Dialog>
  );
}
