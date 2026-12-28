import { RoadmapPhase } from '../../../domain';
import { CreateRoadmapPhaseUseCase } from './create-roadmap-phase.use-case';
import { UpdateRoadmapPhaseUseCase } from './update-roadmap-phase.use-case';

describe('ロードマップフェーズの名前', () => {
  const phase = (id: string, name: string, legacyKey: string | null = null) =>
    RoadmapPhase.create({ projectId: 'p1', name, legacyKey }, id);
  function make() {
    const phases = [phase('a', '3ヶ月以内', 'Q'), phase('b', '1年以内')];
    const repo = {
      findById: async (id: string) => phases.find((p) => p.id === id) ?? null,
      findByProjectId: async () => phases,
      create: jest.fn(async () => {}),
      update: jest.fn(async () => {}),
      generateId: () => 'new',
    } as any;
    const projects = { findById: async () => ({ id: 'p1', organizationId: 'o1' }) } as any;
    const orgs = { isMember: async () => true } as any;
    const access = { assertPrincipalAccess: async () => {} } as any;
    return {
      create: new CreateRoadmapPhaseUseCase(repo, projects, orgs),
      update: new UpdateRoadmapPhaseUseCase(repo, projects, orgs, access),
    };
  }
  const who = { userId: 'u1', principal: { id: 'u1' } as any };

  it.each(['1年以内', ' 1年以内 ', 'Q'])('既存の名前・旧キー（%s）では作成できない', async (name) => {
    await expect(
      make().create.execute({ userId: 'u1', projectId: 'p1', name }),
    ).rejects.toThrow(/already exists/);
  });

  it('他のフェーズと同じ名前には改名できない', async () => {
    await expect(
      make().update.execute({ ...who, roadmapPhaseId: 'b', name: '3ヶ月以内' }),
    ).rejects.toThrow(/already exists/);
  });

  it('自分の名前のまま・並べ替えだけなら通る', async () => {
    const { update } = make();
    await update.execute({ ...who, roadmapPhaseId: 'b', name: '1年以内' });
    await update.execute({ ...who, roadmapPhaseId: 'b', order: 5 });
  });

  it('時期・予算・内訳を持てる。渡した項目だけが変わり、null で空に戻る', async () => {
    const { create, update } = make();
    const made = await create.execute({ userId: 'u1', projectId: 'p1', name: '2年以内', period: '2026/04〜2027/03', budget: 18000000, budgetNote: '開発と移行' });
    expect(made).toMatchObject({ name: '2年以内', period: '2026/04〜2027/03', budget: 18000000, budgetNote: '開発と移行' });
    expect(await update.execute({ ...who, roadmapPhaseId: 'b', budget: 2400000, period: ' 2026/04 ' })).toMatchObject({ name: '1年以内', budget: 2400000, period: '2026/04', budgetNote: null });
    expect(await update.execute({ ...who, roadmapPhaseId: 'b', budget: null, period: '' })).toMatchObject({ budget: null, period: null });
  });

  it.each([-1, Number.NaN, Number.POSITIVE_INFINITY])('予算に %s は入れられない', async (budget) => {
    await expect(make().update.execute({ ...who, roadmapPhaseId: 'b', budget })).rejects.toThrow(/予算/);
  });
});
