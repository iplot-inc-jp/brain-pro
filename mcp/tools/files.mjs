/**
 * ファイルの受け渡し（手元のファイルを送る・手元に保存する）。
 *
 * 受け入れる大きさと種類はバックエンドのコントローラに合わせている。
 * 送る前に全部のファイルを確かめ、1つでも送れないものがあれば何も送らない。
 */

import { createHash } from 'node:crypto';
import { put } from '@vercel/blob/client';
import { z } from 'zod';
import { wrap } from '../lib/api.mjs';
import { appendFile, checkLocalFile, readLocalFile, saveLocalFile } from '../lib/files.mjs';
import { fillRoute } from '../lib/route.mjs';

const IMAGES = ['png', 'jpg', 'jpeg', 'webp', 'gif'];
const ATTACHMENT_HINT = '大きいファイルは画面から登録してください';
/** API が一度に受け取れる大きさ。これを超える添付は、保管場所へ直接送ってから登録する */
const DIRECT_MB = 4;
const LARGE = { maxMb: 100, hint: '100MB を超えるファイルは、分けるか、Google ドライブなどに置いて URL を登録してください' };

/** target は targetId の意味、targetField は targetId を本文に入れるときの項目名。large があるものは 100MB まで送れる（field は登録するときの項目名）。 */
export const UPLOAD_TARGETS = {
  PROJECT: { label: 'プロジェクトの資料ファイル', route: 'POST /projects/:projectId/attachments', large: {} },
  PHASE: { label: 'フェーズの添付', target: 'フェーズID', route: 'POST /projects/:projectId/phases/:targetId/attachments', large: { field: 'phaseId' } },
  TASK: { label: 'タスクの添付', target: 'タスクID', route: 'POST /tasks/:targetId/attachments', large: { field: 'taskId' } },
  FLOW: { label: '業務フローの添付', target: 'フローID', route: 'POST /business-flows/:targetId/attachments', large: { field: 'flowId' } },
  INFORMATION_TYPE: { label: '情報種別の帳票', target: '情報種別ID', route: 'POST /information-types/:targetId/attachments', large: { field: 'informationTypeId' } },
  SCREEN_IMAGE: {
    label: '画面一覧の画面の画像',
    target: '画面ID',
    targetField: 'screenId',
    caption: true,
    extensions: IMAGES,
    route: 'POST /projects/:projectId/screen-images',
  },
  PAGE_SCREENSHOT: {
    label: '画面のスクリーンショット',
    target: '画面のパス。例: /orders/new',
    targetField: 'slug',
    caption: true,
    extensions: [...IMAGES, 'svg'],
    route: 'POST /projects/:projectId/page-screenshots/upload',
  },
  INGESTION: {
    label: 'ナレッジに取り込むファイル（戻り値をそのまま knowledge_ingest_start の files に渡す）',
    field: 'files',
    maxMb: 50,
    hint: '約4.5MBを超えるものは本番では受け取れないので、画面で資料ファイルに登録し、ATTACHMENT として取り込んでください',
    route: 'POST /projects/:projectId/ingestion-uploads',
  },
};

export const DOWNLOAD_ROUTES = {
  ATTACHMENT: 'GET /attachments/:id/file',
  SCREEN_IMAGE: 'GET /screen-images/:id/file',
  PAGE_SCREENSHOT: 'GET /page-screenshots/:id/file',
  KNOWLEDGE_DOCUMENT: 'GET /knowledge-documents/:id/file',
  INGESTION_FILE: 'GET /ingestion-files/:id/file',
  EXTERNAL_MATERIAL: 'GET /projects/:projectId/external-materials/:id/download-url',
};

const localPath = (what) => z.string().describe(`${what}（この Mac の中の場所。/ か ~/ から始める）`);

/** 大きさの理由で断られたときは、どうすればよいかを添える。 */
async function withSizeHint(hint, action) {
  try {
    return await action();
  } catch (error) {
    if (error.status === 413) throw new Error(`大きすぎて受け取れません。${hint}`);
    if (/大きすぎます/.test(error.message)) throw new Error(`${error.message}\n${hint}`);
    throw error;
  }
}

/** 期限つきの URL を直接読み書きする。別のサイトなので API キーは送らない。 */
async function storage(url, init) {
  const res = await fetch(url, init);
  if (!res.ok) throw new Error(`ファイルの保管場所が HTTP ${res.status} を返しました。期限切れのことがあるので、もう一度試してください`);
  return res;
}

/** 4MB を超えるファイルを、保管場所（Vercel Blob）へ直接送ってから登録する。 */
async function uploadLarge(call, { projectId, targetId }, { field }, file) {
  // 置き場所はプロジェクトごと。登録のときに、このプロジェクトのファイルかを確かめられる
  const pathname = `attachments/${projectId}/${file.filename}`;
  const { clientToken, access } = await call('POST', `/projects/${projectId}/blob/upload-token`, {
    body: {
      type: 'blob.generate-client-token',
      payload: { pathname, clientPayload: null, multipart: false },
    },
  });
  if (!clientToken) throw new Error(`この Brain Pro では ${DIRECT_MB}MB までしか受け取れません`);
  const blob = await put(pathname, file.bytes, {
    access,
    token: clientToken,
    contentType: file.mimeType,
  });
  return call('POST', `/projects/${projectId}/attachments/register-blob`, {
    body: {
      blobUrl: blob.url,
      filename: file.filename,
      mimeType: file.mimeType,
      size: file.bytes.length,
      ...(field ? { [field]: targetId } : {}),
    },
  });
}

export function registerTools(server, call) {
  server.tool(
    'file_upload',
    '手元のファイルを Brain Pro に登録する。1つ 100MB まで（画像は 4MB、INGESTION は 50MB まで）。送る前に全部を確かめ、送れないものがあれば何も送らない。' +
      '隠しファイル（. で始まる名前）は送れない。',
    {
      target: z
        .enum(Object.keys(UPLOAD_TARGETS))
        .describe('つける相手。' + Object.entries(UPLOAD_TARGETS).map(([key, { label }]) => `${key}=${label}`).join(' / ')),
      paths: z.array(localPath('ファイルの場所')).min(1).max(50).describe('送るファイル'),
      projectId: z.string().optional().describe('プロジェクトID（TASK・FLOW・INFORMATION_TYPE で 4MB 以下のときだけ省ける）'),
      targetId: z
        .string()
        .optional()
        .describe(
          'つける相手のID。必要なもの: ' +
            Object.entries(UPLOAD_TARGETS).flatMap(([key, { target }]) => (target ? [`${key}=${target}`] : [])).join(' / '),
        ),
      caption: z.string().optional().describe('画像の説明（SCREEN_IMAGE と PAGE_SCREENSHOT だけ）'),
    },
    wrap(async ({ target, paths, caption, ...ids }) => {
      const spec = UPLOAD_TARGETS[target];
      const { field = 'file', maxMb = DIRECT_MB, hint = ATTACHMENT_HINT } = spec.large ? { ...spec, ...LARGE } : spec;
      if (spec.target && !ids.targetId) throw new Error(`${target} には targetId（${spec.target}）が必要です`);
      if (caption !== undefined && !spec.caption) throw new Error(`${target} には caption を付けられません`);
      const [method, route] = fillRoute(spec.route, ids);
      const limits = { maxMb, extensions: spec.extensions };
      const checked = await withSizeHint(hint, () => Promise.all(paths.map((path) => checkLocalFile(path, limits))));
      const isLarge = ({ size }) => !!spec.large && size > DIRECT_MB * 1024 * 1024;
      if (!ids.projectId && checked.some(isLarge)) throw new Error('4MB を超えるファイルを送るには projectId が必要です');

      const uploaded = [];
      const failed = [];
      for (const path of paths) {
        try {
          const local = await readLocalFile(path, limits);
          if (isLarge({ size: local.bytes.length })) {
            uploaded.push(await uploadLarge(call, ids, spec.large, local));
            continue;
          }
          const body = appendFile(new FormData(), field, local);
          if (spec.targetField) body.append(spec.targetField, ids.targetId);
          if (caption !== undefined) body.append('caption', caption);
          const result = await withSizeHint(hint, () => call(method, route, { body }));
          uploaded.push(...(target === 'INGESTION' ? result.uploads.map((u) => ({ sourceType: 'UPLOAD', ...u })) : [result]));
        } catch (error) {
          failed.push({ path, error: error.message });
        }
      }
      if (uploaded.length === 0) throw new Error(failed.map(({ path, error }) => `${path}: ${error}`).join('\n'));
      return { uploaded, ...(failed.length ? { failed } : {}) };
    }),
  );

  server.tool(
    'file_text_get',
    'Brain Pro にある資料（PowerPoint / Word / Excel / CSV / テキスト）の中身を文字で読む。保存はしない。AI の料金はかからない。' +
      'PowerPoint はスライドごと、Excel はシートごとの表で返る。会議の資料は meeting_document_get の file.attachmentId を id に渡す。' +
      'PDF と画像は文字で返せないので、file_download で保存して読む。Google の資料は meeting_document_fetch で読む。',
    {
      id: z.string().describe('ファイルのID（attachmentId）'),
      offset: z.number().int().min(0).optional().describe('何文字目から読むか。続きは、前の結果の nextOffset を渡す（null なら終わり）'),
      limit: z.number().int().min(1).max(200000).optional().describe('一度に読む文字数。既定50000'),
    },
    wrap(({ id, offset, limit }) => call('GET', `/attachments/${id}/text`, { query: { offset, limit } })),
  );

  server.tool(
    'file_download',
    'Brain Pro にあるファイルを手元に保存する。すでにあるファイルは上書きしない。' +
      '外部リンクとして登録した資料は本体が無いので保存できない（record_list の type=attachment の url を見る）。',
    {
      kind: z
        .enum(Object.keys(DOWNLOAD_ROUTES))
        .describe(
          'ATTACHMENT=資料ファイル・添付 / SCREEN_IMAGE=画面一覧の画像 / PAGE_SCREENSHOT=ページ別スクリーンショット / ' +
            'KNOWLEDGE_DOCUMENT=ナレッジ文書の元のファイル / INGESTION_FILE=取り込んだ原本 / EXTERNAL_MATERIAL=LINE・Slack から登録した資料',
        ),
      id: z.string().describe('ファイルのID'),
      projectId: z.string().optional().describe('EXTERNAL_MATERIAL のとき必須: プロジェクトID'),
      savePath: localPath('保存先。ファイル名まで書くか、フォルダだけ書いて元の名前で保存する'),
    },
    wrap(async ({ kind, savePath, ...ids }) => {
      const [method, path] = fillRoute(DOWNLOAD_ROUTES[kind], ids);
      if (kind !== 'EXTERNAL_MATERIAL') {
        const { bytes, filename } = await call(method, path, { as: 'file' });
        return saveLocalFile(savePath, bytes, filename);
      }
      const { downloadUrl } = await call(method, path);
      const res = await storage(downloadUrl);
      return saveLocalFile(savePath, Buffer.from(await res.arrayBuffer()));
    }),
  );

  server.tool(
    'task_import_excel_ai',
    '手元の Excel（.xlsx / .xls、4MB まで）を AI に読ませ、大項目・中項目などの階層を読み取ってタスクをまとめて作る。' +
      '確認なしで登録される。同じ場所に同じ名前のタスクがあれば作らず、前に削除したタスクも作り直さない（戻り値の known）。AI の料金がかかる。' +
      'Backlog・Jira から書き出した CSV は task_import_csv を使う。',
    {
      projectId: z.string().describe('プロジェクトID'),
      path: localPath('Excel ファイルの場所'),
      instructions: z.string().optional().describe('AI への指示（例: 「大分類」の列をエピックにする）'),
    },
    wrap(async ({ projectId, path, instructions }) => {
      const body = appendFile(new FormData(), 'file', await readLocalFile(path, { maxMb: 4, extensions: ['xlsx', 'xls'] }));
      if (instructions) body.append('instructions', instructions);
      return call('POST', `/projects/${projectId}/tasks/import-excel-ai`, { body });
    }),
  );

  server.tool(
    'external_material_import',
    'LINE・Slack で受け取った資料（PDF / PPTX、50MB まで）を、どの発言のファイルかと一緒に登録し、ナレッジに取り込む。' +
      '同じ発言の同じファイルを送り直しても二重に登録されない。経過は record_get の type=external_material で見る。' +
      '読み取りに AI を使うので料金がかかる。ふつうの資料は file_upload を使う。',
    {
      projectId: z.string().describe('プロジェクトID'),
      path: localPath('PDF か PPTX の場所'),
      sourcePlatform: z.enum(['line', 'slack']).describe('受け取ったサービス'),
      sourceChannelId: z.string().describe('トークルーム・チャンネルのID'),
      sourceMessageId: z.string().describe('発言のID'),
      sourceFileId: z.string().describe('ファイルのID'),
    },
    wrap(async ({ projectId, path, ...source }) => {
      const file = await readLocalFile(path, { maxMb: 50, extensions: ['pdf', 'pptx'] });
      const { importId, upload } = await call('POST', `/projects/${projectId}/external-materials/prepare`, {
        body: {
          idempotencyKey: Object.values(source).join(':'),
          ...source,
          filename: file.filename,
          mimeType: file.mimeType,
          size: file.bytes.length,
          contentSha256: createHash('sha256').update(file.bytes).digest('hex'),
        },
      });
      // upload が無いのは、前に本体まで届いているとき。
      if (upload) await storage(upload.uploadUrl, { method: 'PUT', headers: { 'Content-Type': file.mimeType }, body: file.bytes });
      return call('POST', `/projects/${projectId}/external-materials/${importId}/finalize`);
    }),
  );
}
