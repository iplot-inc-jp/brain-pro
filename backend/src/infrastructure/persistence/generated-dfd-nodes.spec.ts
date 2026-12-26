import { FakePrisma } from '../services/fake-prisma.for-spec';
import { PrismaBusinessFlowRepository } from './repositories/business-flow.repository.impl';
import { PrismaFlowNodeRepository } from './repositories/flow-node.repository.impl';

function setup() {
  const db = new FakePrisma();
  db.seed('organization', { id: 'o', name: 'o', slug: 'o' });
  db.seed('project', { id: 'p', organizationId: 'o', name: 'p', slug: 'p' });
  db.seed(
    'businessFlow',
    { id: 'f1', projectId: 'p', name: '受注' },
    { id: 'f2', projectId: 'p', name: '受注の詳細', parentId: 'f1' },
    { id: 'f3', projectId: 'p', name: '出荷' },
  );
  db.seed(
    'flowNode',
    { id: 'n1', flowId: 'f1', label: '受付', positionX: 0, positionY: 0 },
    { id: 'n2', flowId: 'f1', label: '登録', positionX: 0, positionY: 0 },
  );
  db.seed('dfdDiagram', { id: 'l1', projectId: 'p', flowId: null }, { id: 'l2', projectId: 'p', flowId: 'f1' });
  db.seed(
    'dfdNode',
    { id: 'd-f1', diagramId: 'l1', kind: 'FUNCTION', label: '受注', refFlowId: 'f1' },
    { id: 'd-f2', diagramId: 'l1', kind: 'FUNCTION', label: '受注の詳細', refFlowId: 'f2' },
    { id: 'd-f3', diagramId: 'l1', kind: 'FUNCTION', label: '出荷', refFlowId: 'f3' },
    { id: 'd-hand', diagramId: 'l1', kind: 'FUNCTION', label: '手描き' },
    { id: 'd-ext', diagramId: 'l1', kind: 'EXTERNAL_ENTITY', label: '顧客' },
    { id: 'd-n1', diagramId: 'l2', kind: 'FUNCTION', label: '受付', refNodeId: 'n1' },
    { id: 'd-n2', diagramId: 'l2', kind: 'FUNCTION', label: '登録', refNodeId: 'n2' },
    { id: 'd-hand2', diagramId: 'l2', kind: 'FUNCTION', label: '手描き' },
  );
  db.seed('attachment', { id: 'a', projectId: 'p', filename: 'x', mimeType: 'x', url: 'x' });
  db.seed('nodeAttachment', { id: 'na', projectId: 'p', nodeKind: 'DFD_NODE', nodeId: 'd-n1', attachmentId: 'a' });
  return db;
}
const ids = (db: FakePrisma) => db.rows('dfdNode').map((n) => n.id);

describe('自動生成した DFD ノードの後始末', () => {
  it('業務フローを消すと、そのフローと子フローの機能ノードだけが消える', async () => {
    const db = setup();
    await new PrismaBusinessFlowRepository(db as any).delete('f1');
    expect(ids(db)).toEqual(['d-f3', 'd-hand', 'd-ext']);
  });

  it('ノードを消すと、そのノードの機能ノードだけが消える', async () => {
    const db = setup();
    await new PrismaFlowNodeRepository(db as any).delete('n1');
    expect(ids(db)).toEqual(['d-f1', 'd-f2', 'd-f3', 'd-hand', 'd-ext', 'd-n2', 'd-hand2']);
    expect(db.rows('nodeAttachment')).toEqual([]);
  });

  it('追加の図は手で描く図なので、写したノードも消さずに参照だけ外す', async () => {
    const db = setup();
    db.seed('dfdDiagram', { id: 'x', projectId: 'p', flowId: null, isExtra: true });
    db.seed('dfdNode', { id: 'x-f1', diagramId: 'x', kind: 'FUNCTION', label: '受注', refFlowId: 'f1' });
    await new PrismaBusinessFlowRepository(db as any).delete('f1');
    expect(ids(db)).toEqual(['d-f3', 'd-hand', 'd-ext', 'x-f1']);
    expect(db.row('dfdNode', 'x-f1')).toMatchObject({ refFlowId: null });
  });
});
