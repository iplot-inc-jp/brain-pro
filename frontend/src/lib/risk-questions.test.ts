import { describe, expect, it } from 'vitest';
import { RISK_QUESTIONS, answersToCandidates } from './risk-questions';

const categories = [{ id: 'c1', name: 'スコープ' }];

describe('質問に答えてリスクを見つける', () => {
  it('はいは候補にせず、いいえは起きやすい、わからないは「まず確かめる」にする', () => {
    const [a, b, c] = RISK_QUESTIONS;
    const found = answersToCandidates({ [a.key]: 'yes', [b.key]: 'no', [c.key]: 'unknown' }, categories, []);
    expect(found.map((x) => [x.key, x.input.probabilityScore])).toEqual([[b.key, 4], [c.key, 3]]);
    expect(found[1].input.responsePlan).toMatch(/^まず、.*確認する。/);
    expect(found[0].input.responsePlan).not.toMatch(/^まず、/);
    expect(found[0].input.note).toBe(`質問「${b.question}」に「いいえ」と回答したため。`);
  });

  it('登録済みと同じものは出さず、種別は名前で合わせる', () => {
    const all = Object.fromEntries(RISK_QUESTIONS.map((q) => [q.key, 'no' as const]));
    const found = answersToCandidates(all, categories, [` ${RISK_QUESTIONS[0].risk.event} `]);
    expect(found).toHaveLength(RISK_QUESTIONS.length - 1);
    expect(found.some((x) => x.input.categoryId === 'c1')).toBe(true);
    for (const { input } of found) {
      expect(input.event).toMatch(/おそれがある$/);
      expect(input.responsePlan && input.trigger && input.contingencyPlan && input.strategy).toBeTruthy();
    }
  });

  it('質問は10問ほどで、どれも「はい」が良い状態の聞き方', () => {
    expect(RISK_QUESTIONS.length).toBeLessThanOrEqual(12);
    for (const q of RISK_QUESTIONS) expect(q.question).toMatch(/か？$/);
    expect(new Set(RISK_QUESTIONS.map((q) => q.key)).size).toBe(RISK_QUESTIONS.length);
  });
});
