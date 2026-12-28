/** 手元に立てた HTTP サーバーと本物のファイルで、送受信を確かめる。 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm, truncate, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { z } from 'zod';
import { createApiClient } from '../lib/api.mjs';
import { startServer } from '../lib/test-server.mjs';
import * as files from './files.mjs';

async function setup(t, respond = (req, res) => res.json({ id: 'a1' })) {
  const dir = await mkdtemp(join(tmpdir(), 'brain-pro-mcp-'));
  t.after(() => rm(dir, { recursive: true }));
  const api = await startServer(t, respond);
  const tools = new Map();
  files.registerTools(
    { tool: (name, _d, schema, handler) => tools.set(name, { schema: z.object(schema), handler }) },
    createApiClient({ apiUrl: api.url, apiKey: 'sk_test' }),
  );
  const file = async (name, content = 'x') => {
    await writeFile(join(dir, name), content);
    return join(dir, name);
  };
  const run = async (name, args) => {
    const { schema, handler } = tools.get(name);
    const result = await handler(schema.parse(args));
    const text = result.content[0].text;
    return { isError: !!result.isError, text, data: result.isError ? null : JSON.parse(text) };
  };
  /** 中身は 0 で、大きさだけがあるファイル */
  const sparse = async (name, size) => {
    const path = await file(name);
    await truncate(path, size);
    return path;
  };
  return { dir, api, file, sparse, run };
}

/** multipart の本文を { 名前: 値 } にする。 */
const formOf = async (req) =>
  Object.fromEntries(await new Response(req.body, { headers: { 'content-type': req.headers['content-type'] } }).formData());

test('ファイルの送り先は、つける相手で変わる', async (t) => {
  const { api, file, run } = await setup(t);
  const pdf = await file('見積書.pdf', 'pdf');
  const png = await file('a.png', 'png');
  const cases = [
    [{ target: 'PROJECT', projectId: 'p1', paths: [pdf] }, '/api/projects/p1/attachments', {}],
    [{ target: 'PHASE', projectId: 'p1', targetId: 'ph1', paths: [pdf] }, '/api/projects/p1/phases/ph1/attachments', {}],
    [{ target: 'TASK', targetId: 't1', paths: [pdf] }, '/api/tasks/t1/attachments', {}],
    [{ target: 'FLOW', targetId: 'f1', paths: [pdf] }, '/api/business-flows/f1/attachments', {}],
    [{ target: 'INFORMATION_TYPE', targetId: 'i1', paths: [pdf] }, '/api/information-types/i1/attachments', {}],
    [{ target: 'SCREEN_IMAGE', projectId: 'p1', targetId: 's1', caption: '一覧', paths: [png] }, '/api/projects/p1/screen-images', { screenId: 's1', caption: '一覧' }],
    [{ target: 'PAGE_SCREENSHOT', projectId: 'p1', targetId: '/orders', paths: [png] }, '/api/projects/p1/page-screenshots/upload', { slug: '/orders' }],
  ];
  for (const [args, url, fields] of cases) {
    const { isError, text, data } = await run('file_upload', args);
    assert.equal(isError, false, text);
    assert.deepEqual(data, { uploaded: [{ id: 'a1' }] });
    const req = api.requests.at(-1);
    assert.deepEqual([req.method, req.url, req.headers['x-api-key']], ['POST', url, 'sk_test']);
    const { file: sent, ...rest } = await formOf(req);
    assert.equal(sent.name, args.paths[0] === pdf ? '見積書.pdf' : 'a.png');
    assert.equal(sent.type, args.paths[0] === pdf ? 'application/pdf' : 'image/png');
    assert.equal(await sent.text(), args.paths[0] === pdf ? 'pdf' : 'png');
    assert.deepEqual(rest, fields);
  }
});

test('取り込み用のファイルは1件ずつ送り、取り込みに渡す形で返す', async (t) => {
  const { api, file, run } = await setup(t, async (req, res) => {
    const { files: sent } = await formOf(req);
    res.json({ uploads: [{ filename: sent.name, blobUrl: `blob:${sent.name}`, mimeType: sent.type, size: sent.size }] });
  });
  const { data } = await run('file_upload', {
    target: 'INGESTION', projectId: 'p1', paths: [await file('a.pdf'), await file('b.csv', 'yy')],
  });
  assert.deepEqual(data, {
    uploaded: [
      { sourceType: 'UPLOAD', filename: 'a.pdf', blobUrl: 'blob:a.pdf', mimeType: 'application/pdf', size: 1 },
      { sourceType: 'UPLOAD', filename: 'b.csv', blobUrl: 'blob:b.csv', mimeType: 'text/csv', size: 2 },
    ],
  });
  assert.deepEqual(api.requests.map((req) => req.url), Array(2).fill('/api/projects/p1/ingestion-uploads'));
});

const MB = 1024 * 1024;

test('4MB を超える添付は、保管場所へ直接送ってから登録する', async (t) => {
  const storage = await startServer(t, (req, res) =>
    res.json({ url: 'https://x.private.blob.vercel-storage.com/a.pptx', pathname: 'a.pptx' }),
  );
  process.env.VERCEL_BLOB_API_URL = storage.url;
  t.after(() => delete process.env.VERCEL_BLOB_API_URL);
  let token = { clientToken: 'vercel_blob_client_store_x', access: 'private' };
  const { api, sparse, run } = await setup(t, (req, res) =>
    res.json(req.url.endsWith('/upload-token') ? token : { id: 'a1' }),
  );
  const big = await sparse('定例資料.pptx', 5 * MB);
  const { isError, text, data } = await run('file_upload', { target: 'TASK', targetId: 't1', projectId: 'p1', paths: [big] });
  assert.equal(isError, false, text);
  assert.deepEqual(data, { uploaded: [{ id: 'a1' }] });
  assert.deepEqual(api.requests.map((req) => req.url), [
    '/api/projects/p1/blob/upload-token',
    '/api/projects/p1/attachments/register-blob',
  ]);
  assert.equal(storage.requests[0].body.length, 5 * MB);
  assert.equal(JSON.parse(api.requests[0].body).payload.pathname, 'attachments/p1/定例資料.pptx', 'プロジェクトの場所に置く');
  assert.equal(storage.requests[0].headers['x-vercel-blob-access'], 'private', 'サーバーが決めた保管庫へ送る');
  assert.equal(storage.requests[0].headers['x-api-key'], undefined, '保管場所には API キーを送らない');
  assert.deepEqual(JSON.parse(api.requests[1].body), {
    blobUrl: 'https://x.private.blob.vercel-storage.com/a.pptx',
    filename: '定例資料.pptx',
    mimeType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    size: 5 * MB,
    taskId: 't1',
  });

  token = { enabled: false };
  const off = await run('file_upload', { target: 'PROJECT', projectId: 'p1', paths: [big] });
  assert.match(off.text, /4MB/, '保管場所が無い環境では、送れる大きさを伝える');
});

test('資料の中身を文字で読む。続きの位置も渡せる', async (t) => {
  const { api, run } = await setup(t, (req, res) => res.json({ text: '# スライド 1', nextOffset: null }));
  const { data } = await run('file_text_get', { id: 'a1' });
  assert.equal(data.text, '# スライド 1');
  await run('file_text_get', { id: 'a1', offset: 50000, limit: 1000 });
  assert.deepEqual(api.requests.map((req) => req.url), ['/api/attachments/a1/text', '/api/attachments/a1/text?offset=50000&limit=1000']);
});

test('送れないファイルが1つでもあれば、何も送らない', async (t) => {
  const { api, file, sparse, run } = await setup(t);
  const ok = await file('a.png');
  for (const [args, message] of [
    [{ target: 'PROJECT', projectId: 'p1', paths: [ok, await sparse('huge.bin', 100 * MB + 1)] }, /大きすぎます[\s\S]*100MB/],
    [{ target: 'SCREEN_IMAGE', projectId: 'p1', targetId: 's1', paths: [ok, await sparse('big.png', 4 * MB + 1)] }, /大きすぎます[\s\S]*4MB[\s\S]*画面/],
    [{ target: 'TASK', targetId: 't1', paths: [await sparse('big.pptx', 4 * MB + 1)] }, /projectId/],
    [{ target: 'SCREEN_IMAGE', projectId: 'p1', targetId: 's1', paths: [ok, await file('a.svg')] }, /png \/ jpg/],
    [{ target: 'PROJECT', paths: [ok] }, /projectId/],
    [{ target: 'SCREEN_IMAGE', projectId: 'p1', paths: [ok] }, /targetId（画面ID）/],
    [{ target: 'PAGE_SCREENSHOT', projectId: 'p1', paths: [ok] }, /targetId（画面のパス/],
    [{ target: 'TASK', targetId: 't1', caption: 'x', paths: [ok] }, /caption/],
  ]) {
    const { isError, text } = await run('file_upload', args);
    assert.equal(isError, true);
    assert.match(text, message);
  }
  assert.equal(api.requests.length, 0);
});

test('途中で失敗したら、送れたものと送れなかったものを分けて返す', async (t) => {
  let count = 0;
  const { file, run } = await setup(t, (req, res) => {
    count += 1;
    if (count === 1) return res.json({ id: 'a1' });
    res.statusCode = 413;
    return res.json({ message: 'File too large' });
  });
  const second = await file('b.pdf');
  const { data } = await run('file_upload', { target: 'PROJECT', projectId: 'p1', paths: [await file('a.pdf'), second] });
  assert.deepEqual(data.uploaded, [{ id: 'a1' }]);
  assert.equal(data.failed.length, 1);
  assert.equal(data.failed[0].path, second);
  assert.match(data.failed[0].error, /大きすぎて受け取れません/);

  const all = await run('file_upload', { target: 'PROJECT', projectId: 'p1', paths: [second] });
  assert.equal(all.isError, true, '1件も送れなければエラーにする');
});

test('ファイルを手元に保存し、すでにあるファイルは上書きしない', async (t) => {
  const { dir, api, run } = await setup(t, (req, res) => {
    res.setHeader('Content-Disposition', `inline; filename="${encodeURIComponent('議事録.txt')}"`);
    res.end('本文');
  });
  const saved = await run('file_download', { kind: 'ATTACHMENT', id: 'a1', savePath: dir });
  assert.deepEqual(saved.data, { path: join(dir, '議事録.txt'), size: 6 });
  assert.equal(await readFile(join(dir, '議事録.txt'), 'utf8'), '本文');
  const again = await run('file_download', { kind: 'ATTACHMENT', id: 'a1', savePath: dir });
  assert.match(again.text, /すでに/);
  await run('file_download', { kind: 'SCREEN_IMAGE', id: 'i1', savePath: join(dir, 'x.png') });
  await run('file_download', { kind: 'KNOWLEDGE_DOCUMENT', id: 'd1', savePath: join(dir, 'y.pdf') });
  assert.deepEqual(api.requests.map((req) => req.url), [
    '/api/attachments/a1/file', '/api/attachments/a1/file', '/api/screen-images/i1/file', '/api/knowledge-documents/d1/file',
  ]);
});

test('外部資料は、期限つきの URL から鍵を渡さずに取ってくる', async (t) => {
  const storage = await startServer(t, (req, res) => (req.url === '/gone' ? ((res.statusCode = 403), res.end()) : res.end('資料')));
  let path = '/doc';
  const { dir, api, run } = await setup(t, (req, res) => res.json({ downloadUrl: `${storage.url}${path}`, expiresAt: 'x' }));
  const args = { kind: 'EXTERNAL_MATERIAL', projectId: 'p1', id: 'm1' };
  const { data } = await run('file_download', { ...args, savePath: join(dir, 'a.pdf') });
  assert.deepEqual(data, { path: join(dir, 'a.pdf'), size: 6 });
  assert.equal(api.requests[0].url, '/api/projects/p1/external-materials/m1/download-url');
  assert.equal(storage.requests[0].headers['x-api-key'], undefined);
  path = '/gone';
  assert.match((await run('file_download', { ...args, savePath: join(dir, 'b.pdf') })).text, /403/);
  assert.match((await run('file_download', { kind: 'EXTERNAL_MATERIAL', id: 'm1', savePath: dir })).text, /projectId/);
});

test('Excel は指示と一緒に送り、Excel 以外は送らない', async (t) => {
  const { api, file, run } = await setup(t);
  await run('task_import_excel_ai', { projectId: 'p1', path: await file('計画.xlsx'), instructions: '大項目をエピックに' });
  const { file: sent, instructions } = await formOf(api.requests[0]);
  assert.deepEqual([api.requests[0].url, sent.name, instructions], ['/api/projects/p1/tasks/import-excel-ai', '計画.xlsx', '大項目をエピックに']);
  assert.match((await run('task_import_excel_ai', { projectId: 'p1', path: await file('a.csv') })).text, /xlsx \/ xls/);
  assert.equal(api.requests.length, 1);
});

test('外部資料の登録は、準備・本体の送信・確定の順に行う', async (t) => {
  const storage = await startServer(t, (req, res) => res.end());
  let upload = { uploadUrl: `${storage.url}/put`, pathname: 'x', expiresAt: 'x' };
  const { api, file, run } = await setup(t, (req, res) =>
    res.json(req.url.endsWith('/prepare') ? { importId: 'm1', upload } : { importId: 'm1', status: 'QUEUED' }),
  );
  const args = {
    projectId: 'p1', path: await file('提案.pdf', 'pdf'), sourcePlatform: 'slack',
    sourceChannelId: 'C1', sourceMessageId: '1.2', sourceFileId: 'F1',
  };
  const { data } = await run('external_material_import', args);
  assert.deepEqual(data, { importId: 'm1', status: 'QUEUED' });
  assert.deepEqual(api.requests.map((req) => req.url), [
    '/api/projects/p1/external-materials/prepare',
    '/api/projects/p1/external-materials/m1/finalize',
  ]);
  assert.deepEqual(JSON.parse(api.requests[0].body), {
    idempotencyKey: 'slack:C1:1.2:F1',
    sourcePlatform: 'slack', sourceChannelId: 'C1', sourceMessageId: '1.2', sourceFileId: 'F1',
    filename: '提案.pdf', mimeType: 'application/pdf', size: 3,
    contentSha256: createHash('sha256').update('pdf').digest('hex'),
  });
  assert.equal(storage.requests.length, 1);
  const [put] = storage.requests;
  assert.deepEqual([put.method, put.url, put.headers['content-type'], put.headers['x-api-key'], put.body.toString()], [
    'PUT', '/put', 'application/pdf', undefined, 'pdf',
  ]);

  upload = null; // すでに本体が届いている
  await run('external_material_import', args);
  assert.equal(storage.requests.length, 1);
  assert.match((await run('external_material_import', { ...args, path: await file('a.docx') })).text, /pdf \/ pptx/);
});
