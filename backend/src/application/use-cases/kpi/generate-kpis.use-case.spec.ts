import { GenerateKpisUseCase } from './generate-kpis.use-case';

jest.mock('./kpi-authz', () => ({ authorizeProject: jest.fn(async () => undefined) }));

function setup(replies: unknown[]) {
  const saved: { name: string }[] = [];
  const repo = {
    findInformationTypes: async () => [], nextOrder: async () => 0, generateId: () => `id${saved.length}`,
    createManyWithLinks: jest.fn(async (kpis: { name: string }[]) => void saved.push(...kpis)),
  };
  const prisma = { kpi: { findMany: async ({ where }: { where: { isDeleted?: boolean } }) =>
    where.isDeleted
      ? [{ id: 'k2~deleted', name: '印刷枚数', status: 'DRAFT', isDeleted: true, deletedAt: new Date('2026-12-20T01:00:00Z'), deletedById: 'u9' }]
      : [{ id: 'k1', name: '欠品率', status: 'ACTIVE' }] } };
  const claude = { generateKpis: jest.fn(async (..._args: unknown[]) => replies) };
  const useCase = new GenerateKpisUseCase(
    repo as never, {} as never, {} as never, claude as never, { resolveForProject: async () => 'key' } as never, {} as never, prisma as never,
  );
  const run = () => useCase.execute({ userId: 'u', principal: { id: 'u' } as never, projectId: 'p', category: 'BUSINESS', informationTypeIds: [] });
  return { run, saved, repo, claude };
}

describe('GenerateKpisUseCase', () => {
  it('新しい KPI だけを登録し、運用中のものと人が削除したものは分けて返す', async () => {
    const { run, saved, claude } = setup([{ name: '欠品率' }, { sameAs: 'K2' }, { name: '発注の回数', direction: 'DECREASE' }]);
    const { kpis, known } = await run();
    expect(kpis.map((kpi) => kpi.name)).toEqual(['発注の回数']);
    expect(saved).toHaveLength(1);
    expect(known.map(({ id, status }) => [id, status])).toEqual([['k1', '運用中'], ['k2', '2026-12-20に人が削除']]);
    expect((claude.generateKpis.mock.calls[0][0] as { known: string[] }).known).toContain('K1 [運用中] 欠品率');
  });

  it('全部が登録済みなら、失敗にせず、何と同じかを返す', async () => {
    const { run, repo } = setup([{ sameAs: 'K1' }]);
    await expect(run()).resolves.toMatchObject({ kpis: [], known: [{ id: 'k1', state: 'ACTIVE' }] });
    expect(repo.createManyWithLinks).not.toHaveBeenCalled();
  });
});
