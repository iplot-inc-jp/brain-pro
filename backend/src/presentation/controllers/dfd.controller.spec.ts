// DFD を1プロジェクトに何枚でも作れること。全体の図（同期する1枚）と追加の図（手描き）を取り違えないこと。
import {
  AddDfdFlowUseCase, AddDfdNodeUseCase, CreateExtraDfdUseCase, DeleteDfdDiagramUseCase, DeleteDfdFlowUseCase,
  DeleteDfdNodeUseCase, GenerateFlowDfdUseCase, GenerateProjectDfdUseCase, GetDfdDiagramUseCase, GetFlowDfdUseCase,
  GetProjectDfdUseCase, ListDfdDiagramsUseCase, SaveDfdPositionsUseCase, UpdateDfdDiagramUseCase, UpdateDfdFlowUseCase,
  UpdateDfdNodeUseCase,
} from '../../application';
import {
  BUSINESS_FLOW_REPOSITORY, DATA_OBJECT_REPOSITORY, DFD_REPOSITORY, ORGANIZATION_REPOSITORY, PROJECT_REPOSITORY,
} from '../../domain';
import { DiagramCleanupService } from '../../infrastructure/knowledge/diagram-cleanup.service';
import {
  DataObjectRepositoryImpl, DfdRepositoryImpl, OrganizationRepositoryImpl, PrismaBusinessFlowRepository, ProjectRepositoryImpl,
} from '../../infrastructure';
import { FakePrisma } from '../../infrastructure/services/fake-prisma.for-spec';
import { DfdController } from './dfd.controller';
import { EDITOR, OTHER_PJ, OUTSIDER, PJ, VIEWER, TestApi, seedPeople, startApi, uid } from './http-app.for-spec';

const LEGACY_INDEX =
  'CREATE UNIQUE INDEX IF NOT EXISTS "dfd_diagrams_project_l1_unique" ON "dfd_diagrams" ("project_id") WHERE "flow_id" IS NULL';
const FLOW = uid(20);

let api: TestApi;
let db: FakePrisma;

beforeEach(async () => {
  db = new FakePrisma();
  seedPeople(db);
  db.seed('businessFlow',
    { id: FLOW, projectId: PJ, name: '受注' },
    { id: uid(21), projectId: PJ, name: '出荷' });
  db.seed('dataObject', { id: uid(30), projectId: PJ, name: '在庫' });
  api = await startApi(db, [DfdController], [
    ListDfdDiagramsUseCase, CreateExtraDfdUseCase, GetDfdDiagramUseCase, UpdateDfdDiagramUseCase, DeleteDfdDiagramUseCase,
    GetFlowDfdUseCase, GenerateFlowDfdUseCase, GetProjectDfdUseCase, GenerateProjectDfdUseCase,
    AddDfdNodeUseCase, UpdateDfdNodeUseCase, DeleteDfdNodeUseCase, AddDfdFlowUseCase, UpdateDfdFlowUseCase,
    DeleteDfdFlowUseCase, SaveDfdPositionsUseCase, DiagramCleanupService,
    { provide: DFD_REPOSITORY, useClass: DfdRepositoryImpl },
    { provide: DATA_OBJECT_REPOSITORY, useClass: DataObjectRepositoryImpl },
    { provide: BUSINESS_FLOW_REPOSITORY, useClass: PrismaBusinessFlowRepository },
    { provide: PROJECT_REPOSITORY, useClass: ProjectRepositoryImpl },
    { provide: ORGANIZATION_REPOSITORY, useClass: OrganizationRepositoryImpl },
  ]);
});
afterEach(() => api.app.close());

const list = async (user = EDITOR) => (await api.call(user, 'GET', `projects/${PJ}/dfd-diagrams`)).body;
const add = (body: unknown, user = EDITOR) => api.call(user, 'POST', `projects/${PJ}/dfd-diagrams`, body);

describe('図の一覧', () => {
  it('何も作らずに、全体の図・追加の図・業務フローの図の順で返す', async () => {
    expect(await list()).toEqual([]);
    expect(db.rows('dfdDiagram')).toEqual([]);

    await api.call(EDITOR, 'GET', `business-flows/${FLOW}/dfd`);
    const second = (await add({ title: '出荷まわり' })).body;
    const first = (await add({ title: '受注まわり' })).body;
    await api.call(EDITOR, 'PATCH', `dfd-diagrams/${first.id}`, { order: 0 });
    await api.call(EDITOR, 'PATCH', `dfd-diagrams/${second.id}`, { order: 1 });
    await api.call(EDITOR, 'POST', `projects/${PJ}/dfd`);

    const rows = await list(VIEWER);
    expect(rows.map((r: any) => [r.kind, r.title, r.flowId, r.flowName, r.nodeCount, r.order])).toEqual([
      ['MAIN', 'A案件', null, null, 2, 0],
      ['EXTRA', '受注まわり', null, null, 0, 0],
      ['EXTRA', '出荷まわり', null, null, 0, 1],
      ['FLOW', '受注', FLOW, '受注', 0, 0],
    ]);
    expect(rows[0]).toMatchObject({ id: expect.any(String), projectId: PJ, updatedAt: expect.stringMatching(/Z$/) });
  });

  it('他の会社の人には見えない', async () => {
    expect((await api.call(OUTSIDER, 'GET', `projects/${PJ}/dfd-diagrams`)).status).toBe(403);
  });
});

describe('追加の図', () => {
  it('前の版が作った「1枚だけ」の索引が残っていても、何枚でも作れる', async () => {
    await api.call(EDITOR, 'GET', `projects/${PJ}/dfd`);
    await db.$executeRawUnsafe(LEGACY_INDEX);

    const a = await add({ title: '  受注まわり  ' });
    expect([a.status, a.body.kind, a.body.title, a.body.flowId, a.body.nodes, a.body.flows]).toEqual([
      201, 'EXTRA', '受注まわり', null, [], [],
    ]);
    expect((await add({ title: '出荷まわり' })).status).toBe(201);
    expect(db.indexNames()).not.toContain('dfd_diagrams_project_l1_unique');
    expect((await list()).map((r: any) => r.kind)).toEqual(['MAIN', 'EXTRA', 'EXTRA']);
  });

  it('全体の図より先に作っても、全体の図は別に作られる', async () => {
    const extra = (await add({ title: '下書き' })).body;
    await db.$executeRawUnsafe(LEGACY_INDEX);
    const main = await api.call(EDITOR, 'GET', `projects/${PJ}/dfd`);
    expect([main.status, main.body.kind, main.body.title]).toEqual([200, 'MAIN', 'A案件']);
    expect(main.body.id).not.toBe(extra.id);
    expect((await api.call(EDITOR, 'GET', `projects/${PJ}/dfd`)).body.id).toBe(main.body.id);
  });

  it('業務フローとの同期は、全体の図だけを変える', async () => {
    const extra = (await add({ title: '手描き' })).body;
    const node = (await api.call(EDITOR, 'POST', `dfd-diagrams/${extra.id}/nodes`, { kind: 'FUNCTION', label: '手描き' })).body;
    const main = (await api.call(EDITOR, 'POST', `projects/${PJ}/dfd`)).body;
    expect(main.nodes.map((n: any) => n.label)).toEqual(['出荷', '受注']);
    const after = (await api.call(VIEWER, 'GET', `dfd-diagrams/${extra.id}`)).body;
    expect(after).toMatchObject({ id: extra.id, kind: 'EXTRA', title: '手描き', nodes: [{ id: node.id }] });
  });

  it('ほかの図を写して作ると、ノード・矢印・付箋・画像が別のものとして入る', async () => {
    const main = (await api.call(EDITOR, 'POST', `projects/${PJ}/dfd`)).body;
    const [a, b] = main.nodes;
    const at = `dfd-diagrams/${main.id}`;
    await api.call(EDITOR, 'POST', `${at}/flows`, { sourceNodeId: a.id, targetNodeId: b.id, dataItem: '受注票', labelT: 0.3 });
    await api.call(EDITOR, 'POST', `${at}/nodes`, { kind: 'DATA_STORE', label: '在庫', dataObjectId: uid(30), positionX: 9 });
    await api.call(EDITOR, 'POST', `${at}/annotations`, { text: '要確認', color: '#fff' });
    db.seed('attachment', { id: uid(70), projectId: PJ, filename: 'a.png', mimeType: 'image/png', url: 'x' });
    db.seed('diagramElement', { projectId: PJ, diagramKind: 'DFD', diagramId: main.id, attachmentId: uid(70), positionX: 5 });

    const copy = (await add({ title: '写し', copyFromId: main.id })).body;
    expect(copy.kind).toBe('EXTRA');
    expect(copy.nodes.map((n: any) => [n.label, n.refFlowId, n.positionX])).toEqual([
      ['出荷', uid(21), 320], ['受注', FLOW, 320], ['在庫', null, 9],
    ]);
    expect(copy.nodes[2].dataObjectId).toBe(uid(30));
    const mine = new Set(copy.nodes.map((n: any) => n.id));
    expect(copy.flows).toMatchObject([{ sourceNodeId: copy.nodes[0].id, targetNodeId: copy.nodes[1].id, dataItem: '受注票', labelT: 0.3 }]);
    expect(main.nodes.some((n: any) => mine.has(n.id))).toBe(false);
    const notes = (await api.call(EDITOR, 'GET', `dfd-diagrams/${copy.id}/annotations`)).body;
    expect(notes).toMatchObject([{ text: '要確認', color: '#fff' }]);
    expect(db.rows('diagramElement').map((e) => [e.diagramId, e.attachmentId, e.positionX])).toEqual([
      [main.id, uid(70), 5], [copy.id, uid(70), 5],
    ]);
  });

  it('写しの元が別のプロジェクト・存在しない図なら 404 で、何も作らない', async () => {
    db.seed('dfdDiagram', { id: uid(80), projectId: OTHER_PJ, flowId: null });
    for (const copyFromId of [uid(80), uid(81)]) {
      const res = await add({ title: '写し', copyFromId });
      expect([res.status, res.body.message]).toEqual([404, expect.stringContaining('DFDが見つかりません')]);
    }
    expect(db.rows('dfdDiagram')).toHaveLength(1);
  });

  it('題名が空・長すぎるものは日本語で断る。閲覧だけの人は作れない', async () => {
    for (const title of ['', '   ', 'あ'.repeat(201), undefined]) {
      const res = await add({ title });
      expect(res.status).toBe(400);
      expect([res.body.message].flat().join()).toMatch(/題名/);
    }
    expect((await add({ title: 'x' }, VIEWER)).status).toBe(403);
    expect(db.rows('dfdDiagram')).toEqual([]);
  });
});

describe('図1枚の取得・変更・削除', () => {
  it('題名と並び順を変えられる。閲覧だけの人は変えられない', async () => {
    const { id } = (await add({ title: '前' })).body;
    const res = await api.call(EDITOR, 'PATCH', `dfd-diagrams/${id}`, { title: ' 後 ', order: 3 });
    expect([res.status, res.body.title, res.body.kind]).toEqual([200, '後', 'EXTRA']);
    expect(db.row('dfdDiagram', id)).toMatchObject({ title: '後', order: 3, isExtra: true });
    expect((await api.call(EDITOR, 'PATCH', `dfd-diagrams/${id}`, { title: ' ' })).status).toBe(400);
    expect((await api.call(VIEWER, 'PATCH', `dfd-diagrams/${id}`, { title: 'x' })).status).toBe(403);
    expect((await api.call(VIEWER, 'DELETE', `dfd-diagrams/${id}`)).status).toBe(403);
    expect((await api.call(OUTSIDER, 'GET', `dfd-diagrams/${id}`)).status).toBe(403);
    expect((await api.call(EDITOR, 'GET', `dfd-diagrams/${uid(99)}`)).status).toBe(404);
  });

  it('追加の図を消すと、共有リンク・画像・ノードの添付も残らない', async () => {
    const keep = (await add({ title: '残す' })).body;
    const gone = (await add({ title: '消す' })).body;
    db.seed('attachment', { id: uid(70), projectId: PJ, filename: 'a.png', mimeType: 'image/png', url: 'x' });
    db.seed('knowledgeNode', { id: 'k', projectId: PJ, type: 'ENTITY', label: 'k', normalizedLabel: 'k' });
    for (const d of [keep, gone]) {
      const n = (await api.call(EDITOR, 'POST', `dfd-diagrams/${d.id}/nodes`, { kind: 'FUNCTION', label: 'n' })).body;
      db.seed('shareLink', { projectId: PJ, kind: 'DFD', targetId: d.id, token: d.id });
      db.seed('diagramElement', { projectId: PJ, diagramKind: 'DFD', diagramId: d.id });
      db.seed('nodeAttachment', { projectId: PJ, nodeKind: 'DFD_NODE', nodeId: n.id, attachmentId: uid(70) });
      db.seed('knowledgeNodeLink', { projectId: PJ, knowledgeNodeId: 'k', diagramKind: 'DFD', diagramNodeId: n.id });
    }
    expect((await api.call(EDITOR, 'DELETE', `dfd-diagrams/${gone.id}`)).status).toBe(204);
    expect(db.rows('dfdDiagram').map((d) => d.id)).toEqual([keep.id]);
    expect(db.rows('shareLink').map((l) => l.targetId)).toEqual([keep.id]);
    expect(db.rows('diagramElement').map((e) => e.diagramId)).toEqual([keep.id]);
    for (const model of ['dfdNode', 'nodeAttachment', 'knowledgeNodeLink', 'attachment']) {
      expect([model, db.rows(model).length]).toEqual([model, 1]);
    }
  });

  it('全体の図と業務フローの図は消せない', async () => {
    const main = (await api.call(EDITOR, 'GET', `projects/${PJ}/dfd`)).body;
    const flow = (await api.call(EDITOR, 'POST', `business-flows/${FLOW}/dfd`)).body;
    expect([main.kind, flow.kind]).toEqual(['MAIN', 'FLOW']);
    for (const { id } of [main, flow]) {
      const res = await api.call(EDITOR, 'DELETE', `dfd-diagrams/${id}`);
      expect([res.status, res.body.message]).toEqual([400, expect.stringContaining('削除できるのは、追加した図だけです')]);
    }
    expect(db.rows('dfdDiagram')).toHaveLength(2);
  });
});
