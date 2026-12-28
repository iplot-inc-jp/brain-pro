import { LlmRequestError } from '../../../infrastructure/services/llm-error';
import { FillRisksUseCase } from './fill-risks.use-case';

const BLANK = {
  id: 'r1', event: '連携の方式が決まらない', riskType: 'THREAT', probabilityScore: null, impactScore: null, strategy: null,
  responsePlan: null, countermeasure: '打ち合わせる', contingencyPlan: null, trigger: null,
  ownerStakeholderId: null, owner: null, note: null, deadline: null,
};
const REPLY = {
  risk: 'R1', reason: '回答待ちが多い', probability: 4, impact: 5, strategy: '軽減', responsePlan: '別の案',
  contingencyPlan: '仮の値で進める', trigger: '3日前に返事がない', owner: 'P1',
};

function setup({ risks = [BLANK] as unknown[], replies = [[REPLY]] as unknown[], apiKey = 'key' as string | null } = {}) {
  const none = { findMany: jest.fn().mockResolvedValue([]) };
  const prisma = {
    projectCharter: { findUnique: jest.fn().mockResolvedValue(null) },
    constraint: none, gapItem: none, requirement: none, inquiry: none, decision: none, task: none, screen: none,
    knowledgeDocument: none, taskDependency: none, meetingOccurrence: none,
    stakeholder: { findMany: jest.fn().mockResolvedValue([{ id: 's1', name: '田中', affiliation: null, role: null, concern: null }]) },
    risk: { findMany: jest.fn().mockResolvedValue(risks) },
  };
  const claude = { fillRisks: jest.fn() };
  for (const reply of replies) {
    if (reply instanceof Error) claude.fillRisks.mockRejectedValueOnce(reply);
    else claude.fillRisks.mockResolvedValueOnce(reply);
  }
  const useCase = new FillRisksUseCase(
    prisma as never,
    { execute: jest.fn().mockResolvedValue([]) } as never,
    claude as never,
    { resolveForProject: jest.fn().mockResolvedValue(apiKey) } as never,
  );
  return { claude, prisma, run: (input = {}) => useCase.execute({ userId: 'u1', projectId: 'p1', ...input }) };
}

describe('FillRisksUseCase（空欄の案を AI が出す。保存はしない）', () => {
  it('空欄の項目だけに案を返し、人が書いた項目には触れない', async () => {
    const { run, claude } = setup();
    expect(await run()).toEqual({
      fills: [{
        riskId: 'r1', reason: '回答待ちが多い',
        patch: { probabilityScore: 4, impactScore: 5, strategy: '軽減', contingencyPlan: '仮の値で進める', trigger: '3日前に返事がない', ownerStakeholderId: 's1' },
      }],
      remaining: 0,
    });
    expect(claude.fillRisks.mock.calls[0][0].risks[0]).toContain('R1 連携の方式が決まらない');
    expect(claude.fillRisks.mock.calls[0][0].risks[0]).toContain('対応策: 打ち合わせる');
  });

  it('画面に出る文から、内部の番号を外す', async () => {
    const reply = { ...REPLY, reason: 'P1が忙しい', contingencyPlan: 'P1田中に知らせる', trigger: 'P1の返事がない' };
    expect((await setup({ replies: [[reply]] }).run()).fills[0]).toMatchObject({
      reason: '田中が忙しい', patch: { contingencyPlan: '田中に知らせる', trigger: '田中の返事がない' },
    });
  });

  it('大きさは2つそろって意味があるので、片方だけの返事や範囲の外の値は使わない', async () => {
    const reply = { ...REPLY, probability: 9, strategy: '活用', owner: 'P9', contingencyPlan: ' ', trigger: null };
    expect((await setup({ replies: [[reply, { ...REPLY, risk: 'R7' }, null]] }).run()).fills).toEqual([]);
  });

  it('空欄のないもの・終わったものは送らない。何もなければ AI を呼ばない', async () => {
    const full = { ...BLANK, id: 'r2', probabilityScore: 2, impactScore: 2, strategy: '軽減' };
    const only = setup({ risks: [full, BLANK] });
    expect((await only.run()).fills.map((f) => f.riskId)).toEqual(['r1']);
    expect(only.prisma.risk.findMany.mock.calls[0][0].where).toMatchObject({ projectId: 'p1' });
    const none = setup({ risks: [full] });
    expect(await none.run()).toEqual({ fills: [], remaining: 0 });
    expect(none.claude.fillRisks).not.toHaveBeenCalled();
  });

  it('1回に扱うのは20件まで。待ち時間を短くするため、10件ずつ同時に聞く', async () => {
    const { run, claude } = setup({
      risks: Array.from({ length: 23 }, (_, i) => ({ ...BLANK, id: `r${i}` })),
      replies: [[REPLY], [{ ...REPLY, risk: 'R2' }]],
    });
    const { fills, remaining } = await run();
    expect(remaining).toBe(3);
    expect(claude.fillRisks.mock.calls.map(([context]) => context.risks.length)).toEqual([10, 10]);
    expect(fills.map((f) => f.riskId)).toEqual(['r0', 'r11']);
  });

  it('鍵がないときは理由を返す。読めない返事は1回だけやり直す', async () => {
    await expect(setup({ apiKey: null }).run()).rejects.toThrow('APIキーが未設定');
    expect((await setup({ replies: [new Error('bad'), [REPLY]] }).run()).fills).toHaveLength(1);
    const limit = setup({ replies: [new LlmRequestError('上限です')] });
    await expect(limit.run()).rejects.toThrow('上限です');
    expect(limit.claude.fillRisks).toHaveBeenCalledTimes(1);
  });
});
