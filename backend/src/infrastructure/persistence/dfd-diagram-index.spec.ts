import { DfdDiagram } from '../../domain';
import { FakePrisma } from '../services/fake-prisma.for-spec';
import { DfdRepositoryImpl } from './repositories/dfd.repository.impl';

const LEGACY =
  'CREATE UNIQUE INDEX IF NOT EXISTS "dfd_diagrams_project_l1_unique" ON "dfd_diagrams" ("project_id") WHERE "flow_id" IS NULL';

function setup() {
  const db = new FakePrisma();
  db.seed('organization', { id: 'o', name: 'o', slug: 'o' });
  db.seed('project', { id: 'p', organizationId: 'o', name: 'p', slug: 'p' }, { id: 'q', organizationId: 'o', name: 'q', slug: 'q' });
  return { db, repo: new DfdRepositoryImpl(db as any) };
}
const main = (id: string, projectId = 'p') => DfdDiagram.create({ projectId, title: id }, id);
const extra = (id: string, projectId = 'p') => DfdDiagram.create({ projectId, title: id, isExtra: true }, id);

describe('全体の DFD は1枚だけ、追加の DFD は何枚でも', () => {
  it('消した直後に前の版が索引を作り直しても、追加の図を作れる', async () => {
    const { db, repo } = setup();
    await repo.findOrCreateMainDiagram(main('m'));
    const create = db.dfdDiagram.create;
    let raced = false;
    db.dfdDiagram.create = async (args: any) => {
      if (!raced) {
        raced = true;
        await db.$executeRawUnsafe(LEGACY);
      }
      return create(args);
    };
    await repo.createExtraDiagram(extra('e'));
    expect(db.rows('dfdDiagram').map((d) => [d.id, d.isExtra])).toEqual([['m', false], ['e', true]]);
  });

  it('同時に開かれても全体の図は1枚で、あとの人は先にできた図を受け取る', async () => {
    const { db, repo } = setup();
    const find = db.dfdDiagram.findFirst;
    let first = true;
    // 1回目の「まだ無い」の確認と作成の間に、別のリクエストが作った状態
    db.dfdDiagram.findFirst = async (args: any) => {
      const found = await find(args);
      if (first) {
        first = false;
        await new DfdRepositoryImpl(db as any).findOrCreateMainDiagram(main('winner'));
        return null;
      }
      return found;
    };
    expect((await repo.findOrCreateMainDiagram(main('late'))).diagram.id).toBe('winner');
    expect(db.rows('dfdDiagram')).toHaveLength(1);
  });

  it('全体の図が2枚ある古いプロジェクトがあっても、ほかのプロジェクトの図は開ける', async () => {
    const { db, repo } = setup();
    db.seed('dfdDiagram', { id: 'x1', projectId: 'q', createdAt: new Date(1) }, { id: 'x2', projectId: 'q', createdAt: new Date(2) });
    expect((await repo.findOrCreateMainDiagram(main('m'))).diagram.id).toBe('m');
    expect((await repo.findOrCreateMainDiagram(main('m2', 'q'))).diagram.id).toBe('x1');
  });

  it('全体の図を探すとき、追加の図は対象にしない', async () => {
    const { repo } = setup();
    await repo.createExtraDiagram(extra('e'));
    expect(await repo.findGraphByProjectFlow('p', null)).toBeNull();
  });
});
