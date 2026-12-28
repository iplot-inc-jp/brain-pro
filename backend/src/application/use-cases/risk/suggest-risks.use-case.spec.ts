import { LlmRequestError } from '../../../infrastructure/services/llm-error';
import { SuggestRisksUseCase } from './suggest-risks.use-case';

const RAW = { event: '遅れるおそれがある', reason: 'r', evidence: ['E1'], probability: 3, impact: 3 };

function setup(options: { constraints?: unknown[]; apiKey?: string | null; replies?: unknown[]; meeting?: unknown } = {}) {
  const none = { findMany: jest.fn().mockResolvedValue([]) };
  const prisma = {
    projectCharter: { findUnique: jest.fn().mockResolvedValue(null) },
    constraint: {
      findMany: jest.fn().mockResolvedValue(options.constraints ?? [{ kind: 'CONSTRAINT', title: '1月まで', description: null }]),
    },
    gapItem: none, requirement: none, inquiry: none, decision: none, task: none, screen: none, knowledgeDocument: none, taskDependency: none,
    meetingOccurrence: { findMany: jest.fn().mockResolvedValue([]), findFirst: jest.fn().mockResolvedValue(options.meeting ?? null) },
    stakeholder: { findMany: jest.fn().mockResolvedValue([{ id: 's1', name: '田中', affiliation: null, role: '部長', concern: null }]) },
    risk: {
      findMany: jest.fn(async ({ where }: { where: { isDeleted?: boolean } }) =>
        where.isDeleted
          ? [{ id: 'r2~deleted', event: '担当が辞めるおそれがある', isDeleted: true, deletedAt: new Date('2026-12-20T01:00:00Z'), deletedById: 'u9' }]
          : [{ id: 'r1', event: '登録済み', lifecycle: 'RESPONDING' }, { id: 'r0', event: null }]),
    },
  };
  const claude = { suggestRisks: jest.fn() };
  for (const reply of options.replies ?? [[RAW]]) {
    if (reply instanceof Error) claude.suggestRisks.mockRejectedValueOnce(reply);
    else claude.suggestRisks.mockResolvedValueOnce(reply);
  }
  const categories = { execute: jest.fn().mockResolvedValue([{ id: 'c1', name: '技術' }]) };
  const keys = { resolveForProject: jest.fn().mockResolvedValue(options.apiKey === undefined ? 'key' : options.apiKey) };
  const useCase = new SuggestRisksUseCase(prisma as never, categories as never, claude as never, keys as never);
  return { claude, categories, prisma, run: (input = {}) => useCase.execute({ userId: 'u1', projectId: 'p1', ...input }) };
}

describe('SuggestRisksUseCase', () => {
  it('記録・登録済みのリスク・種別・関係者を渡し、候補と読んだ件数を返す（登録はしない）', async () => {
    const { run, claude } = setup();
    const result = await run({ focus: ' 移行 ', count: 99 });
    expect(claude.suggestRisks).toHaveBeenCalledWith(
      {
        evidence: [
          { ref: 'E1', source: 'CONSTRAINT', label: '制約条件', text: '制約: 1月まで' },
          { ref: 'E2', source: 'SIGN', label: '自動の点検', text: '成功基準が未設定' },
        ],
        known: expect.arrayContaining(['K1 [対応中] 登録済み', 'K2 [2026-12-20に人が削除] 担当が辞めるおそれがある']),
        categories: ['技術'],
        people: ['P1 田中（部長）'],
        focus: '移行',
        count: 15,
      },
      'key',
      expect.objectContaining({ projectId: 'p1', userId: 'u1' }),
    );
    expect(result.suggestions).toHaveLength(1);
    expect(result.sources).toEqual([{ label: '制約条件', count: 1 }, { label: '自動の点検', count: 1 }]);
  });

  it('もう登録されて進んでいるものと、人が削除したものは、新しい候補と分けて返す', async () => {
    const { run } = setup({ replies: [[{ sameAs: 'K2', reason: '議事録で再び出ている' }, RAW, { ...RAW, event: '登録済み' }]] });
    const result = await run();
    expect(result.suggestions.map((s) => s.event)).toEqual([RAW.event]);
    expect(result.known).toEqual([
      { model: 'risk', id: 'r1', name: '登録済み', state: 'ACTIVE', status: '対応中', reason: null },
      { model: 'risk', id: 'r2', name: '担当が辞めるおそれがある', state: 'DELETED', status: '2026-12-20に人が削除', reason: '議事録で再び出ている' },
    ]);
  });

  it('会議を指定すると、その議事録だけを読む', async () => {
    const meeting = { title: '定例', heldAt: null, agenda: null, decisions: null, nextActions: null, minutes: '担当が足りない。' };
    const { run, claude, prisma } = setup({ meeting });
    await run({ meetingOccurrenceId: 'm1' });
    expect(prisma.meetingOccurrence.findFirst.mock.calls[0][0].where).toEqual({ id: 'm1', projectId: 'p1' });
    expect(claude.suggestRisks.mock.calls[0][0].evidence).toEqual([
      { ref: 'E1', source: 'MEETING', label: '議事録', text: '担当が足りない。' },
    ]);
    await expect(setup().run({ meetingOccurrenceId: 'other' })).rejects.toThrow();
    await expect(setup({ meeting: { ...meeting, minutes: null } }).run({ meetingOccurrenceId: 'm1' })).rejects.toThrow('文章がありません');
  });

  it('貼り付けた議事録も、そのまま読める', async () => {
    const { run, claude, prisma } = setup();
    await run({ meetingText: '担当が足りない。' });
    expect(prisma.meetingOccurrence.findFirst).not.toHaveBeenCalled();
    expect(claude.suggestRisks.mock.calls[0][0].evidence).toEqual([
      { ref: 'E1', source: 'MEETING', label: '議事録', text: '担当が足りない。' },
    ]);
  });

  it('参加していない人は、記録を読む前に断る', async () => {
    const { run, claude, categories } = setup();
    categories.execute.mockRejectedValue(new Error('forbidden'));
    await expect(run()).rejects.toThrow('forbidden');
    expect(claude.suggestRisks).not.toHaveBeenCalled();
  });

  it('材料がないときと AI の鍵がないときは、AI を呼ばずに理由を返す', async () => {
    const empty = setup({ constraints: [] });
    await expect(empty.run()).rejects.toThrow('抽出に使用する記録がまだありません');
    expect(empty.claude.suggestRisks).not.toHaveBeenCalled();
    const noKey = setup({ apiKey: null });
    await expect(noKey.run()).rejects.toThrow('APIキーが未設定');
    expect(noKey.claude.suggestRisks).not.toHaveBeenCalled();
  });

  it('読めない返事は1回だけやり直す。鍵や上限の失敗はやり直さず理由を返す', async () => {
    const retry = setup({ replies: [new Error('bad json'), [RAW]] });
    expect((await retry.run()).suggestions).toHaveLength(1);
    const twice = setup({ replies: [new Error('bad'), new Error('bad')] });
    await expect(twice.run()).rejects.toThrow('再度');
    const limit = setup({ replies: [new LlmRequestError('上限です')] });
    await expect(limit.run()).rejects.toThrow('上限です');
    expect(limit.claude.suggestRisks).toHaveBeenCalledTimes(1);
  });
});
