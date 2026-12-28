import { Task } from '../../../domain';
import { GenerateTasksFromIssueTreeUseCase } from './generate-tasks-from-issue-tree.use-case';

const node = (id: string, parentId: string | null, order = 0, kind = 'ACTION', recommendation = 'NA') => ({
  id,
  parentId,
  order,
  kind,
  label: id,
  recommendation,
});

function setup(nodes: ReturnType<typeof node>[], existing: Task[] = [], deleted: object[] = []) {
  let seq = 0;
  const saveMany = jest.fn(async (_tasks: Task[]) => undefined);
  const useCase = new GenerateTasksFromIssueTreeUseCase(
    {
      generateId: () => `new${++seq}`,
      findByProjectId: async () => existing,
      saveMany,
    } as any,
    { findById: async () => ({ id: 'p1', organizationId: 'o1' }) } as any,
    { isMember: async () => true } as any,
    { findByTreeId: async () => nodes } as any,
    { findById: async () => ({ id: 'tree', projectId: 'p1' }) } as any,
    { assertPrincipalAccess: async () => undefined } as any,
    { task: { findMany: async () => deleted } } as any,
  );
  const run = (nodeIds?: string[]) =>
    useCase.execute({ nodeIds, userId: 'u1', principal: { id: 'u1' } as any, projectId: 'p1', issueTreeId: 'tree' });
  /** 保存されたタスクを「ノード → [親タスク, 並び順]」で返す。 */
  const saved = () =>
    Object.fromEntries(
      saveMany.mock.calls.flatMap(([tasks]) => tasks).map((t) => [t.issueNodeId, [t.parentId, t.order]]),
    );
  return { run, saved, saveMany };
}

const task = (id: string, props: { parentId?: string; order?: number; issueNodeId?: string }) =>
  Task.create({ projectId: 'p1', title: id, ...props }, id);

describe('GenerateTasksFromIssueTreeUseCase', () => {
  it('タスク化済みのノードの下に増えたノードは、そのタスクの子になる', async () => {
    const { run, saved } = setup(
      [node('A', null), node('A1', 'A', 0), node('A2', 'A', 1)],
      [task('tA', { issueNodeId: 'A' }), task('tA1', { issueNodeId: 'A1', parentId: 'tA', order: 0 })],
    );
    expect(await run()).toEqual({ created: 1, skipped: 2, known: [] });
    expect(saved()).toEqual({ A2: ['tA', 1] });
  });

  it('既存のタスクの後ろに、ツリーの順で並ぶ', async () => {
    const { run, saved } = setup(
      [node('問い', null, 0, 'ISSUE'), node('B', '問い', 1), node('A', '問い', 0), node('B1', 'B')],
      [task('x', { order: 0 }), task('y', { order: 4 })],
    );
    await run();
    expect(saved()).toEqual({ A: [null, 5], B: [null, 6], B1: ['new2', 0] });
  });

  it('人が削除したタスクは作り直さない。新しい下の行動は1つ上に入れる。選んだときだけ、もう一度作る', async () => {
    const gone = { id: 'tB~deleted', title: 'B', status: 'OPEN', issueNodeId: 'B', isDeleted: true, deletedAt: new Date('2026-12-20T01:00:00Z'), deletedById: 'u9' };
    const nodes = [node('A', null), node('B', 'A'), node('B1', 'B')];
    const all = setup(nodes, [], [gone]);
    expect(await all.run()).toEqual({
      created: 2, skipped: 1,
      known: [{ model: 'task', id: 'tB', name: 'B', state: 'DELETED', status: '2026-12-20に人が削除', reason: null }],
    });
    expect(all.saved()).toEqual({ A: [null, 0], B1: ['new1', 0] });
    expect(await setup(nodes, [], [gone]).run(['B'])).toEqual({ created: 1, skipped: 0, known: [] });
  });

  it('保留・不採用の打ち手と、その下の行動はタスクにしない', async () => {
    const { run, saved } = setup([
      node('採用', null, 0, 'OPTION', 'ADOPT'),
      node('保留', null, 1, 'OPTION', 'HOLD'),
      node('不採用', null, 2, 'COUNTERMEASURE', 'REJECT'),
      node('不採用の行動', '不採用'),
      node('採用の行動', '採用'),
    ]);
    expect(await run()).toEqual({ created: 2, skipped: 0, known: [] });
    expect(Object.keys(saved())).toEqual(['採用', '採用の行動']);
  });

  it('選んだ打ち手だけをタスクにできる', async () => {
    const { run, saved } = setup([node('A', null), node('B', null, 1), node('B1', 'B')]);
    expect(await run(['B1'])).toEqual({ created: 1, skipped: 0, known: [] });
    expect(saved()).toEqual({ B1: [null, 0] });
  });

  it('1 回のまとめ保存にする（途中で失敗して一部だけ残らない）', async () => {
    const { run, saveMany } = setup([node('A', null), node('B', null, 1)]);
    await run();
    expect(saveMany).toHaveBeenCalledTimes(1);
  });
});
