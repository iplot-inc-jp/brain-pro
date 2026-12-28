import { ValidationPipe } from '@nestjs/common';
import { BusinessFlow, EntityNotFoundError } from '../../domain';
import { BusinessFlowController } from './business-flow.controller';

/** 呼ばれていないモデル・メソッドは空の結果を返す Prisma モック。$transaction は自身を渡す。 */
function makePrisma(overrides: Record<string, Record<string, jest.Mock>> = {}) {
  const models: Record<string, any> = {};
  const defaults: Record<string, unknown> = {
    findMany: [],
    findFirst: null,
    findUnique: null,
    count: 0,
  };
  const prisma: any = new Proxy(models, {
    get(target, name: string) {
      if (name === '$transaction') return async (cb: any) => (Array.isArray(cb) ? Promise.all(cb) : cb(prisma));
      target[name] ??= new Proxy({ ...(overrides[name] ?? {}) } as Record<string, any>, {
        get(model, method: string) {
          model[method] ??= jest.fn(async (args: any) =>
            method in defaults ? defaults[method] : { ...(args?.data ?? {}) },
          );
          return model[method];
        },
      });
      return target[name];
    },
  });
  return prisma;
}

const flow = { id: 'f1', projectId: 'p1', depth: 0, parentId: null, kind: 'TOBE' };
const user = { id: 'u1' } as any;

function makeController(prisma: any) {
  const c = Object.create(BusinessFlowController.prototype) as any;
  Object.assign(c, {
    prisma,
    flowRepository: {
      findById: jest.fn(async (id: string) => (id === 'f1' ? flow : null)),
      findChildrenByParentId: jest.fn(async () => []),
      save: jest.fn(async (f: unknown) => f),
    },
    projectAccess: { assertPrincipalAccess: jest.fn(async () => undefined) },
  });
  c.loadFlowFull = jest.fn(async () => ({}));
  c.assertFlowMembership = jest.fn(async () => flow);
  return c;
}

describe('BusinessFlowController.restore（Undo/Redo の復元）', () => {
  const node = {
    id: 'n1',
    label: '受注',
    description: '電話で受ける',
    links: [{ direction: 'OUTPUT', targetFlowId: 'f2', targetNodeId: 't1', label: '受注票' }],
    restoreRefs: {
      attachments: [{ attachmentId: 'a1', order: 0, caption: '伝票' }],
      knowledgeNodeIds: ['k1'],
      crudMappingIds: ['c1'],
      inboundLinkIds: ['l1'],
    },
  };
  const edge = {
    id: 'e1',
    sourceNodeId: 'n1',
    targetNodeId: 'n1',
    apiLinks: [{ apiEndpointId: 'api1' }],
  };
  const live = (existingNodeIds: string[]) =>
    makePrisma({
      businessFlow: { findMany: jest.fn(async () => [{ id: 'f2' }]) },
      apiEndpoint: { findMany: jest.fn(async () => [{ id: 'api1' }]) },
      attachment: { findMany: jest.fn(async () => [{ id: 'a1' }]) },
      knowledgeNode: { findMany: jest.fn(async () => [{ id: 'k1' }]) },
      flowNode: {
        findMany: jest.fn(async ({ where }: any) => {
          const known = [
            { id: 't1', flowId: 'f2', childFlowId: null },
            ...existingNodeIds.map((id) => ({ id, flowId: 'f1', childFlowId: null })),
          ];
          return where.childFlowId || where.id.notIn ? [] : known.filter((n) => where.id.in.includes(n.id));
        }),
      },
    });

  it('削除したノードを戻すと、説明・連携・API・添付・ナレッジ・CRUD の紐づけも戻る', async () => {
    const prisma = live([]);
    await makeController(prisma).restore(user, 'f1', { nodes: [node], edges: [edge] });

    expect(prisma.flowNode.upsert.mock.calls[0][0].create.description).toBe('電話で受ける');
    expect(prisma.flowNodeLink.createMany.mock.calls[0][0].data).toEqual([
      { nodeId: 'n1', direction: 'OUTPUT', targetFlowId: 'f2', targetNodeId: 't1', label: '受注票', order: 0 },
    ]);
    expect(prisma.flowEdgeApiLink.createMany.mock.calls[0][0].data).toEqual([
      { edgeId: 'e1', apiEndpointId: 'api1', order: 0 },
    ]);
    expect(prisma.nodeAttachment.createMany.mock.calls[0][0].data).toEqual([
      { projectId: 'p1', nodeKind: 'FLOW_NODE', nodeId: 'n1', attachmentId: 'a1', order: 0, caption: '伝票' },
    ]);
    expect(prisma.knowledgeNodeLink.createMany.mock.calls[0][0].data).toEqual([
      { projectId: 'p1', knowledgeNodeId: 'k1', diagramKind: 'FLOW', diagramNodeId: 'n1' },
    ]);
    // 削除のあと別のノードへ付け替えられた紐づけは奪わない
    expect(prisma.crudMapping.updateMany).toHaveBeenCalledWith({
      where: { id: { in: ['c1'] }, flowNodeId: null, role: { projectId: 'p1' } },
      data: { flowNodeId: 'n1' },
    });
    expect(prisma.flowNodeLink.updateMany).toHaveBeenCalledWith({
      where: { id: { in: ['l1'] }, targetNodeId: null, targetFlowId: 'f1' },
      data: { targetNodeId: 'n1' },
    });
  });

  it('残っているノードの添付・ナレッジ・CRUD の紐づけには触らない', async () => {
    const prisma = live(['n1']);
    await makeController(prisma).restore(user, 'f1', { nodes: [node], edges: [] });
    expect(prisma.nodeAttachment.createMany).not.toHaveBeenCalled();
    expect(prisma.knowledgeNodeLink.createMany).not.toHaveBeenCalled();
    expect(prisma.crudMapping.updateMany).not.toHaveBeenCalled();
  });

  it('旧スナップショット（説明・連携・API を持たない）では、いまの値を消さない', async () => {
    const prisma = live(['n1']);
    await makeController(prisma).restore(user, 'f1', {
      nodes: [{ id: 'n1', label: '受注' }],
      edges: [{ id: 'e1', sourceNodeId: 'n1', targetNodeId: 'n1' }],
    });
    expect('description' in prisma.flowNode.upsert.mock.calls[0][0].update).toBe(false);
    expect(prisma.flowNodeLink.deleteMany).toHaveBeenCalledWith({ where: { nodeId: { in: [] } } });
    expect(prisma.flowEdgeApiLink.deleteMany).toHaveBeenCalledWith({ where: { edgeId: { in: [] } } });
  });

  it('復元で消える工程から作られた DFD の処理も消す', async () => {
    const prisma = makePrisma({
      flowNode: { findMany: jest.fn(async ({ where }: any) => (where.id?.notIn ? [{ id: 'gone' }] : [])) },
      dfdNode: { findMany: jest.fn(async () => [{ id: 'dfd-1' }]) },
    });
    await makeController(prisma).restore(user, 'f1', { nodes: [{ id: 'n1', label: '受注' }], edges: [] });
    expect(prisma.dfdNode.findMany.mock.calls[0][0].where.OR).toEqual([{ refNodeId: { in: ['gone'] } }]);
    expect(prisma.dfdNode.deleteMany).toHaveBeenCalledWith({ where: { id: { in: ['dfd-1'] } } });
  });

  it('GET が返す restoreRefs を、そのまま restore の入力として受け付ける', async () => {
    const [, , bodyType] = Reflect.getMetadata(
      'design:paramtypes',
      BusinessFlowController.prototype,
      'restore',
    );
    const pipe = new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true });
    await expect(
      pipe.transform({ nodes: [node], edges: [edge] }, { type: 'body', metatype: bodyType }),
    ).resolves.toMatchObject({ nodes: [node], edges: [edge] });
  });
});

describe('BusinessFlowController 参照先の検査（同じプロジェクトのものだけ）', () => {
  const inP1 = (ids: string[]) =>
    jest.fn(async ({ where }: any) => {
      const id = where.id?.in ? where.id.in[0] : where.id;
      const hit = where.projectId === 'p1' && ids.includes(id) ? { id } : null;
      return where.id?.in ? (hit ? [hit] : []) : hit;
    });
  const setup = () => {
    const prisma = makePrisma({
      subProject: { findMany: inP1(['sp1']) },
      flowFolder: { findFirst: inP1(['fd1']) },
      informationType: { findFirst: inP1(['i1']) },
      flowNode: { findMany: jest.fn(async () => [{ id: 'n1' }, { id: 'n2' }]) },
      flowEdge: {
        findUniqueOrThrow: jest.fn(async () => ({
          flowId: 'f1',
          sourceNodeId: 'n1',
          targetNodeId: 'n2',
          flow: { projectId: 'p1' },
        })),
        findUnique: jest.fn(async () => ({ flowId: 'f1' })),
      },
    });
    const c = makeController(prisma);
    const make = (id: string, projectId: string, kind: 'ASIS' | 'TOBE') =>
      BusinessFlow.create({ id, projectId, name: id, kind });
    const flows: Record<string, BusinessFlow> = {
      f1: make('f1', 'p1', 'ASIS'),
      asis: make('asis', 'p1', 'ASIS'),
      tobe: make('tobe', 'p1', 'TOBE'),
      foreign: make('foreign', 'p2', 'ASIS'),
    };
    c.flowRepository.findById = jest.fn(async (id: string) => flows[id] ?? null);
    c.toResponse = (f: BusinessFlow) => f;
    c.edgeToResponse = (e: unknown) => e;
    return { c, prisma };
  };

  it.each([
    { parentId: 'foreign' },
    { parentId: 'missing' },
    { asisFlowId: 'foreign' },
    { folderId: 'other' },
    { subProjectId: 'other' },
  ])('フローの作成: %o は断る', async (refs) => {
    const { c } = setup();
    await expect(c.create(user, { projectId: 'p1', name: '新規', ...refs })).rejects.toThrow();
    expect(c.flowRepository.save).not.toHaveBeenCalled();
  });

  it.each([
    { asisFlowId: 'foreign' },
    { asisFlowId: 'tobe' },
    { asisFlowId: 'f1' },
    { folderId: 'other' },
    { subProjectId: 'other' },
  ])('フローの更新: %o は断る', async (refs) => {
    const { c } = setup();
    await expect(c.update(user, 'f1', refs)).rejects.toThrow();
    expect(c.flowRepository.save).not.toHaveBeenCalled();
  });

  it('同じプロジェクトのものと、null での解除は保存できる', async () => {
    const { c } = setup();
    const saved = await c.create(user, {
      projectId: 'p1',
      name: '新規',
      parentId: 'f1',
      asisFlowId: 'asis',
      folderId: 'fd1',
      subProjectId: 'sp1',
    });
    expect(saved).toMatchObject({ depth: 1, asisFlowId: 'asis', folderId: 'fd1', subProjectId: 'sp1' });
    await c.update(user, 'f1', { asisFlowId: null, folderId: null, subProjectId: null });
    expect(c.flowRepository.save).toHaveBeenCalledTimes(2);
  });

  it('矢印が運ぶ情報に、別プロジェクトの情報種別は付けられない', async () => {
    const { c, prisma } = setup();
    const ends = { sourceNodeId: 'n1', targetNodeId: 'n2' };
    await expect(
      c.createEdge(user, 'f1', { ...ends, informationTypeId: 'other' }),
    ).rejects.toBeInstanceOf(EntityNotFoundError);
    await expect(
      c.reconnectEdge(user, 'f1', 'e1', { informationTypeId: 'other' }),
    ).rejects.toBeInstanceOf(EntityNotFoundError);
    expect(prisma.flowEdge.create).not.toHaveBeenCalled();
    expect(prisma.flowEdge.update).not.toHaveBeenCalled();

    await c.createEdge(user, 'f1', { ...ends, informationTypeId: 'i1' });
    await c.reconnectEdge(user, 'f1', 'e1', { informationTypeId: null });
    expect(prisma.flowEdge.create).toHaveBeenCalledTimes(1);
    expect(prisma.flowEdge.update).toHaveBeenCalledTimes(1);
  });
});

describe('BusinessFlowController: 存在しないフロー・ノード', () => {
  it('200 で {error} を返さず、404 のエラーにする', async () => {
    const c = makeController(makePrisma());
    c.nodeRepository = { findById: jest.fn(async () => null) };
    const load = (BusinessFlowController.prototype as any).loadFlowFull;
    await expect(load.call(c, 'none')).rejects.toBeInstanceOf(EntityNotFoundError);
    await expect(c.update(user, 'none', {})).rejects.toBeInstanceOf(EntityNotFoundError);
    await expect(c.exportMermaid(user, 'none')).rejects.toBeInstanceOf(EntityNotFoundError);
    await expect(c.unlinkChildFlow(user, 'none')).rejects.toBeInstanceOf(EntityNotFoundError);
  });
});

describe('BusinessFlowController: 工程で使う画面', () => {
  it('つなぎ直すと、同じ URL の画像を全部返す', async () => {
    const prisma = makePrisma({
      flowNodeScreen: { findMany: jest.fn(async () => [{ id: 's1', slug: '/orders', label: 'S-02 注文', order: 0 }]) },
      pageScreenshot: {
        findMany: jest.fn(async () => [
          { id: 'a', slug: '/orders', caption: '一覧', source: 'UPLOAD', blobUrl: 'https://blob/a.png', linkUrl: null },
        ]),
      },
      screen: {
        findMany: jest.fn(async () => [
          { code: 'S-02', name: '注文', path: '/orders', images: [{ id: 'i', blobUrl: '/uploads/i.png', caption: null, filename: 'i.png' }] },
        ]),
      },
    });
    const controller = makeController(prisma);
    controller.assertNodeInFlow = jest.fn(async () => undefined);
    const [screen] = await controller.replaceNodeScreens(user, 'f1', 'n1', { screens: [{ slug: 'orders', label: 'S-02 注文' }] });
    expect(screen).toMatchObject({ slug: '/orders', imageUrl: '/api/screen-images/i/file', figmaUrl: null, hasScreenshot: true });
    expect(screen.images.map((i: { id: string; url: string | null }) => [i.id, i.url])).toEqual([
      ['i', '/api/screen-images/i/file'],
      ['a', '/api/page-screenshots/a/file'],
    ]);
  });
});
