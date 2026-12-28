import { DataObject } from '../../../domain';
import { ImportMermaidUseCase } from './import-mermaid.use-case';

jest.mock('./data-object-authz', () => ({ authorizeProject: jest.fn(async () => undefined) }));
jest.mock('./data-object.output', () => ({ toObjectGraphOutput: (graph: { entries: { object: DataObject }[] }) => ({ objects: graph.entries.map((e) => e.object.name) }) }));

const parsed = {
  objects: [{ name: '受注' }, { name: '旧伝票' }],
  relations: [{ source: '受注', target: '旧伝票' }],
};

function setup(live: string[]) {
  const objects = new Map<string, DataObject>();
  const make = (name: string) => objects.set(name, DataObject.create({ projectId: 'p', name } as never, `id-${name}`)).get(name)!;
  live.forEach(make);
  const repo = {
    nextOrder: async () => 0,
    findObjectGraph: async () => ({ entries: Array.from(objects.values(), (object) => ({ object })) }),
    getOrCreateByName: jest.fn(async (_: string, name: string) => (objects.has(name) ? { object: objects.get(name)!, created: false } : { object: make(name), created: true })),
    save: async () => undefined, generateId: () => 'r1', findRelationByEndpoints: async () => null, saveRelation: jest.fn(async () => undefined),
  };
  const claude = { generateObjectMapFromText: jest.fn(async (..._args: unknown[]) => parsed) };
  const prisma = { dataObject: { findMany: async () => [{ id: 'o1~deleted', name: '旧伝票~deleted:o1', isDeleted: true, deletedAt: new Date('2026-12-20T01:00:00Z'), deletedById: 'u9' }] } };
  const useCase = new ImportMermaidUseCase(repo as never, {} as never, {} as never, claude as never, { resolveForProject: async () => 'k' } as never, {} as never, prisma as never);
  return { repo, claude, run: () => useCase.execute({ userId: 'u', principal: { id: 'u' } as never, projectId: 'p', description: '受注を管理する' }) };
}

describe('ImportMermaidUseCase', () => {
  it('人が削除したオブジェクトは作り直さず、削除済みとして返す。AI にも伝える', async () => {
    const { run, repo, claude } = setup([]);
    const result = await run();
    expect(result).toMatchObject({ objects: ['受注'], known: [{ id: 'o1', name: '旧伝票', state: 'DELETED' }] });
    expect(repo.saveRelation).not.toHaveBeenCalled();
    expect(claude.generateObjectMapFromText.mock.calls[0][1]).toContain('旧伝票');
  });

  it('同じ名前で作り直してあれば、そこへつなぐ', async () => {
    const { run, repo } = setup(['旧伝票']);
    expect(await run()).toMatchObject({ known: [] });
    expect(repo.saveRelation).toHaveBeenCalledTimes(1);
  });
});
