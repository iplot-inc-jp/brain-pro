import { GapItem } from '../../../domain';
import { CreateGapItemUseCase } from './create-gap-item.use-case';
import { UpdateGapItemUseCase } from './update-gap-item.use-case';

/** id → 行 のテーブルから、where.id で1件返すだけの Prisma モック。 */
const table = (rows: Record<string, unknown>) => ({
  findUnique: jest.fn(async ({ where }: any) => rows[where.id] ?? null),
});
const prisma = {
  businessFlow: table({
    f1: { projectId: 'p1' },
    f2: { projectId: 'p1' },
    fx: { projectId: 'p2' },
  }),
  flowNode: table({
    n1: { flowId: 'f1', flow: { projectId: 'p1' } },
    n2: { flowId: 'f2', flow: { projectId: 'p1' } },
    nx: { flowId: 'fx', flow: { projectId: 'p2' } },
  }),
  gapItem: { updateMany: jest.fn(async () => ({})) },
  issueTree: table({ t1: { projectId: 'p1' }, tx: { projectId: 'p2' } }),
  projectPhase: table({ ph1: { projectId: 'p1' }, phx: { projectId: 'p2' } }),
  subProject: table({ s1: { projectId: 'p1' }, sx: { projectId: 'p2' } }),
} as any;

function make(existing: GapItem[] = []) {
  const repo = {
    findById: async (id: string) => existing.find((g) => g.id === id) ?? null,
    findByProjectId: async () => existing,
    save: jest.fn(async (_g: GapItem) => {}),
    generateId: () => 'g-new',
  } as any;
  const projects = { findById: async () => ({ id: 'p1', organizationId: 'o1' }) } as any;
  const orgs = { isMember: async () => true } as any;
  const access = { assertPrincipalAccess: async () => {} } as any;
  return {
    repo,
    create: new CreateGapItemUseCase(repo, projects, orgs, prisma),
    update: new UpdateGapItemUseCase(repo, projects, orgs, access, prisma),
  };
}
const gap = (props = {}) =>
  GapItem.create({ projectId: 'p1', businessArea: '受注', ...props }, 'g1');
const who = { userId: 'u1', principal: { id: 'u1' } as any, id: 'g1' };

describe('GAP の紐付け', () => {
  it('ノードだけ更新してもフローの紐付けを消さない', async () => {
    const { update } = make([gap({ asisFlowId: 'f1', tobeFlowId: 'f2' })]);
    expect(await update.execute({ ...who, asisNodeId: 'n1', tobeNodeId: 'n2' })).toMatchObject({
      asisFlowId: 'f1',
      asisNodeId: 'n1',
      tobeFlowId: 'f2',
      tobeNodeId: 'n2',
    });
  });

  it('フローを別のものに変えたら、前のフローのノードは外す', async () => {
    const { update } = make([gap({ asisFlowId: 'f1', asisNodeId: 'n1' })]);
    expect(await update.execute({ ...who, asisFlowId: 'f2' })).toMatchObject({
      asisFlowId: 'f2',
      asisNodeId: null,
    });
  });

  it('同じフローを送り直してもノードは残る', async () => {
    const { update } = make([gap({ asisFlowId: 'f1', asisNodeId: 'n1' })]);
    expect(await update.execute({ ...who, asisFlowId: 'f1' })).toMatchObject({ asisNodeId: 'n1' });
  });

  it('after を渡すと、その行のすぐ下に入る。下の行は、順番を保ったまま後ろへずれる', async () => {
    const rows = [['g1', 0], ['g2', 0], ['g3', 5]].map(([id, order]) => GapItem.create({ projectId: 'p1', businessArea: 'x', order: order as number }, id as string));
    const { create } = make(rows);
    const who = { userId: 'u1', projectId: 'p1', businessArea: 'x' };
    expect(await create.execute({ ...who, after: 'g1' })).toMatchObject({ order: 1 });
    expect(prisma.gapItem.updateMany).toHaveBeenCalledWith({ where: { id: { in: ['g2', 'g3'] } }, data: { order: { increment: 2 } } });
    // 無い行を指したら、末尾
    expect(await create.execute({ ...who, after: 'none' })).toMatchObject({ order: 6 });
    expect(prisma.gapItem.updateMany).toHaveBeenCalledTimes(1);
  });

  it('領域を選べて、外せる', async () => {
    const { create, update } = make([gap()]);
    expect(await create.execute({ userId: 'u1', projectId: 'p1', businessArea: 'x', subProjectId: 's1' })).toMatchObject({ subProjectId: 's1' });
    expect(await update.execute({ ...who, subProjectId: 's1' })).toMatchObject({ subProjectId: 's1' });
    expect(await update.execute({ ...who, priority: 'LOW' })).toMatchObject({ subProjectId: 's1' });
    expect(await update.execute({ ...who, subProjectId: null })).toMatchObject({ subProjectId: null });
  });

  it.each([
    { asisFlowId: 'fx' },
    { tobeFlowId: 'missing' },
    { asisNodeId: 'nx' },
    { issueTreeId: 'tx' },
    { phaseId: 'phx' },
    { subProjectId: 'sx' },
    { asisFlowId: 'f1', asisNodeId: 'n2' },
  ])('別プロジェクト・存在しない・フローと合わない ID は保存しない: %o', async (refs) => {
    const { update, create, repo } = make([gap()]);
    await expect(update.execute({ ...who, ...refs })).rejects.toThrow();
    await expect(
      create.execute({ userId: 'u1', projectId: 'p1', businessArea: 'x', ...refs }),
    ).rejects.toThrow();
    expect(repo.save).not.toHaveBeenCalled();
  });

  it('紐付けに触れない更新は、既存の紐付けを調べ直さない', async () => {
    const { update } = make([gap({ asisFlowId: 'fx' })]);
    expect(await update.execute({ ...who, priority: 'LOW' })).toMatchObject({
      priority: 'LOW',
      asisFlowId: 'fx',
    });
  });

  it('order を省略した GAP は末尾に置く', async () => {
    const { create } = make([gap({ order: 7 })]);
    expect(
      (await create.execute({ userId: 'u1', projectId: 'p1', businessArea: 'x' })).order,
    ).toBe(8);
  });
});
