import { KnowledgeDocumentExtractService } from './knowledge-document-extract.service';

const FOUND = { summary: '', tags: ['見積'], entities: [], relations: [] };

function setup({ doc = {}, aiEnabled = true, known = [] as string[], removed = [] as string[], apiKey = 'sk-test' as string | null } = {}) {
  const prisma = {
    knowledgeDocument: {
      findUnique: jest.fn(async () => ({ id: 'doc1', projectId: 'p1', title: '見積のメモ', sourceType: 'UPLOAD', sourceRef: null, mimeType: null, contentText: '見積は夜に締める。', ...doc })),
    },
    projectKnowledgeSettings: { findUnique: jest.fn(async () => ({ aiExtractionEnabled: aiEnabled })) },
    knowledgeNode: {
      findMany: jest.fn(async ({ where }: any) =>
        where.isDeleted ? removed.map((label, i) => ({ id: `g${i}~deleted`, label, isDeleted: true, deletedAt: new Date(), deletedById: 'u' })) : known.map((label) => ({ label }))),
    },
    attachment: { findFirst: jest.fn(async () => ({ data: Buffer.from('%PDF'), blobUrl: null, url: '', mimeType: 'application/pdf', filename: '資料.pdf' })) },
  } as any;
  const claude = { extractKnowledge: jest.fn(async () => FOUND) };
  const graph = { write: jest.fn(async () => ({ nodes: 1, mentions: 1, relations: 0 })) };
  const svc = new KnowledgeDocumentExtractService(
    prisma,
    claude as any,
    { resolveForProject: jest.fn(async () => apiKey) } as any,
    undefined as any,
    { classify: () => 'pdf', extractText: jest.fn(async () => ({ needsVision: true })) } as any,
    graph as any,
  );
  return { claude, graph, run: () => svc.extract('doc1', 'u1') };
}
const inputs = (claude: { extractKnowledge: jest.Mock }) => claude.extractKnowledge.mock.calls.map((c) => c[0]);

describe('KnowledgeDocumentExtractService', () => {
  it('does nothing and returns zeros when aiExtractionEnabled is false', async () => {
    const { claude, run } = setup({ aiEnabled: false });
    expect(await run()).toEqual({ created: { nodes: 0, mentions: 0, relations: 0, known: [] }, skipped: 'AI_DISABLED' });
    expect(claude.extractKnowledge).not.toHaveBeenCalled();
  });

  it('鍵が無ければ、理由を画面に返せる形（400）で断る', async () => {
    await expect(setup({ apiKey: null }).run()).rejects.toMatchObject({ status: 400, message: expect.stringContaining('APIキーが未設定') });
  });

  it('画面で書いた文書や JSON で入れた文書は、全文を読んでグラフにつなぐ', async () => {
    const { claude, graph, run } = setup({ known: ['基幹システム'], removed: ['紙の伝票', '基幹システム'] });
    expect(await run()).toEqual({ created: { nodes: 1, mentions: 1, relations: 0 } });
    expect(inputs(claude)).toEqual([{ text: '見積は夜に締める。', filename: '見積のメモ', knownLabels: ['基幹システム'], removedLabels: ['紙の伝票'] }]);
    expect(graph.write).toHaveBeenCalledWith('p1', 'doc1', FOUND);
  });

  it('長い文書は分けて読み、1つにまとめて書く', async () => {
    const { claude, graph, run } = setup({ doc: { contentText: 'あ'.repeat(90_000) } });
    await run();
    expect(inputs(claude).map((i) => i.text.length)).toEqual([40_000, 40_000, 10_000]);
    expect(graph.write).toHaveBeenCalledTimes(1);
    expect((graph.write.mock.calls as any)[0][2].tags).toEqual(['見積', '見積', '見積']);
  });

  it('全文のない添付ファイルは、ファイルを読む。どちらも無ければ何もしない', async () => {
    const file = setup({ doc: { contentText: null, sourceType: 'ATTACHMENT', sourceRef: 'a1' } });
    await file.run();
    expect(inputs(file.claude)[0]).toMatchObject({ filename: '資料.pdf', pdfBase64: Buffer.from('%PDF').toString('base64') });
    const empty = setup({ doc: { contentText: ' ' } });
    expect(await empty.run()).toMatchObject({ skipped: 'NO_SOURCE' });
    expect(empty.claude.extractKnowledge).not.toHaveBeenCalled();
  });
});
