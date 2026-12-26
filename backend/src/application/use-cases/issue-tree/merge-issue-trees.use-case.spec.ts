import { IssueNode, IssueTree } from '../../../domain';
import { MergeIssueTreesUseCase } from './merge-issue-trees.use-case';

type Def = {
  id: string;
  parentId?: string | null;
  order?: number;
  kind?: IssueNode['kind'];
  label?: string;
  cause?: string;
  evidence?: string;
  metadata?: Record<string, unknown>;
};

const nodesOf = (treeId: string, defs: Def[]) => {
  const depth = new Map<string, number>();
  return defs.map((d) => {
    depth.set(d.id, d.parentId ? (depth.get(d.parentId) ?? 0) + 1 : 0);
    return IssueNode.create(
      {
        treeId, parentId: d.parentId ?? null, depth: depth.get(d.id), order: d.order ?? 0, label: d.label ?? d.id,
        kind: d.kind, rootCauseNodeId: d.cause, evidence: d.evidence, metadata: d.metadata,
      },
      d.id,
    );
  });
};

function setup(why: Def[], how: Def[], { howProject = 'p1' } = {}) {
  const trees = new Map([
    ['why', IssueTree.create({ projectId: 'p1', name: 'なぜ', pattern: 'WHY', rootQuestion: 'なぜ遅いのか' }, 'why')],
    ['how', IssueTree.create({ projectId: howProject, name: '解決の方向', pattern: 'HOW', rootQuestion: 'どう直すか' }, 'how')],
  ]);
  const nodes = { why: nodesOf('why', why), how: nodesOf('how', how) } as Record<string, IssueNode[]>;
  const merge = jest.fn(async (_args: { target: IssueTree; sourceId: string; moved: IssueNode[]; removedIds: string[] }) => {});
  const useCase = new MergeIssueTreesUseCase(
    { findById: async (id: string) => trees.get(id) ?? null, merge } as any,
    { findByTreeId: async (id: string) => nodes[id] ?? [] } as any,
    { findById: async () => ({ id: 'p1', organizationId: 'o1' }) } as any,
    { isMember: async () => true } as any,
    { assertPrincipalAccess: async () => undefined } as any,
  );
  const run = (extra = {}) =>
    useCase.execute({ userId: 'u1', principal: { id: 'u1' } as any, treeId: 'why', sourceTreeId: 'how', ...extra });
  /** まとめた後の「カード → [親, 深さ, 並び]」 */
  const placed = () =>
    Object.fromEntries(merge.mock.calls[0][0].moved.map((n) => [n.id, [n.parentId, n.depth, n.order]]));
  return { run, merge, placed, nodes };
}

const WHY: Def[] = [
  { id: 'Q', kind: 'ISSUE' },
  { id: 'C1', parentId: 'Q', kind: 'CAUSE' },
  { id: 'C2', parentId: 'Q', kind: 'CAUSE', order: 1 },
  { id: 'C11', parentId: 'C1', kind: 'CAUSE' },
];

describe('MergeIssueTreesUseCase', () => {
  it('打ち手は、元になった原因の下に入る。原因の無い打ち手は、元の親について行く', async () => {
    const { run, placed, merge } = setup(WHY, [
      { id: 'R', kind: 'POINT', label: '1つのシステムでつなぐ' },
      { id: 'H1', parentId: 'R', kind: 'COUNTERMEASURE', cause: 'C1' },
      { id: 'H2', parentId: 'R', kind: 'OPTION', order: 1 },
      { id: 'A1', parentId: 'H1', kind: 'ACTION', cause: 'C11' },
      { id: 'A2', parentId: 'H1', kind: 'ACTION', order: 1 },
    ]);
    const result = await run();
    expect(placed()).toEqual({
      R: ['Q', 1, 2], // 中身のある根は、いちばん上の問いの下に残る
      H1: ['C1', 2, 1],
      H2: ['R', 2, 1],
      A1: ['C11', 3, 0],
      A2: ['H1', 3, 1],
    });
    expect(result).toEqual({ moved: 5, underCause: 2, treeId: 'why' });
    expect(merge.mock.calls[0][0]).toMatchObject({ sourceId: 'how', removedIds: [] });
    expect(merge.mock.calls[0][0].moved.every((n) => n.treeId === 'why')).toBe(true);
  });

  it('手付かずの根（ツリー名か問いのまま）は残さず、その子をいちばん上の問いの下に入れる', async () => {
    const { run, placed, merge } = setup(WHY, [
      { id: 'R', kind: 'ISSUE', label: 'どう直すか' },
      { id: 'H1', parentId: 'R', kind: 'OPTION' },
    ]);
    expect(await run()).toMatchObject({ moved: 1, underCause: 0 });
    expect(placed()).toEqual({ H1: ['Q', 1, 2] });
    expect(merge.mock.calls[0][0].removedIds).toEqual(['R']);
  });

  it('手で動かした位置は消す（別の図の座標なので）。ほかの値は残す', async () => {
    const { run, merge } = setup(WHY, [{ id: 'R', kind: 'POINT', metadata: { x: 10, y: 20, value: '12%' } }]);
    await run();
    expect(merge.mock.calls[0][0].moved[0].metadata).toEqual({ value: '12%' });
  });

  it('確かめるだけなら、何も保存しない', async () => {
    const { run, merge } = setup(WHY, [{ id: 'R', kind: 'POINT' }, { id: 'H1', parentId: 'R', kind: 'OPTION', cause: 'C2' }]);
    expect(await run({ dryRun: true })).toEqual({ moved: 2, underCause: 1, treeId: 'why' });
    expect(merge).not.toHaveBeenCalled();
  });

  it('同じツリー同士と、別プロジェクトのツリーはまとめられない', async () => {
    await expect(setup(WHY, []).run({ sourceTreeId: 'why' })).rejects.toThrow(/itself/);
    await expect(setup(WHY, [], { howProject: 'p2' }).run()).rejects.toThrow(/IssueTree/);
  });

});
