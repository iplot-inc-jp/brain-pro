import { describe, expect, it } from 'vitest';
import type { Risk } from './risks';
import { deadlineSortValue, deadlineUrgency, hasBlank, needsReview, riskAttention, signToInput, suggestionToInput } from './risk-view';

const NOW = new Date(2026, 11, 26, 10, 0);
const risk = (id: string, patch: Partial<Risk> = {}) =>
  ({
    id, event: id, deadline: null, owner: '田中', countermeasure: null, status: null, responsePlan: '手を打つ',
    probabilityScore: 2, impactScore: 2, lifecycle: 'RESPONDING', ...patch,
  }) as Risk;

describe('期限', () => {
  it('過ぎた・近い・まだ先・日付でないものを分ける', () => {
    expect(deadlineUrgency('2026/12/25', NOW)).toBe('overdue');
    expect(deadlineUrgency('2026年12月26日', NOW)).toBe('soon');
    expect(deadlineUrgency('2027-01-15', NOW)).toBe('normal');
    expect(deadlineUrgency('年明け', NOW)).toBeNull();
  });
  it('並べ替えは日付順にそろえる', () => {
    expect(deadlineSortValue('2027年1月5日')).toBe('2027-01-05');
    expect(deadlineSortValue('年明け')).toBe('年明け');
  });
});

describe('riskAttention', () => {
  const pick = (risks: Risk[]) =>
    Object.fromEntries(riskAttention(risks, NOW).map((a) => [a.key, a.ids]));

  it('手を打つ必要があるものを、理由ごとに集める', () => {
    expect(
      pick([
        risk('発生済み', { lifecycle: 'OCCURRED' }),
        risk('遅れ', { deadline: '2026/12/1' }),
        risk('策なし', { probabilityScore: 4, impactScore: 5, responsePlan: ' ' }),
        risk('小さく策なし', { responsePlan: null }),
        risk('担当なし', { owner: ' ', ownerStakeholderId: null }),
        risk('未評価', { impactScore: null }),
        risk('問題なし'),
      ]),
    ).toEqual({ occurred: ['発生済み'], overdue: ['遅れ'], noPlan: ['策なし'], noOwner: ['担当なし'], unscored: ['未評価'] });
  });

  it('前からある対応策・担当の欄も数え、終わったものは出さない', () => {
    expect(
      pick([
        risk('旧', { probabilityScore: 5, impactScore: 5, responsePlan: null, countermeasure: '前からの策' }),
        risk('終', { lifecycle: 'CLOSED', deadline: '2020/1/1', owner: null, impactScore: null }),
      ]),
    ).toEqual({});
  });
});

describe('suggestionToInput', () => {
  it('選んだ候補を登録の内容にし、根拠を備考に残す', () => {
    const input = suggestionToInput(
      {
        event: '遅れるおそれがある', reason: '回答待ちのまま期限が近い',
        evidence: [{ source: 'INQUIRY', label: '確認事項', text: '桁数は？' }, { source: 'TASK', label: 'タスク', text: '移行' }],
        riskType: 'THREAT', categoryId: 'c1', probabilityScore: 4, impactScore: 5, strategy: '軽減',
        responsePlan: '催促する', contingencyPlan: null, trigger: null, ownerStakeholderId: 's1',
      },
      7,
    );
    expect(input).toEqual({
      event: '遅れるおそれがある', type: 'リスク', riskType: 'THREAT', categoryId: 'c1', probabilityScore: 4, impactScore: 5,
      strategy: '軽減', responsePlan: '催促する', contingencyPlan: null, trigger: null, ownerStakeholderId: 's1',
      lifecycle: 'IDENTIFIED', order: 7,
      note: '理由：回答待ちのまま期限が近い\n根拠：\n・確認事項「桁数は？」\n・タスク「移行」',
    });
  });

  it('会議から拾ったものは、どの会議かも残す', () => {
    const input = suggestionToInput(
      { event: '遅れる', reason: null, evidence: [{ source: 'MEETING', label: '議事録', text: '担当が足りない' }] } as never, 0, '定例（2026-12-15）',
    );
    expect(input.note).toBe('会議：定例（2026-12-15）\n根拠：\n・議事録「担当が足りない」');
  });
});

describe('週1回の見直し', () => {
  const days = (n: number) => new Date(NOW.getTime() - n * 86_400_000).toISOString();
  it('最後に見直してから（まだなら登録してから）7日たった、終わっていないものを選ぶ', () => {
    expect(needsReview(risk('a', { createdAt: days(30), reviewedAt: days(7) }), NOW)).toBe(true);
    expect(needsReview(risk('b', { createdAt: days(30), reviewedAt: days(6) }), NOW)).toBe(false);
    expect(needsReview(risk('c', { createdAt: days(8) }), NOW)).toBe(true);
    expect(needsReview(risk('d', { createdAt: days(2) }), NOW)).toBe(false);
    expect(needsReview(risk('e', { createdAt: days(30), lifecycle: 'CLOSED' }), NOW)).toBe(false);
  });
});

describe('空欄', () => {
  it('大きさ・対応のしかた・対応策のどれかがないものを選ぶ', () => {
    const full = { strategy: '軽減' };
    expect(hasBlank(risk('a', full))).toBe(false);
    expect(hasBlank(risk('b'))).toBe(true);
    expect(hasBlank(risk('c', { ...full, impactScore: null }))).toBe(true);
    expect(hasBlank(risk('d', { ...full, responsePlan: null, countermeasure: '前からの策' }))).toBe(false);
    expect(hasBlank(risk('e', { lifecycle: 'CLOSED' }))).toBe(false);
    expect(hasBlank(risk('f', { event: ' ' }))).toBe(false);
  });
});

describe('signToInput', () => {
  it('点検の結果を登録の内容にし、見つけたものを備考に残す', () => {
    const draft = { event: '遅れるおそれがある', probabilityScore: 4, impactScore: 3, strategy: '軽減', responsePlan: '聞く', contingencyPlan: 'ずらす', trigger: '減らない', categoryId: null };
    expect(
      signToInput({ key: 'k', title: '期限切れのタスクがある', count: 6, items: [{ text: '設計', path: 'tasks/t1' }], firstStep: '', risk: draft, registeredRiskId: null, deletedRisk: null }, 3),
    ).toEqual({
      ...draft, type: 'リスク', riskType: 'THREAT', lifecycle: 'IDENTIFIED', order: 3, signKey: 'k',
      note: '自動点検：期限切れのタスクがある（6件）\n・設計\nほか5件',
    });
  });
});
