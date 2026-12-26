// アップロードしたファイルを会議の資料にできること、開催回に紐づけられること、消したあとにごみや壊れた行が残らないこと。
import { DriveService } from '../../infrastructure/knowledge/drive.service';
import { FileExtractionService } from '../../infrastructure/knowledge/file-extraction.service';
import { FakePrisma } from '../../infrastructure/services/fake-prisma.for-spec';
import { AttachmentController } from './attachment.controller';
import { MeetingDocumentByIdController, MeetingDocumentController } from './meeting-document.controller';
import { MeetingOccurrenceByIdController } from './meeting-occurrence.controller';
import { EDITOR, OTHER_PJ, OUTSIDER, PJ, VIEWER, TestApi, seedPeople, startApi, uid } from './http-app.for-spec';

const M1 = uid(20);
const M2 = uid(21);
const M_OTHER = uid(22);
const O1 = uid(30);
const O2 = uid(31);
const O_OTHER = uid(32);
const O_SINGLE = uid(33);
const FILE = uid(70);

let api: TestApi;
let db: FakePrisma;

const attachment = (id: string, over: object = {}) => ({
  id, projectId: PJ, filename: '提案書.pdf', mimeType: 'application/pdf', size: 1234, url: `/api/attachments/${id}/file`, ...over,
});

beforeEach(async () => {
  db = new FakePrisma();
  seedPeople(db);
  db.seed('meeting', { id: M1, projectId: PJ, name: '定例' }, { id: M2, projectId: PJ, name: '分科会' }, { id: M_OTHER, projectId: OTHER_PJ, name: '他社' });
  db.seed('meetingOccurrence',
    { id: O1, projectId: PJ, meetingId: M1, title: '第1回' },
    { id: O2, projectId: PJ, meetingId: M2, title: '分科会 第1回' },
    { id: O_OTHER, projectId: OTHER_PJ, meetingId: M_OTHER, title: '他社' },
    { id: O_SINGLE, projectId: PJ, meetingId: null, title: '単発' });
  db.seed('attachment', attachment(FILE));
  api = await startApi(
    db,
    [MeetingDocumentController, MeetingDocumentByIdController, MeetingOccurrenceByIdController, AttachmentController],
    [{ provide: DriveService, useValue: {} }, { provide: FileExtractionService, useValue: {} }],
  );
});
afterEach(() => api.app.close());

const add = (body: object, user = EDITOR) =>
  api.call(user, 'POST', `projects/${PJ}/meeting-documents`, { meetingId: M1, ...body });
const addFile = async (body: object = {}) => (await add({ kind: 'FILE', attachmentId: FILE, ...body })).body;

describe('ファイルの資料', () => {
  it('アップロード済みのファイルを資料にでき、題名は表示名かファイル名になる', async () => {
    const res = await add({ kind: 'FILE', attachmentId: FILE, occurrenceId: O1 });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({
      kind: 'FILE', title: '提案書.pdf', occurrenceId: O1, googleDocUrl: null,
      file: { attachmentId: FILE, filename: '提案書.pdf', mimeType: 'application/pdf', size: 1234, url: `/api/attachments/${FILE}/file` },
    });
    db.seed('attachment', attachment(uid(71), { displayName: '見積もり（最終）' }));
    expect((await addFile({ attachmentId: uid(71), title: '  ' })).title).toBe('見積もり（最終）');
    expect((await addFile({ attachmentId: uid(71), title: '配布資料' })).title).toBe('配布資料');

    const list = (await api.call(VIEWER, 'GET', `projects/${PJ}/meeting-documents`)).body;
    expect(list.map((d: any) => [d.title, d.file?.attachmentId, d.occurrenceId])).toEqual([
      ['提案書.pdf', FILE, O1], ['見積もり（最終）', uid(71), null], ['配布資料', uid(71), null],
    ]);
    expect((await api.call(VIEWER, 'GET', `meeting-documents/${res.body.id}`)).body.file.size).toBe(1234);
    expect((await api.call(EDITOR, 'POST', `meeting-documents/${res.body.id}/fetch`)).status).toBe(400);
    expect((await add({ kind: 'FILE', attachmentId: FILE }, VIEWER)).status).toBe(403);
    expect((await add({ kind: 'FILE', attachmentId: FILE }, OUTSIDER)).status).toBe(403);
  });

  it('今までの種類は、file も occurrenceId も null で返る', async () => {
    const note = (await add({ title: 'メモ' })).body;
    expect(note).toMatchObject({ kind: 'INTERNAL', file: null, occurrenceId: null });
    const google = (await add({ kind: 'GOOGLE_DOC', googleDocUrl: 'https://docs.google.com/document/d/x', occurrenceId: O1 })).body;
    expect(google).toMatchObject({ kind: 'GOOGLE_DOC', file: null, occurrenceId: O1 });
  });

  it.each([
    ['ファイルの指定が無い', { kind: 'FILE' }, /ファイル/],
    ['別のプロジェクトのファイル', { kind: 'FILE', attachmentId: uid(72) }, /ファイルが見つからない/],
    ['存在しないファイル', { kind: 'FILE', attachmentId: uid(79) }, /ファイルが見つからない/],
    ['チャットから取り込んだ非公開のファイル', { kind: 'FILE', attachmentId: uid(73) }, /チャット/],
    ['ファイルの種類以外でのファイル指定', { kind: 'INTERNAL', attachmentId: FILE }, /FILE/],
    ['別の会議の開催回', { occurrenceId: O2 }, /開催回/],
    ['別のプロジェクトの開催回', { occurrenceId: O_OTHER }, /開催回/],
    ['会議に属さない開催回', { occurrenceId: O_SINGLE }, /開催回/],
    ['存在しない開催回', { occurrenceId: uid(39) }, /開催回/],
  ])('%s は 400 で断り、何も作らない', async (_name, body, message) => {
    db.seed('attachment', attachment(uid(72), { projectId: OTHER_PJ }), attachment(uid(73), { folder: 'LINE・Slack' }));
    const res = await add(body);
    expect([res.status, res.body.message]).toEqual([400, expect.stringMatching(message)]);
    expect(db.rows('meetingDocument')).toEqual([]);
  });
});

describe('開催回との紐づけ', () => {
  const patch = (id: string, body: object) => api.call(EDITOR, 'PATCH', `meeting-documents/${id}`, body);

  it('付け替え・解除ができ、同じ会議の開催回しか選べない', async () => {
    const { id } = await addFile();
    expect((await patch(id, { occurrenceId: O1 })).body.occurrenceId).toBe(O1);
    expect((await patch(id, { occurrenceId: O2 })).status).toBe(400);
    expect((await patch(id, { title: '改名' })).body).toMatchObject({ occurrenceId: O1, file: { attachmentId: FILE } });
    expect((await patch(id, { occurrenceId: null })).body.occurrenceId).toBeNull();
  });

  it('別の会議へ移すと、前の会議の開催回からは外れる', async () => {
    const { id } = await addFile({ occurrenceId: O1 });
    expect((await patch(id, { meetingId: M2, occurrenceId: O1 })).status).toBe(400);
    expect((await patch(id, { meetingId: M1 })).body.occurrenceId).toBe(O1);
    expect((await patch(id, { meetingId: M2 })).body).toMatchObject({ meetingId: M2, occurrenceId: null });
    expect((await patch(id, { meetingId: M1, occurrenceId: O1 })).body).toMatchObject({ meetingId: M1, occurrenceId: O1 });
  });

  it('開催回を別の会議へ移すと資料もついていき、会議から外すと資料は元の会議に残る', async () => {
    const { id } = await addFile({ occurrenceId: O1 });
    const other = await addFile();
    await api.call(EDITOR, 'PATCH', `meeting-occurrences/${O1}`, { title: '改名だけ' });
    expect(db.row('meetingDocument', id)).toMatchObject({ meetingId: M1, occurrenceId: O1 });
    await api.call(EDITOR, 'PATCH', `meeting-occurrences/${O1}`, { meetingId: M2 });
    expect(db.row('meetingDocument', id)).toMatchObject({ meetingId: M2, occurrenceId: O1 });
    await api.call(EDITOR, 'PATCH', `meeting-occurrences/${O1}`, { meetingId: null });
    expect(db.row('meetingDocument', id)).toMatchObject({ meetingId: M2, occurrenceId: null });
    expect(db.row('meetingDocument', other.id)).toMatchObject({ meetingId: M1 });
  });

  it('開催回を消しても、資料は会議に残る', async () => {
    const { id } = await addFile({ occurrenceId: O1 });
    expect((await api.call(EDITOR, 'DELETE', `meeting-occurrences/${O1}`)).status).toBe(204);
    expect(db.row('meetingDocument', id)).toMatchObject({ meetingId: M1, occurrenceId: null, attachmentId: FILE });
  });
});

describe('削除', () => {
  const remove = (id: string) => api.call(EDITOR, 'DELETE', `meeting-documents/${id}`);

  it('ほかで使っていないファイルは、資料と一緒に消える', async () => {
    const a = await addFile();
    const b = await addFile();
    expect((await remove(a.id)).status).toBe(204);
    expect(db.row('attachment', FILE)).toBeDefined();
    expect((await remove(b.id)).status).toBe(204);
    expect(db.row('attachment', FILE)).toBeUndefined();
    expect(db.rows('meetingDocument')).toEqual([]);
  });

  it.each([
    ['タスクの添付', () => { db.seed('task', { id: uid(40), projectId: PJ, title: 't' }); return { taskId: uid(40) }; }],
    ['フェーズの添付', () => { db.seed('projectPhase', { id: uid(41), projectId: PJ, kind: 'TOBE' }); return { phaseId: uid(41) }; }],
    ['業務フローの添付', () => { db.seed('businessFlow', { id: uid(42), projectId: PJ, name: 'f' }); return { flowId: uid(42) }; }],
    ['情報種別の帳票', () => { db.seed('informationType', { id: uid(43), projectId: PJ, name: 'i', category: 'DOCUMENT' }); return { informationTypeId: uid(43) }; }],
    ['図に貼った画像', () => { db.seed('diagramElement', { projectId: PJ, diagramKind: 'DFD', diagramId: 'd', attachmentId: FILE }); return {}; }],
    ['ノードの添付', () => { db.seed('nodeAttachment', { projectId: PJ, nodeKind: 'DFD_NODE', nodeId: 'n', attachmentId: FILE }); return {}; }],
    ['ナレッジの元の資料', () => { db.seed('knowledgeDocument', { projectId: PJ, title: 'k', sourceType: 'ATTACHMENT', sourceRef: FILE }); return {}; }],
  ])('%s としても使っているファイルは残す', async (_name, use) => {
    const doc = await addFile();
    await db.attachment.update({ where: { id: FILE }, data: use() });
    expect((await remove(doc.id)).status).toBe(204);
    expect(db.row('attachment', FILE)).toBeDefined();
    expect(db.rows('meetingDocument')).toEqual([]);
  });

  it('資料として使っているファイルは、添付の側からは消せない', async () => {
    const doc = await addFile({ title: '配布資料' });
    const res = await api.call(EDITOR, 'DELETE', `attachments/${FILE}`);
    expect([res.status, res.body.message]).toEqual([409, expect.stringMatching(/配布資料.*先に/)]);
    expect(db.row('attachment', FILE)).toBeDefined();
    await remove(doc.id);
    db.seed('attachment', attachment(FILE));
    expect((await api.call(EDITOR, 'DELETE', `attachments/${FILE}`)).status).toBe(200);
  });
});
