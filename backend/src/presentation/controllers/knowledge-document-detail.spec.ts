import { FakePrisma } from '../../infrastructure/services/fake-prisma.for-spec';
import {
  DeleteKnowledgeDocumentUseCase,
  GetKnowledgeDocumentUseCase,
  GetKnowledgeGraphUseCase,
  ListKnowledgeDocumentsUseCase,
  SearchKnowledgeUseCase,
  UpdateDocumentPositionUseCase,
  UpdateKnowledgeDocumentUseCase,
} from '../../application';
import { KnowledgeGraphService } from '../../infrastructure/knowledge/knowledge-graph.service';
import { KnowledgeDocumentExtractService } from '../../infrastructure/knowledge/knowledge-document-extract.service';
import { KnowledgeDocumentController, KnowledgeProjectController } from './knowledge.controller';
import { EDITOR, OTHER_PJ, OUTSIDER, PJ, TestApi, VIEWER, seedPeople, startApi } from './http-app.for-spec';

const stub = (provide: any) => ({ provide, useValue: {} });

describe('ナレッジ文書の全文と資料の情報', () => {
  let db: FakePrisma;
  let api: TestApi;

  beforeEach(async () => {
    db = new FakePrisma();
    seedPeople(db);
    db.seed(
      'knowledgeDocument',
      { id: 'd1', projectId: PJ, title: '手順書', contentText: '# 手順', sourceType: 'UPLOAD', externalRef: 'doc-1', docDate: new Date('2026-01-31T00:00:00Z') },
      { id: 'd2', projectId: PJ, title: '本文なし', sourceType: 'DRIVE' },
      { id: 'd3', projectId: OTHER_PJ, title: 'B社の文書', contentText: '秘密', sourceType: 'UPLOAD' },
    );
    api = await startApi(
      db,
      [KnowledgeProjectController, KnowledgeDocumentController],
      [
        GetKnowledgeDocumentUseCase,
        ListKnowledgeDocumentsUseCase,
        UpdateKnowledgeDocumentUseCase,
        stub(GetKnowledgeGraphUseCase),
        stub(SearchKnowledgeUseCase),
        stub(UpdateDocumentPositionUseCase),
        stub(DeleteKnowledgeDocumentUseCase),
        stub(KnowledgeDocumentExtractService),
        stub(KnowledgeGraphService),
      ],
    );
  });
  afterEach(() => api.app.close());

  it('一覧は本文を含まず、本文の有無だけを返す', async () => {
    const { body } = await api.call(VIEWER, 'GET', `projects/${PJ}/knowledge/documents`);
    expect(body.map((d: any) => [d.id, d.hasContent]).sort()).toEqual([['d1', true], ['d2', false]]);
    expect(JSON.stringify(body)).not.toContain('# 手順');
    expect(body.find((d: any) => d.id === 'd1')).toMatchObject({ docDate: '2026-01-31', externalRef: 'doc-1' });
  });

  it('1件は全文を返す', async () => {
    const { body } = await api.call(VIEWER, 'GET', 'knowledge-documents/d1');
    expect(body).toMatchObject({ id: 'd1', contentText: '# 手順', docDate: '2026-01-31', version: null, isLatest: null, source: null, confidence: null });
    expect(body.contentHash).toMatch(/^[a-f0-9]{40}$/);
  });

  it('資料の情報を直し、書いていない項目は残す。空にもできる', async () => {
    const res = await api.call(EDITOR, 'PATCH', 'knowledge-documents/d1', {
      docDate: '2026-02-03', version: ' 第2版 ', isLatest: false, confidence: 'CONFIRMED',
      source: { title: '打合せ', place: '3章' },
    });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ docDate: '2026-02-03', version: '第2版', isLatest: false, confidence: 'CONFIRMED', source: { title: '打合せ', place: '3章' }, title: '手順書' });
    expect(db.row('knowledgeDocument', 'd1')!.contentText).toBe('# 手順');
    const cleared = await api.call(EDITOR, 'PATCH', 'knowledge-documents/d1', { docDate: null, version: '', isLatest: null, confidence: null, source: null });
    expect(cleared.body).toMatchObject({ docDate: null, version: null, isLatest: null, confidence: null, source: null });
  });

  it('全文を直せる。別の人が先に直していたら 409 で、上書きしない', async () => {
    const { contentHash } = (await api.call(EDITOR, 'GET', 'knowledge-documents/d1')).body;
    const ok = await api.call(EDITOR, 'PATCH', 'knowledge-documents/d1', { contentText: '# 新しい手順\n', baseContentHash: contentHash });
    expect(ok.status).toBe(200);
    expect(ok.body.contentHash).not.toBe(contentHash);
    expect(db.row('knowledgeDocument', 'd1')!.graphState).toBe('CHANGED'); // ナレッジグラフの更新で読み直す
    const stale = await api.call(EDITOR, 'PATCH', 'knowledge-documents/d1', { contentText: '# 古い手順', baseContentHash: contentHash });
    expect(stale.status).toBe(409);
    expect(stale.body.message).toContain('他のユーザー');
    expect(db.row('knowledgeDocument', 'd1')!.contentText).toBe('# 新しい手順\n');
  });

  it.each([[{ title: ' ' }], [{ docDate: '来月' }], [{ confidence: 'X' }], [{ isLatest: 'yes' }], [{ source: 'x' }]])(
    '正しくない入力は 400: %j',
    async (body) => {
      expect((await api.call(EDITOR, 'PATCH', 'knowledge-documents/d1', body)).status).toBe(400);
    },
  );

  it('取り込み元の番号は、案件の中で重ねられない', async () => {
    const res = await api.call(EDITOR, 'PATCH', 'knowledge-documents/d2', { externalRef: 'doc-1' });
    expect(res.status).toBe(409);
    expect((await api.call(EDITOR, 'PATCH', 'knowledge-documents/d1', { externalRef: 'doc-1' })).status).toBe(200);
  });

  it('閲覧だけの人は直せず、他の会社の人は読めない', async () => {
    expect((await api.call(VIEWER, 'PATCH', 'knowledge-documents/d1', { contentText: 'x' })).status).toBe(403);
    expect((await api.call(OUTSIDER, 'GET', 'knowledge-documents/d1')).status).toBe(403);
    expect((await api.call(OUTSIDER, 'GET', `projects/${PJ}/knowledge/documents`)).status).toBe(403);
    expect((await api.call(EDITOR, 'GET', 'knowledge-documents/d3')).status).toBe(403);
    expect((await api.call(EDITOR, 'GET', 'knowledge-documents/none')).status).toBe(404);
    expect(db.row('knowledgeDocument', 'd1')!.contentText).toBe('# 手順');
  });
});
