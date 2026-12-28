import { GetRiskSignsUseCase } from './get-risk-signs.use-case';

function setup(risks: unknown[] = [], deleted: unknown[] = []) {
  const none = { findMany: jest.fn().mockResolvedValue([]) };
  const prisma = {
    projectCharter: { findUnique: jest.fn().mockResolvedValue(null) },
    inquiry: { findMany: jest.fn().mockResolvedValue([{ id: 'q1', title: '桁数は？', status: 'WAITING', dueDate: new Date('2020-01-01') }]) },
    task: none, taskDependency: none, decision: none, screen: none,
    risk: { findMany: jest.fn(async (args: { where: { isDeleted?: boolean } }) => (args.where.isDeleted ? deleted : risks)) },
  };
  const categories = { execute: jest.fn().mockResolvedValue([{ id: 'c1', name: 'スケジュール' }]) };
  return { prisma, categories, useCase: new GetRiskSignsUseCase(prisma as never, categories as never) };
}

describe('GetRiskSignsUseCase', () => {
  it('種別を id にし、登録済みのものはそのリスクを指す', async () => {
    const { useCase } = setup([{ id: 'r1', signKey: 'inquiry-overdue' }]);
    const signs = await useCase.execute({ userId: 'u1', projectId: 'p1' });
    expect(signs.map((s) => [s.key, s.registeredRiskId, s.risk.categoryId])).toEqual([
      ['inquiry-overdue', 'r1', 'c1'],
      ['success-missing', null, null],
    ]);
    expect(signs[0].risk).not.toHaveProperty('categoryName');
  });

  it('前に登録して削除したものは、だれがいつ削除したかを返す（いまも登録されていれば、そちらだけ）', async () => {
    const gone = (id: string, signKey: string) => ({ id: `${id}~deleted`, signKey, event: 'x', isDeleted: true, deletedAt: new Date('2026-12-20T01:00:00Z'), deletedById: 'u' });
    const { useCase } = setup([{ id: 'r1', signKey: 'inquiry-overdue' }], [gone('r8', 'inquiry-overdue'), gone('r9', 'success-missing')]);
    const signs = await useCase.execute({ userId: 'u1', projectId: 'p1' });
    expect(signs.map((s) => s.deletedRisk)).toEqual([null, { id: 'r9', status: '2026-12-20に人が削除' }]);
  });

  it('終わったリスクは登録済みと数えない（また起きたら、もう一度登録できる）', async () => {
    const { useCase, prisma } = setup();
    await useCase.execute({ userId: 'u1', projectId: 'p1' });
    expect(prisma.risk.findMany.mock.calls[0][0].where).toMatchObject({ projectId: 'p1', signKey: { not: null } });
    expect(JSON.stringify(prisma.risk.findMany.mock.calls[0][0].where)).toContain('CLOSED');
  });

  it('参加していない人には、記録を読む前に断る', async () => {
    const { useCase, prisma, categories } = setup();
    categories.execute.mockRejectedValue(new Error('forbidden'));
    await expect(useCase.execute({ userId: 'u1', projectId: 'p1' })).rejects.toThrow('forbidden');
    expect(prisma.inquiry.findMany).not.toHaveBeenCalled();
  });
});
