import { FakePrisma } from '../../services/fake-prisma.for-spec';
import { DataObjectRepositoryImpl } from './data-object.repository.impl';

describe('DFD からオブジェクトを取り込む元のデータストア', () => {
  it('全体の図と追加の図のものを対象にし、業務フローの図は含めない', async () => {
    const db = new FakePrisma();
    db.seed('organization', { id: 'o', name: 'o', slug: 'o' });
    db.seed('project', { id: 'p', organizationId: 'o', name: 'p', slug: 'p' });
    db.seed('businessFlow', { id: 'f', projectId: 'p', name: 'f' });
    db.seed('dfdDiagram',
      { id: 'main', projectId: 'p' },
      { id: 'extra', projectId: 'p', isExtra: true },
      { id: 'flow', projectId: 'p', flowId: 'f' });
    for (const diagramId of ['main', 'extra', 'flow']) {
      db.seed('dfdNode', { id: `s-${diagramId}`, diagramId, kind: 'DATA_STORE', label: diagramId });
    }
    const nodes = await new DataObjectRepositoryImpl(db as any).findProjectDataStoreNodes('p');
    expect(nodes.map((n) => n.id)).toEqual(['s-main', 's-extra']);
  });
});
