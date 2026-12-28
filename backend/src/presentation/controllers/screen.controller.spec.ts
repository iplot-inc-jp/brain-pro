import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { FakePrisma } from '../../infrastructure/services/fake-prisma.for-spec';
import { BlobStorageService } from '../../infrastructure/services/blob-storage.service';
import { ScreenService } from '../../infrastructure/services/screen.service';
import {
  ProjectScreenController,
  ProjectScreenImageController,
  ScreenByIdController,
  ScreenImageByIdController,
} from './screen.controller';
import { FileDeliveryService } from '../../infrastructure/services/file-delivery.service';
import { FileTicketService } from '../../infrastructure/services/file-ticket.service';
import { FileController } from './file.controller';
import { EDITOR, OTHER_PJ, OUTSIDER, PJ, TestApi, VIEWER, seedPeople, startApi, uid } from './http-app.for-spec';

const S1 = uid(101);
const S2 = uid(102);
const PNG = Buffer.from('89504e470d0a1a0a', 'hex');

describe('画面一覧の API', () => {
  let db: FakePrisma;
  let api: TestApi;
  const uploads = fs.mkdtempSync(path.join(os.tmpdir(), 'screens-spec-'));
  const env = { dir: process.env.UPLOAD_DIR, token: process.env.BLOB_READ_WRITE_TOKEN };

  beforeEach(async () => {
    process.env.UPLOAD_DIR = uploads;
    delete process.env.BLOB_READ_WRITE_TOKEN;
    db = new FakePrisma();
    seedPeople(db);
    db.seed(
      'screen',
      { id: S1, projectId: PJ, code: 'S-02', name: '受注登録', order: 1, roleNames: ['営業'], externalRef: 'x1' },
      { id: S2, projectId: PJ, code: 'S-01', name: '受注一覧', order: 0, status: 'BUILT' },
      { id: uid(103), projectId: OTHER_PJ, code: 'S-01', name: 'B社の画面' },
    );
    api = await startApi(
      db,
      [ProjectScreenController, ProjectScreenImageController, ScreenByIdController, ScreenImageByIdController, FileController],
      [ScreenService, BlobStorageService, FileDeliveryService, { provide: FileTicketService, useValue: {} }],
    );
  });
  afterEach(() => api.app.close());
  afterAll(() => {
    fs.rmSync(uploads, { recursive: true, force: true });
    if (env.dir === undefined) delete process.env.UPLOAD_DIR;
    else process.env.UPLOAD_DIR = env.dir;
    if (env.token !== undefined) process.env.BLOB_READ_WRITE_TOKEN = env.token;
  });

  const image = (screenId: string, name = 'S-02_登録.png', type = 'image/png') => {
    const form = new FormData();
    form.append('screenId', screenId);
    form.append('file', new Blob([PNG], { type }), name);
    return form;
  };

  it('並び順で返し、他の案件の画面は入らない', async () => {
    const res = await api.call(VIEWER, 'GET', `projects/${PJ}/screens`);
    expect(res.status).toBe(200);
    expect(res.body.map((s: any) => s.code)).toEqual(['S-01', 'S-02']);
    expect(res.body[1]).toMatchObject({ roleNames: ['営業'], items: [], status: 'PLANNED', images: [] });
  });

  it('作る・直す・消す', async () => {
    const made = await api.call(EDITOR, 'POST', `projects/${PJ}/screens`, {
      name: ' 出荷 ',
      items: [{ name: '数量', type: '数値', required: true }],
      source: { title: '設計書', date: '' },
      confidence: 'HYPOTHESIS',
    });
    expect(made.status).toBe(201);
    // 番号を書かなければ、次の番号が付き、いちばん後ろに並ぶ
    expect(made.body).toMatchObject({
      code: 'S-03',
      name: '出荷',
      order: 2,
      items: [{ name: '数量', type: '数値', required: true, description: '' }],
      source: { title: '設計書' },
      confidence: 'HYPOTHESIS',
    });

    const patched = await api.call(EDITOR, 'PATCH', `screens/${made.body.id}`, {
      status: 'BUILT', source: null, purpose: '', roleNames: ['倉庫', '倉庫', ''], rules: ['a'],
    });
    expect(patched.body).toMatchObject({ status: 'BUILT', source: null, purpose: null, roleNames: ['倉庫'], rules: ['a'], name: '出荷' });

    expect((await api.call(EDITOR, 'DELETE', `screens/${made.body.id}`)).status).toBe(204);
    expect((await api.call(EDITOR, 'GET', `screens/${made.body.id}`)).status).toBe(404);
  });

  it('同じ画面 ID・同じ取り込み元の番号は 409 と日本語の理由', async () => {
    const dup = await api.call(EDITOR, 'POST', `projects/${PJ}/screens`, { code: 'S-01', name: 'x' });
    expect(dup.status).toBe(409);
    expect(dup.body.message).toContain('S-01');
    const ref = await api.call(EDITOR, 'PATCH', `screens/${S2}`, { externalRef: 'x1' });
    expect(ref.status).toBe(409);
    expect(ref.body.message).toContain('取込元の番号');
  });

  it.each([
    [{ name: '' }],
    [{ status: 'DONE' }],
    [{ confidence: 'MAYBE' }],
    [{ items: 'x' }],
    [{ code: ' ' }],
    [{ projectId: OTHER_PJ }],
  ])('正しくない入力は 400: %j', async (body) => {
    expect((await api.call(EDITOR, 'PATCH', `screens/${S1}`, body)).status).toBe(400);
  });

  it('閲覧だけの人は読めるが、書き込めない', async () => {
    db.seed('screenImage', { id: uid(201), projectId: PJ, screenId: S1, blobUrl: 'https://x.example/a.png', filename: 'a.png', mimeType: 'image/png' });
    expect((await api.call(VIEWER, 'GET', `screens/${S1}`)).status).toBe(200);
    expect((await api.call(VIEWER, 'GET', `projects/${PJ}/screens/link-options`)).status).toBe(200);
    const writes: Array<[string, string, unknown?]> = [
      ['POST', `projects/${PJ}/screens`, { name: 'x' }],
      ['PATCH', `screens/${S1}`, { name: 'x' }],
      ['DELETE', `screens/${S1}`],
      ['POST', `projects/${PJ}/screen-images`, image(S1)],
      ['PATCH', `screen-images/${uid(201)}`, { caption: 'x' }],
      ['DELETE', `screen-images/${uid(201)}`],
    ];
    for (const [method, url, body] of writes) {
      expect([url, (await api.call(VIEWER, method, url, body)).status]).toEqual([url, 403]);
    }
    expect(db.rows('screen')).toHaveLength(3);
    expect(db.rows('screenImage')).toHaveLength(1);
  });

  it('他の会社の人は、読むことも書くこともできない', async () => {
    db.seed('screenImage', { id: uid(201), projectId: PJ, screenId: S1, blobUrl: 'https://x.example/a.png', filename: 'a.png', mimeType: 'image/png' });
    const calls: Array<[string, string, unknown?]> = [
      ['GET', `projects/${PJ}/screens`],
      ['GET', `projects/${PJ}/screens/link-options`],
      ['GET', `screens/${S1}`],
      ['PATCH', `screens/${S1}`, { name: 'x' }],
      ['DELETE', `screens/${S1}`],
      ['DELETE', `screen-images/${uid(201)}`],
    ];
    for (const [method, url, body] of calls) {
      expect([url, (await api.call(OUTSIDER, method, url, body)).status]).toEqual([url, 403]);
    }
    // ファイルの中身は、あるかどうかも知らせない
    expect((await api.call(OUTSIDER, 'GET', `screen-images/${uid(201)}/file`)).status).toBe(404);
  });

  it('画像を登録し、並びの後ろに付き、本体を読める', async () => {
    const first = await api.call(EDITOR, 'POST', `projects/${PJ}/screen-images`, image(S1));
    expect(first.status).toBe(201);
    expect(first.body).toMatchObject({ screenId: S1, filename: 'S-02_登録.png', order: 0, url: `/api/screen-images/${first.body.id}/file` });
    expect(first.body).not.toHaveProperty('blobUrl'); // サーバーのファイルの場所を外へ出さない
    const second = await api.call(EDITOR, 'POST', `projects/${PJ}/screen-images`, image(S1, 'b.png'));
    expect(second.body.order).toBe(1);

    const file = await api.call(VIEWER, 'GET', `screen-images/${first.body.id}/file`);
    expect(file.status).toBe(200);
    expect(file.headers.get('content-type')).toBe('image/png');
    expect(file.headers.get('x-content-type-options')).toBe('nosniff');

    const detail = await api.call(VIEWER, 'GET', `screens/${S1}`);
    expect(detail.body.images.map((i: any) => i.filename)).toEqual(['S-02_登録.png', 'b.png']);
  });

  it('画像でないもの・スクリプトを持てる SVG・他の案件の画面への登録は受け付けない', async () => {
    expect((await api.call(EDITOR, 'POST', `projects/${PJ}/screen-images`, image(S1, 'a.svg', 'image/svg+xml'))).status).toBe(400);
    expect((await api.call(EDITOR, 'POST', `projects/${PJ}/screen-images`, image(S1, 'a.txt', 'text/plain'))).status).toBe(400);
    expect((await api.call(EDITOR, 'POST', `projects/${PJ}/screen-images`, image(uid(103)))).status).toBe(404);
    expect(db.rows('screenImage')).toHaveLength(0);
  });

  it('リンク先の候補は、この案件のものだけ', async () => {
    db.seed('role', { id: uid(301), projectId: PJ, name: '営業', type: 'HUMAN' });
    db.seed('requirement', { id: uid(302), projectId: PJ, code: 'REQ-1', title: '受注を記録' }, { id: uid(303), projectId: PJ, title: '番号なし' });
    db.seed('businessFlow', { id: uid(304), projectId: PJ, name: '受注登録', kind: 'TOBE' }, { id: uid(305), projectId: OTHER_PJ, name: 'B社' });
    db.seed('table', { id: uid(306), projectId: PJ, name: 'orders', displayName: '受注' });
    const { body } = await api.call(VIEWER, 'GET', `projects/${PJ}/screens/link-options`);
    expect(body).toEqual({
      roles: [{ id: uid(301), name: '営業' }],
      requirements: [{ id: uid(302), name: 'REQ-1', label: '受注を記録' }],
      flows: [{ id: uid(304), name: '受注登録', label: 'TOBE' }],
      tables: [{ id: uid(306), name: 'orders', label: '受注' }],
    });
  });
});
