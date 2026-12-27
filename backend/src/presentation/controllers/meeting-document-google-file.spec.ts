// Google のファイルを、見る人の Google アカウントに関係なく Brain Pro の画面で開けること。
import { DriveService } from '../../infrastructure/knowledge/drive.service';
import { FileExtractionService } from '../../infrastructure/knowledge/file-extraction.service';
import { FakePrisma } from '../../infrastructure/services/fake-prisma.for-spec';
import { MeetingDocumentByIdController } from './meeting-document.controller';
import { OUTSIDER, PJ, VIEWER, TestApi, seedPeople, startApi, uid } from './http-app.for-spec';

const PPTX = 'application/vnd.openxmlformats-officedocument.presentationml.presentation';
const drive = { downloadFile: jest.fn(), shareAccounts: jest.fn() };
let api: TestApi;
let db: FakePrisma;

const doc = (id: string, over: object = {}) =>
  db.seed('meetingDocument', { id, projectId: PJ, meetingId: uid(20), kind: 'GOOGLE_DOC', title: '', googleDocUrl: 'https://docs.google.com/presentation/d/SLIDE_1/edit', attachmentId: null, order: 0, ...over });
const open = (id: string, user = VIEWER) => api.call(user, 'GET', `meeting-documents/${id}/google-file`);

beforeEach(async () => {
  jest.resetAllMocks();
  drive.shareAccounts.mockResolvedValue([]);
  db = new FakePrisma();
  seedPeople(db);
  api = await startApi(db, [MeetingDocumentByIdController], [{ provide: DriveService, useValue: drive }, { provide: FileExtractionService, useValue: {} }]);
});
afterEach(() => api.app.close());

it('Google のファイルを Office の形で返す。閲覧だけの人も開ける', async () => {
  doc(uid(50));
  drive.downloadFile.mockResolvedValue({ bytes: Buffer.from('deck'), mimeType: PPTX, filename: '定例.pptx' });
  const { status, body, headers } = await open(uid(50));
  expect([status, body]).toEqual([200, 'deck']);
  expect(headers.get('content-type')).toBe(PPTX);
  expect(headers.get('content-disposition')).toContain(encodeURIComponent('定例.pptx'));
  expect(headers.get('cache-control')).toBe('private, no-store');
  expect(drive.downloadFile).toHaveBeenCalledWith(PJ, 'SLIDE_1', { serviceAccount: 'ANY' });
  expect((await open(uid(50), OUTSIDER)).status).toBe(403);
});

it('大きすぎて送れないときと、Google の資料でないときは、理由を返す', async () => {
  doc(uid(50));
  doc(uid(51), { kind: 'INTERNAL', googleDocUrl: null });
  drive.downloadFile.mockResolvedValue({ bytes: Buffer.alloc(4.5 * 1024 * 1024), mimeType: PPTX, filename: 'a.pptx' });
  const big = await open(uid(50));
  expect(big.status).toBe(413);
  expect(big.body.message).toContain('Google で開く');
  expect((await open(uid(51))).status).toBe(400);
});

it('共有されていないときは、次にすることを返す', async () => {
  doc(uid(50));
  drive.downloadFile.mockRejectedValue(new Error('Drive files.get(meta) に失敗しました（404）: notFound'));
  const { status, body } = await open(uid(50));
  expect(status).toBe(400);
  expect(body.message).toContain('共有');
});
