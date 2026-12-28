import { BusinessFlow, FlowNode } from '../../../domain';
import { CreateNodeChildFlowUseCase } from './create-node-child-flow.use-case';

function setup(nodeType: string, childFlowId: string | null = null) {
  const parent = BusinessFlow.create({
    id: 'f1',
    projectId: 'p1',
    name: '受注',
    kind: 'TOBE',
    confidence: 'CONFIRMED',
  });
  const flows = new Map([[parent.id, parent]]);
  const node = FlowNode.create({ id: 'n1', flowId: 'f1', type: nodeType as any, label: '在庫確認' } as any);
  if (childFlowId) {
    flows.set(childFlowId, BusinessFlow.create({ id: childFlowId, projectId: 'p1', name: '既存' }));
    node.linkChildFlow(childFlowId);
  }
  const flowRepo = {
    findById: jest.fn(async (id: string) => flows.get(id) ?? null),
    save: jest.fn(async (f: BusinessFlow) => f),
  };
  const nodeRepo = { findById: async () => node, save: jest.fn(async () => undefined) };
  const useCase = new CreateNodeChildFlowUseCase(
    nodeRepo as any,
    flowRepo as any,
    { findById: async () => ({ id: 'p1', organizationId: 'o1' }) } as any,
    { isMember: async () => true } as any,
    { assertPrincipalAccess: async () => undefined } as any,
  );
  const run = (extra = {}) =>
    useCase.execute({ userId: 'u1', principal: { id: 'u1' } as any, nodeId: 'n1', ...extra });
  return { run, flowRepo, nodeRepo };
}

describe('CreateNodeChildFlowUseCase', () => {
  it('詳細フローは親の区分（TOBE）と確信度を引き継ぐ', async () => {
    const { run, nodeRepo } = setup('PROCESS');
    const { childFlow } = await run({ description: '倉庫側の手順' });
    expect(childFlow).toMatchObject({
      kind: 'TOBE',
      confidence: 'CONFIRMED',
      parentId: 'f1',
      depth: 1,
      name: '在庫確認 詳細',
      description: '倉庫側の手順',
    });
    expect(nodeRepo.save).toHaveBeenCalledTimes(1);
  });

  it('詳細フローを持てない種別（開始など）では、フローを作る前に断る', async () => {
    const { run, flowRepo } = setup('START');
    await expect(run()).rejects.toThrow('詳細フローを作成できるのは');
    expect(flowRepo.save).not.toHaveBeenCalled();
  });

  it('すでに詳細フローがあれば作り直さず、それを返す', async () => {
    const { run, flowRepo } = setup('PROCESS', 'c1');
    expect(await run()).toMatchObject({ alreadyExisted: true, childFlow: { id: 'c1' } });
    expect(flowRepo.save).not.toHaveBeenCalled();
  });
});
