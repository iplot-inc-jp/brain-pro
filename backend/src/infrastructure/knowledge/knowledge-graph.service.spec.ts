import { KnowledgeGraphService, snippetOf } from './knowledge-graph.service';

/** 使う操作だけの、小さなデータベース。 */
function fakeDb(seed: { nodes?: any[]; mentions?: any[]; relations?: any[]; docs?: any[] } = {}) {
  const t = { nodes: seed.nodes ?? [], mentions: seed.mentions ?? [], relations: seed.relations ?? [], docs: seed.docs ?? [] };
  let n = 0;
  const prisma: any = {
    knowledgeDocument: {
      findFirst: jest.fn(async ({ where }: any) => t.docs.find((d) => d.id === where.id && d.projectId === where.projectId) ?? null),
      findMany: jest.fn(async () => t.docs),
      update: jest.fn(async ({ where, data }: any) => Object.assign(t.docs.find((d) => d.id === where.id), data)),
    },
    knowledgeNode: {
      findMany: jest.fn(async ({ where }: any) => t.nodes.filter((x) => !!x.isDeleted === !!where.isDeleted && (!where.normalizedLabel || where.normalizedLabel.in.includes(x.normalizedLabel)))),
      upsert: jest.fn(async ({ create }: any) => {
        const node = { id: `n${++n}`, ...create };
        t.nodes.push(node);
        return node;
      }),
      update: jest.fn(async ({ where, data }: any) => Object.assign(t.nodes.find((x) => x.id === where.id), data)),
    },
    knowledgeMention: {
      findMany: jest.fn(async ({ where }: any) => t.mentions.filter((m) => m.documentId === where.documentId)),
      deleteMany: jest.fn(async ({ where }: any) => void (t.mentions = t.mentions.filter((m) => m.documentId !== where.documentId))),
      createMany: jest.fn(async ({ data }: any) => void t.mentions.push(...data)),
      count: jest.fn(async ({ where }: any) => t.mentions.filter((m) => m.nodeId === where.nodeId).length),
    },
    knowledgeRelation: {
      deleteMany: jest.fn(async ({ where }: any) => void (t.relations = t.relations.filter((r) => r.sourceDocumentId !== where.sourceDocumentId))),
      createMany: jest.fn(async ({ data }: any) => void t.relations.push(...data)),
    },
  };
  prisma.$transaction = jest.fn(async (run: any) => run(prisma));
  return { t, prisma, svc: new KnowledgeGraphService(prisma) };
}
const doc = (over: object = {}) => ({ id: 'd1', projectId: 'p1', title: '見積のメモ', contentText: '見積は夜に締める。基幹システムへCSVで渡す。', ...over });
const extraction = {
  summary: '',
  tags: ['見積'],
  entities: [{ label: '基幹システム', kind: 'SYSTEM', description: '受注を持つ' }, { label: 'CSV', kind: 'TERM' }],
  relations: [{ from: 'CSV', to: '基幹システム', label: '取り込まれる' }],
};

describe('KnowledgeGraphService.write（文書1件をグラフにつなぐ）', () => {
  it('タグ・実体・関係を作り、文書の中の出てくる所を添える', async () => {
    const { t, svc } = fakeDb({ docs: [doc()] });
    expect(await svc.write('p1', 'd1', extraction)).toEqual({ nodes: 3, mentions: 3, relations: 1, known: [] });
    expect(t.nodes.map((x) => [x.type, x.label, x.mentionCount])).toEqual([['TAG', '見積', 1], ['ENTITY', '基幹システム', 1], ['ENTITY', 'CSV', 1]]);
    expect(t.mentions.find((m) => m.nodeId === 'n2').snippet).toBe('基幹システムへCSVで渡す。');
    expect(t.relations).toEqual([{ projectId: 'p1', fromNodeId: 'n3', toNodeId: 'n2', label: '取り込まれる', sourceDocumentId: 'd1' }]);
    expect(t.docs[0].graphState).toBe('READ');
  });

  it('同じ名前のものがもうあれば、種類が違っても新しく作らず、そこにつなぐ', async () => {
    const { t, svc } = fakeDb({ docs: [doc()], nodes: [{ id: 'old', type: 'ENTITY', label: '見積', normalizedLabel: '見積', mentionCount: 4 }] });
    await svc.write('p1', 'd1', extraction);
    expect(t.nodes.filter((x) => x.normalizedLabel === '見積')).toHaveLength(1);
    expect(t.mentions.some((m) => m.nodeId === 'old')).toBe(true);
  });

  it('前に削除したものは作り直さず、何を外したかを返す。いまもあるものは、そのまま使う', async () => {
    const gone = (id: string, label: string) => ({ id: `${id}~deleted`, type: 'ENTITY', label, normalizedLabel: `${label}~deleted:${id}`, isDeleted: true, deletedAt: new Date('2026-12-20T01:00:00Z'), deletedById: 'u9' });
    const { t, svc } = fakeDb({ docs: [doc()], nodes: [gone('g1', '基幹システム'), gone('g2', '見積'), { id: 'old', type: 'TAG', label: '見積', normalizedLabel: '見積' }] });
    const result = await svc.write('p1', 'd1', extraction);
    expect(result).toMatchObject({ nodes: 2, mentions: 2, relations: 0 });
    expect(result.known).toEqual([{ model: 'knowledgeNode', id: 'g1', name: '基幹システム', state: 'DELETED', status: '2026-12-20に人が削除', reason: null }]);
    expect(t.nodes.filter((x) => !x.isDeleted).map((x) => x.label)).toEqual(['見積', 'CSV']);
  });

  it('もう一度書くと、その文書の分だけが入れ替わる。ほかの文書の分は残る', async () => {
    const { t, svc } = fakeDb({
      docs: [doc()],
      nodes: [{ id: 'x', type: 'TAG', label: '古い', normalizedLabel: '古い', mentionCount: 2 }],
      mentions: [{ documentId: 'd1', nodeId: 'x' }, { documentId: 'd2', nodeId: 'x' }],
      relations: [{ sourceDocumentId: 'd1' }, { sourceDocumentId: 'd2' }],
    });
    await svc.write('p1', 'd1', { ...extraction, relations: [] });
    expect(t.mentions.filter((m) => m.nodeId === 'x')).toEqual([{ documentId: 'd2', nodeId: 'x' }]);
    expect(t.nodes[0].mentionCount).toBe(1);
    expect(t.relations).toEqual([{ sourceDocumentId: 'd2' }]);
  });

  it('何も取り出せなくても読んだことにする。ほかのプロジェクトの文書には書けない', async () => {
    const { t, svc } = fakeDb({ docs: [doc()] });
    expect(await svc.write('p1', 'd1', { summary: '', tags: [], entities: [], relations: [] })).toEqual({ nodes: 0, mentions: 0, relations: 0, known: [] });
    expect(t.docs[0].graphState).toBe('READ');
    await expect(svc.write('p2', 'd1', extraction)).rejects.toThrow();
  });
});

describe('KnowledgeGraphService.pending（まだグラフにない文書）', () => {
  it('つながりのない文書と、つないだあとに文が変わった文書を選ぶ。読む文のない文書は選ばない', async () => {
    const { prisma, svc } = fakeDb({ docs: [{ id: 'd1', title: 'メモ' }] });
    expect(await svc.pending('p1')).toEqual({ documents: [{ id: 'd1', title: 'メモ' }] });
    expect(prisma.knowledgeDocument.findMany.mock.calls[0][0].where).toEqual({
      projectId: 'p1',
      AND: [
        { OR: [{ graphState: 'CHANGED' }, { graphState: null, mentions: { none: {} } }] },
        { OR: [{ contentText: { gt: '' } }, { sourceType: 'ATTACHMENT', sourceRef: { not: null } }] },
      ],
    });
  });
});

describe('snippetOf', () => {
  it('名前の出てくる文を返す。長い文は前後だけ、無ければ null', () => {
    expect(snippetOf('# 題\n一つ目。ＣＳＶで渡す。三つ目。', 'csv')).toBe('ＣＳＶで渡す。');
    expect(snippetOf(`${'あ'.repeat(200)}CSV${'い'.repeat(200)}`, 'CSV')).toHaveLength(120);
    expect(snippetOf('別の話', 'CSV')).toBeNull();
  });
});
