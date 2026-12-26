import { BadRequestException, NotFoundException } from '@nestjs/common';
import { EntityJsonService } from './entity-json.service';
import { FakePrisma } from './fake-prisma.for-spec';

function setup() {
  const db = new FakePrisma();
  db.seed('organization', { id: 'o', name: 'o', slug: 'o' });
  db.seed(
    'project',
    { id: 'p', organizationId: 'o', name: 'p', slug: 'p' },
    { id: 'q', organizationId: 'o', name: 'q', slug: 'q' },
  );
  db.seed('role', { id: 'r', projectId: 'p', name: '営業' });
  db.seed(
    'businessFlow',
    { id: 'f', projectId: 'p', name: '受注' },
    { id: 'child', projectId: 'p', name: '詳細' },
    { id: 'other', projectId: 'q', name: '別プロジェクト' },
  );
  db.seed(
    'flowNode',
    { id: 'n1', flowId: 'f', label: '受付', description: '電話で受ける', positionX: 0, positionY: 0, roleId: 'r', childFlowId: 'child' },
    { id: 'n2', flowId: 'f', label: '登録', positionX: 200, positionY: 0 },
    { id: 'nx', flowId: 'other', label: '別', positionX: 0, positionY: 0 },
  );
  db.seed('flowEdge', { id: 'e1', flowId: 'f', sourceNodeId: 'n1', targetNodeId: 'n2', label: '注文' });
  db.seed('flowNodeScreen', { id: 's1', nodeId: 'n1', slug: '/orders', label: '受注一覧' });
  db.seed('interfaceDefinition', { id: 'if1', flowEdgeId: 'e1', name: 'IF' });
  db.seed('table', { id: 't', projectId: 'p', name: 'orders' });
  db.seed('column', { id: 'c', tableId: 't', name: 'id' });
  db.seed('crudMapping', { id: 'm', columnId: 'c', roleId: 'r', operation: 'CREATE', flowId: 'f', flowNodeId: 'n1' });
  db.seed('dfdDiagram', { id: 'l2', projectId: 'p', flowId: 'f' }, { id: 'l1', projectId: 'p', flowId: null });
  db.seed(
    'dfdNode',
    { id: 'd1', diagramId: 'l2', kind: 'FUNCTION', label: '受付', refNodeId: 'n1' },
    { id: 'd2', diagramId: 'l2', kind: 'FUNCTION', label: '登録', refNodeId: 'n2' },
    { id: 'd3', diagramId: 'l2', kind: 'FUNCTION', label: '手描き' },
  );
  db.seed('issueTree', { id: 'tr', projectId: 'p', name: 'tree', type: 'WHY' });
  db.seed(
    'issueNode',
    { id: 'i1', treeId: 'tr', label: '課題', kind: 'ISSUE' },
    { id: 'i2', treeId: 'tr', label: '原因', kind: 'CAUSE', parentId: 'i1', depth: 1 },
  );
  db.seed('task', { id: 'task', projectId: 'p', title: '対応', issueNodeId: 'i2' });
  return { db, svc: new EntityJsonService(db as any) };
}
const viaJson = <T>(v: T): T => JSON.parse(JSON.stringify(v));

describe('業務フローの JSON', () => {
  it('説明と画面の紐づけを含めて取得する', async () => {
    const { svc } = setup();
    const { bundle } = (await svc.getFlowBundle('f'))!;
    expect(bundle.nodes[0]).toMatchObject({
      description: '電話で受ける',
      screens: [{ slug: '/orders', label: '受注一覧' }],
    });
  });

  it('取得したまま書き戻しても、ノードと矢印に付いたデータが消えない', async () => {
    const { db, svc } = setup();
    const { bundle } = (await svc.getFlowBundle('f'))!;
    const res = await svc.replaceFlowFromBundle('f', viaJson(bundle));
    expect(res.warnings).toEqual([]);
    expect(db.row('crudMapping', 'm')!.flowNodeId).toBe('n1');
    expect(db.rows('interfaceDefinition')).toHaveLength(1);
    expect(db.rows('flowNodeScreen')).toMatchObject([{ nodeId: 'n1', slug: '/orders', label: '受注一覧' }]);
    expect(db.row('flowNode', 'n1')).toMatchObject({ description: '電話で受ける', childFlowId: 'child', roleId: 'r' });
    expect(db.rows('dfdNode').map((n) => [n.id, n.refNodeId])).toEqual([['d1', 'n1'], ['d2', 'n2'], ['d3', null]]);
  });

  it('説明・画面・矢印の localId を持たない古い JSON では、説明と画面をそのまま残す', async () => {
    const { db, svc } = setup();
    const bundle = viaJson((await svc.getFlowBundle('f'))!.bundle);
    for (const n of bundle.nodes) {
      delete n.description;
      delete n.screens;
    }
    for (const e of bundle.edges) delete e.localId;
    await svc.replaceFlowFromBundle('f', bundle);
    expect(db.row('flowNode', 'n1')!.description).toBe('電話で受ける');
    expect(db.rows('flowNodeScreen')).toHaveLength(1);
    expect(db.rows('flowEdge')).toHaveLength(1);
  });

  it('外したノードは、それを元に自動生成した DFD ノードごと消える（手描きは残る）', async () => {
    const { db, svc } = setup();
    const bundle = viaJson((await svc.getFlowBundle('f'))!.bundle);
    bundle.nodes = bundle.nodes.slice(1);
    bundle.nodes.push({ localId: 'new', label: '確認', screens: [{ slug: 'check/' }] });
    await svc.replaceFlowFromBundle('f', bundle);
    expect(db.rows('dfdNode').map((n) => n.id)).toEqual(['d2', 'd3']);
    const added = db.rows('flowNode').find((n) => n.label === '確認')!;
    expect(added.id).not.toBe('new');
    expect(db.rows('flowNodeScreen')).toMatchObject([{ nodeId: added.id, slug: '/check' }]);
  });

  it('別プロジェクト・存在しない・重複した子フローは外して知らせる', async () => {
    const { db, svc } = setup();
    const bundle = viaJson((await svc.getFlowBundle('f'))!.bundle);
    bundle.nodes[1].childFlowId = 'child'; // n1 と重複
    bundle.nodes.push({ localId: 'a', label: 'A', childFlowId: 'other' });
    bundle.nodes.push({ localId: 'b', label: 'B', childFlowId: 'gone' });
    const res = await svc.replaceFlowFromBundle('f', bundle);
    expect(db.rows('flowNode').filter((n) => n.childFlowId).map((n) => n.id)).toEqual(['n1']);
    expect(res.warnings).toHaveLength(3);
  });

  it('子フローをノード間で付け替えられる', async () => {
    const { db, svc } = setup();
    const bundle = viaJson((await svc.getFlowBundle('f'))!.bundle);
    bundle.nodes[0].childFlowId = null;
    bundle.nodes[1].childFlowId = 'child';
    bundle.nodes.reverse();
    await svc.replaceFlowFromBundle('f', bundle);
    expect(db.row('flowNode', 'n2')!.childFlowId).toBe('child');
  });

  it('別のフローのノード id を localId に使っても、そのフローを書き換えない', async () => {
    const { db, svc } = setup();
    const bundle = viaJson((await svc.getFlowBundle('f'))!.bundle);
    bundle.nodes.push({ localId: 'nx', label: '上書き' });
    await svc.replaceFlowFromBundle('f', bundle);
    expect(db.row('flowNode', 'nx')).toMatchObject({ flowId: 'other', label: '別' });
  });
});

describe('DFD の JSON', () => {
  it('このプロジェクトに無い参照は外して取り込む', async () => {
    const { db, svc } = setup();
    const node = (localId: string, ref: object) => ({ localId, kind: 'FUNCTION' as const, label: localId, ...ref });
    const res = await svc.replaceDfdFromBundle('p', null, {
      version: 1, level: 1, flows: [],
      nodes: [
        node('ok', { refFlowId: 'f' }),
        node('gone', { refFlowId: 'deleted-flow' }),
        node('foreign', { refFlowId: 'other' }),
        node('foreign-node', { refNodeId: 'nx' }),
      ],
    });
    const refs = db.rows('dfdNode').filter((n) => n.diagramId === 'l1').map((n) => [n.label, n.refFlowId, n.refNodeId]);
    expect(refs).toEqual([['ok', 'f', null], ['gone', null, null], ['foreign', null, null], ['foreign-node', null, null]]);
    expect(res.warnings).toHaveLength(1);
  });

  it('書き戻してもノードの id が変わらない', async () => {
    const { db, svc } = setup();
    const { bundle } = await svc.getDfdBundle('p', 'f');
    await svc.replaceDfdFromBundle('p', 'f', viaJson(bundle));
    expect(db.rows('dfdNode').map((n) => n.id)).toEqual(['d1', 'd2', 'd3']);
  });

  it('プロジェクトの DFD は全体の図だけを指し、追加の図は図の id で出し入れする', async () => {
    const { db, svc } = setup();
    db.seed('dfdDiagram', { id: 'x', projectId: 'p', isExtra: true, title: '追加', createdAt: new Date(0) });
    db.seed('dfdNode', { id: 'xn', diagramId: 'x', kind: 'FUNCTION', label: '手描き' });

    const main = (await svc.getDfdBundle('p', null)).bundle;
    expect([main.diagramId, main.kind, main.nodes]).toEqual(['l1', 'MAIN', []]);
    await svc.replaceDfdFromBundle('p', null, { ...viaJson(main), title: '全体' });
    expect(db.row('dfdDiagram', 'x')).toMatchObject({ title: '追加' });

    const extra = await svc.getDfdBundleById('x');
    expect(extra).toMatchObject({ projectId: 'p', bundle: { diagramId: 'x', kind: 'EXTRA', level: 1, flowId: null } });
    const edited = viaJson(extra!.bundle);
    edited.nodes.push({ localId: 'new', kind: 'EXTERNAL_ENTITY', label: '顧客' });
    await svc.replaceDfdById('x', edited);
    expect(db.rows('dfdNode').filter((n) => n.diagramId === 'x').map((n) => n.label)).toEqual(['手描き', '顧客']);
    expect(db.row('dfdDiagram', 'l1')).toMatchObject({ title: '全体' });
    expect(await svc.getDfdBundleById('none')).toBeNull();
  });

  it('追加の図しか無いプロジェクトでも、全体の図を作って書き込める（前の版の索引が残っていても）', async () => {
    const { db, svc } = setup();
    db.seed('dfdDiagram', { id: 'x', projectId: 'q', isExtra: true, title: '追加' });
    await db.$executeRawUnsafe(
      'CREATE UNIQUE INDEX IF NOT EXISTS "dfd_diagrams_project_l1_unique" ON "dfd_diagrams" ("project_id") WHERE "flow_id" IS NULL',
    );
    const { diagramId } = await svc.replaceDfdFromBundle('q', null, { version: 1, level: 1, title: '全体', nodes: [], flows: [] });
    expect(db.rows('dfdDiagram').filter((d) => d.projectId === 'q').map((d) => [d.id, d.isExtra, d.title])).toEqual([
      ['x', true, '追加'], [diagramId, false, '全体'],
    ]);
  });
});

describe('イシューツリーの JSON', () => {
  it('書き戻してもタスクとの紐づけが残る', async () => {
    const { db, svc } = setup();
    const { bundle } = (await svc.getIssueTreeBundle('tr'))!;
    const next = viaJson(bundle);
    next.nodes[1].parentLocalId = null; // 親を外して
    next.nodes = [next.nodes[1]]; // 親ノードごと消す
    await svc.replaceIssueTreeFromBundle('tr', next);
    expect(db.rows('issueNode')).toMatchObject([{ id: 'i2', parentId: null, depth: 0 }]);
    expect(db.row('task', 'task')!.issueNodeId).toBe('i2');
  });
});

describe('入力エラー', () => {
  it('版の違いは 400、対象が無ければ 404', async () => {
    const { svc } = setup();
    await expect(svc.replaceFlowFromBundle('f', { version: 9 } as any)).rejects.toBeInstanceOf(BadRequestException);
    await expect(svc.replaceFlowFromBundle('f', { version: 1, flow: { name: 'x' }, nodes: 'x' } as any)).rejects.toBeInstanceOf(BadRequestException);
    await expect(svc.replaceFlowFromBundle('zz', { version: 1, flow: { name: '' }, nodes: [], edges: [] })).rejects.toBeInstanceOf(NotFoundException);
    await expect(svc.replaceIssueTreeFromBundle('zz', { version: 1, tree: { name: '' }, nodes: [] })).rejects.toBeInstanceOf(NotFoundException);
  });
});
