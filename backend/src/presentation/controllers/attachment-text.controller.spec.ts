// 資料（PowerPoint・Word・Excel など）の中身を、画面を開かずに文字で読めること。
import { zipSync, strToU8 } from 'fflate';
import * as XLSX from 'xlsx';
import { FileExtractionService } from '../../infrastructure/knowledge/file-extraction.service';
import { FakePrisma } from '../../infrastructure/services/fake-prisma.for-spec';
import { BlobStorageService } from '../../infrastructure/services/blob-storage.service';
import { AttachmentTextController } from './attachment-text.controller';
import { OUTSIDER, PJ, VIEWER, TestApi, seedPeople, startApi, uid } from './http-app.for-spec';

const FILE = uid(70);
let api: TestApi;
let db: FakePrisma;
const blob = { read: jest.fn(), readUploadFile: jest.fn() };

const xlsx = (rows: string[][], sheet = '一覧') => {
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet(rows), sheet);
  return XLSX.write(book, { type: 'buffer', bookType: 'xlsx' }) as Buffer;
};
const pptx = (...slides: string[]) =>
  Buffer.from(
    zipSync(
      Object.fromEntries(
        slides.map((text, i) => [
          `ppt/slides/slide${i + 1}.xml`,
          strToU8(`<p:sld><a:t>${text}</a:t></p:sld>`),
        ]),
      ),
    ),
  );
const seed = (over: object) =>
  db.seed('attachment', { id: FILE, projectId: PJ, filename: 'a.xlsx', mimeType: '', data: null, blobUrl: null, url: '', folder: null, ...over });
const read = (query = '', user = VIEWER) => api.call(user, 'GET', `attachments/${FILE}/text${query}`);

beforeEach(async () => {
  jest.resetAllMocks();
  db = new FakePrisma();
  seedPeople(db);
  api = await startApi(db, [AttachmentTextController], [FileExtractionService, { provide: BlobStorageService, useValue: blob }]);
});
afterEach(() => api.app.close());

describe('資料の中身を文字で読む', () => {
  it('Excel は、シートごとの表で返す', async () => {
    seed({ data: xlsx([['項目', '期限'], ['見積', '1/15']]) });
    const { status, body } = await read();
    expect(status).toBe(200);
    expect(body).toMatchObject({ attachmentId: FILE, filename: 'a.xlsx', kind: 'spreadsheet', offset: 0, nextOffset: null });
    expect(body.text).toContain('## 一覧');
    expect(body.text).toContain('| 見積 | 1/15 |');
    expect(body.totalChars).toBe(body.text.length);
  });

  it('PowerPoint は、スライドの番号つきで返す。保存先が Blob でも読める', async () => {
    seed({ filename: '定例.pptx', blobUrl: 'https://blob.example/x.pptx' });
    blob.read.mockResolvedValue(pptx('はじめに', '今週の進み'));
    const { body } = await read();
    expect(body.kind).toBe('presentation');
    expect(body.text).toMatch(/# スライド 1\s+はじめに\s+# スライド 2\s+今週の進み/);
  });

  it('長い資料は、続きの位置を返し、そこから読める', async () => {
    seed({ filename: 'a.txt', data: Buffer.from('あいうえおかきくけこ') });
    expect((await read('?limit=4')).body).toMatchObject({ text: 'あいうえ', totalChars: 10, nextOffset: 4 });
    expect((await read('?limit=4&offset=8')).body).toMatchObject({ text: 'けこ', offset: 8, nextOffset: null });
    expect((await read('?limit=0')).status).toBe(400);
    expect((await read('?offset=-1')).status).toBe(400);
  });

  it('PDF や画像など、文字で返せないものは、どうすれば読めるかを伝える', async () => {
    seed({ filename: '提案.pdf', data: Buffer.from('%PDF') });
    const { status, body } = await read();
    expect(status).toBe(400);
    expect(body.message).toContain('保存して');
  });

  it('壊れたファイルは、500 ではなく理由を返す', async () => {
    seed({ filename: 'こわれた.docx', data: Buffer.from('not a zip') });
    const { status, body } = await read();
    expect(status).toBe(400);
    expect(body.message).toContain('テキストを取得できませんでした');
  });

  it('プロジェクトの人だけが読める。チャットから取り込んだ原本と、無いファイルは 404', async () => {
    seed({ data: xlsx([['a']]) });
    expect((await read('', OUTSIDER)).status).toBe(403);
    db.seed('attachment', { id: uid(71), projectId: PJ, filename: 'b.xlsx', mimeType: '', url: '', folder: 'LINE・Slack', blobUrl: 'private-blob:x' });
    expect((await api.call(VIEWER, 'GET', `attachments/${uid(71)}/text`)).status).toBe(404);
    expect((await api.call(VIEWER, 'GET', `attachments/${uid(79)}/text`)).status).toBe(404);
    expect(blob.read).not.toHaveBeenCalled();
  });
});
