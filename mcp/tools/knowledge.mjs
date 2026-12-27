/**
 * ナレッジグラフ バッチ取り込み（文書ファイル群 → Claude 抽出 → ナレッジグラフ）
 *
 * プロジェクトに溜まった文書ファイル群（アップロード済 Blob / 既存添付 / Drive）をバッチで読み、
 * Claude で実体・自動タグ・関係を抽出してナレッジグラフを自動生成する機能の MCP 露出。
 * 取り込みは2階層（IngestionBatch → IngestionFile）で、各ファイル単位の細かいステータス・
 * 試行回数・エラーを保持し、個別リトライ／再開できる（spec §7）。
 *
 * ── ツール ──────────────────────────────────────────────────────────
 *   knowledge_ingest_start     バッチ作成（ソース＋ファイル指定 → 各ファイルにジョブ投入）
 *   knowledge_batch_status     バッチ詳細（files 込みの細かいステータス）をポーリング取得
 *   knowledge_batch_control    バッチの再開・中止
 *   knowledge_file_retry       失敗ファイルの個別リトライ（ジョブ再投入。MERGE は冪等で安全）
 *   knowledge_graph_query      ナレッジグラフ取得（q 無し＝全体 / q 有り＝部分一致 search）
 *   knowledge_graph_pending    グラフにまだつながっていない文書の一覧
 *   knowledge_graph_write      文書1件のタグ・実体・関係をグラフに書く（AI の料金なし）
 *   knowledge_node_merge       重複したノードの統合
 *   knowledge_library_search   RAG・文書・ノード・チャット・資料の横断検索
 *   knowledge_item_folders_set 項目を入れるフォルダの設定
 *
 * ノード・関係・文書・フォルダの更新と削除、設定、フォルダのひな形、読み取りのやり直しは records.mjs（record_*）。
 *
 * 手元のファイルを取り込むときは、file_upload（target=INGESTION。files.mjs）で先に送り、その戻り値を
 *   UPLOAD ソースとして渡す。素材を溜めるだけで Claude を呼ばない運用は
 *   options.aiExtractionEnabled=false で（課金ガード, spec §6）。
 */

import { z } from 'zod';
import { wrap } from '../lib/api.mjs';

const sourceFileSchema = z.object({
  sourceType: z
    .enum(['UPLOAD', 'ATTACHMENT', 'DRIVE'])
    .describe(
      'ソース種別。UPLOAD=アップロード済（blobUrl 必須） / ATTACHMENT=既存添付（sourceRef=attachmentId） / DRIVE=Google Drive（sourceRef=driveFileId。record_list の type=drive_file で調べる）',
    ),
  filename: z.string().describe('ファイル名（拡張子で型判定に使われる）'),
  sourceRef: z
    .string()
    .optional()
    .describe('attachmentId / driveFileId。UPLOAD のときは不要'),
  displayName: z.string().optional().describe('表示名（任意）'),
  mimeType: z.string().optional().describe('MIME タイプ（例: application/pdf）'),
  size: z.number().int().optional().describe('サイズ（bytes, 任意）'),
  blobUrl: z
    .string()
    .optional()
    .describe('原本の URL。UPLOAD では必須（file_upload の戻り値の blobUrl）'),
});

const libraryItemType = z
  .enum(['RAG', 'KNOWLEDGE_DOCUMENT', 'KNOWLEDGE_NODE', 'CHAT', 'RESOURCE'])
  .describe('RAG=索引 / KNOWLEDGE_DOCUMENT=文書 / KNOWLEDGE_NODE=グラフのノード / CHAT=連携したチャット / RESOURCE=外部資料');

export function registerTools(server, call) {
  server.tool(
    'knowledge_ingest_start',
    '文書ファイル群のバッチ取り込みを開始する（edit 権限）。' +
      'ソース＋ファイルを指定して IngestionBatch を作成し、各 IngestionFile に取り込みジョブ（KG_INGEST_FILE / ' +
      'ZIP は KG_EXPAND_ARCHIVE）を投入する。戻り値は files 込みのバッチ詳細（各ファイルの status を持つ）。' +
      '進捗は knowledge_batch_status でポーリングする。' +
      'ソース種別: UPLOAD（file_upload の target=INGESTION で送ったファイル。戻り値をそのまま渡す）/ ATTACHMENT（既存添付。sourceRef=attachmentId）/ ' +
      'DRIVE（Google Drive。sourceRef=driveFileId）。' +
      'options でプロジェクトの課金ガード設定をバッチ単位に上書きできる（料金抑制）: ' +
      '{ aiExtractionEnabled?: boolean（Claude による抽出。false で素材だけ溜める）, ' +
      'ocrEnabled?: boolean（画像/スキャンPDF を vision で読む）, model?: string（抽出モデル） }。' +
      'POST /api/projects/:projectId/ingestion-batches。',
    {
      projectId: z.string().describe('取り込み先プロジェクトID'),
      files: z
        .array(sourceFileSchema)
        .min(1)
        .describe('取り込むファイル群（1件以上）。各ファイルは sourceType と filename が必須'),
      name: z
        .string()
        .optional()
        .describe('バッチ名（未指定なら「取り込み <件数>件」が補完される）'),
      options: z
        .record(z.unknown())
        .optional()
        .describe(
          'バッチ単位の抽出オプション（プロジェクト設定を上書き）。' +
            '{ aiExtractionEnabled?, ocrEnabled?, model?, imagingMode? } など。' +
            '未指定ならプロジェクトのナレッジ設定を継承する',
        ),
    },
    wrap(({ projectId, files, name, options }) =>
      call('POST', `/projects/${projectId}/ingestion-batches`, {
        body: {
          files,
          ...(name !== undefined ? { name } : {}),
          ...(options !== undefined ? { options } : {}),
        },
      }),
    ),
  );

  server.tool(
    'knowledge_batch_status',
    'バッチ取り込みの詳細状況を取得する（view 権限。ポーリング用）。' +
      'バッチの status（PENDING/EXPANDING/RUNNING/PARTIAL/SUCCEEDED/FAILED/CANCELLED）と件数カウンタ、' +
      'および各 IngestionFile の status（PENDING/FETCHING/EXPANDING/PREPROCESSING/EXTRACTING/MERGING/' +
      'SUCCEEDED/FAILED/SKIPPED）・step・progress・attempts・error・knowledgeDocumentId を返す。' +
      'FAILED のファイルは knowledge_file_retry で個別再投入できる（バッチごとの再開・中止は ' +
      'knowledge_batch_control）。' +
      'GET /api/ingestion-batches/:id。',
    {
      batchId: z.string().describe('バッチID（knowledge_ingest_start の戻り id）'),
    },
    wrap(({ batchId }) => call('GET', `/ingestion-batches/${batchId}`)),
  );

  server.tool(
    'knowledge_file_retry',
    '失敗（または stale）した個別ファイルの取り込みを手動リトライする（edit 権限）。' +
      '当該ファイルの BackgroundJob を再投入する（FAILED→QUEUED、attempts は積み増し）。' +
      'グラフへの MERGE は冪等なので、同じファイルを再処理してもノード/エッジは重複しない。' +
      '戻り値は再投入後の IngestionFile。バッチ全体の未処理/失敗をまとめて再開したい場合は ' +
      'knowledge_batch_control（action=RESUME）を使う。' +
      'POST /api/ingestion-files/:id/retry。',
    {
      fileId: z
        .string()
        .describe('取り込みファイルID（knowledge_batch_status の files[].id）'),
    },
    wrap(({ fileId }) => call('POST', `/ingestion-files/${fileId}/retry`, { body: {} })),
  );

  server.tool(
    'knowledge_graph_query',
    'ナレッジグラフを取得する（view 権限）。' +
      'q を省略すると全体（{ nodes, edges, documents, mentions }）を返す: nodes=タグ(TAG)/実体(ENTITY) のノード、' +
      'edges=ノード間の関係（KnowledgeRelation）、documents=文書、mentions=どの文書にどのノードが出てくるか。' +
      'q を指定するとラベル/タイトルの部分一致 search 結果を返す。' +
      'ノードの mentions（出典文書＋snippet）の詳細は record_get（type=knowledge_node）。' +
      'q 無し → GET /api/projects/:projectId/knowledge/graph、' +
      'q 有り → GET /api/projects/:projectId/knowledge/search?q=。',
    {
      projectId: z.string().describe('プロジェクトID'),
      q: z
        .string()
        .optional()
        .describe('検索クエリ（ラベル/タイトル部分一致）。省略でグラフ全体を取得'),
    },
    wrap(({ projectId, q }) =>
      q !== undefined && q !== ''
        ? call('GET', `/projects/${projectId}/knowledge/search`, { query: { q } })
        : call('GET', `/projects/${projectId}/knowledge/graph`),
    ),
  );

  server.tool(
    'knowledge_graph_pending',
    'まだナレッジグラフにつながっていない文書と、つないだあとに文が変わった文書の一覧を取得する。' +
      '1件ずつ knowledge_graph_write で書けば、グラフを最新にできる。',
    { projectId: z.string().describe('プロジェクトID') },
    wrap(({ projectId }) => call('GET', `/projects/${projectId}/knowledge/graph/pending`)),
  );

  server.tool(
    'knowledge_graph_write',
    '文書1件から読み取ったタグ・実体・関係を、ナレッジグラフにつなぐ（edit 権限）。その文書の前の分は入れ替わる。' +
      '読み取りは呼び出す側の AI が行うので、Brain Pro の AI の料金はかからない。' +
      '本文は record_get（type=knowledge_document）の contentText。' +
      '先に knowledge_graph_query で今ある名前を見て、同じものは同じ名前で渡す（同じ名前なら、今あるノードにつながる）。' +
      'Brain Pro の AI に読ませるときは record_action（type=knowledge_document_extract）。',
    {
      documentId: z.string().describe('文書ID'),
      tags: z.array(z.string()).optional().describe('主題のタグ（短い名詞。例: 見積）'),
      entities: z
        .array(
          z.object({
            label: z.string().describe('名前（例: 基幹システム）'),
            kind: z
              .enum(['PERSON', 'SYSTEM', 'ORG', 'CONCEPT', 'PRODUCT', 'EVENT', 'LOCATION', 'TERM', 'OTHER'])
              .optional()
              .describe('種類'),
            description: z.string().optional().describe('1〜2文の説明'),
          }),
        )
        .optional()
        .describe('文書に出てくるもの'),
      relations: z
        .array(
          z.object({
            from: z.string().describe('元の名前'),
            to: z.string().describe('先の名前'),
            label: z.string().optional().describe('関係（短い動詞。例: 値を渡す）'),
          }),
        )
        .optional()
        .describe('ものどうしの関係。from / to は entities か、今あるノードの名前'),
    },
    wrap(({ documentId, ...body }) => call('PUT', `/knowledge-documents/${documentId}/graph`, { body })),
  );

  server.tool(
    'knowledge_batch_control',
    '取り込みバッチを再開または中止する（edit 権限）。',
    {
      batchId: z.string().describe('バッチID（一覧は record_list の type=ingestion_batch）'),
      action: z
        .enum(['RESUME', 'CANCEL'])
        .describe('RESUME=未処理・失敗のファイルをもう一度流す / CANCEL=まだ始まっていないファイルを取りやめる'),
    },
    wrap(({ batchId, action }) =>
      action === 'RESUME'
        ? call('POST', `/ingestion-batches/${batchId}/resume`)
        : call('POST', `/ingestion-batches/${batchId}/cancel`),
    ),
  );

  server.tool(
    'knowledge_node_merge',
    '同じものを指す2つのナレッジノードを1つにまとめる（id のノードを targetNodeId に統合し、id は消える）。取り消せない。',
    {
      id: z.string().describe('統合して消すノードのID'),
      targetNodeId: z.string().describe('残すノードのID'),
    },
    wrap(({ id, targetNodeId }) => call('POST', `/knowledge-nodes/${id}/merge`, { body: { targetNodeId } })),
  );

  server.tool(
    'knowledge_library_search',
    'ナレッジライブラリ（RAG索引・文書・ノード・チャット・資料）を横断検索する。q を省略すると一覧になる。',
    {
      projectId: z.string().describe('プロジェクトID'),
      q: z.string().optional().describe('検索語'),
      itemTypes: z.array(libraryItemType).optional().describe('種類で絞り込む（省略で全部）'),
      folderId: z.string().optional().describe('フォルダで絞り込む（record_list の type=knowledge_folder で取得）'),
      unclassified: z.boolean().optional().describe('true で、どのフォルダにも入っていないものだけ'),
      limit: z.number().int().min(1).max(100).optional().describe('件数（1〜100）'),
    },
    wrap(({ projectId, itemTypes, ...query }) =>
      call('GET', `/projects/${projectId}/knowledge-library/search`, {
        query: { ...(itemTypes?.length ? { itemTypes: itemTypes.join(',') } : {}), ...query },
      }),
    ),
  );

  server.tool(
    'knowledge_item_folders_set',
    'ナレッジライブラリの項目を入れるフォルダを設定する（渡した一覧に置き換わる。空配列で未分類に戻す）。' +
      'フォルダの作成・改名・削除は record_*（type=knowledge_folder）。',
    {
      projectId: z.string().describe('プロジェクトID'),
      itemType: libraryItemType,
      itemId: z.string().describe('項目のID（knowledge_library_search で取得）'),
      folderIds: z.array(z.string()).describe('フォルダIDの完全なリスト'),
    },
    wrap(({ projectId, itemType, itemId, folderIds }) =>
      call('PUT', `/projects/${projectId}/knowledge-library/items/${itemType}/${itemId}/folders`, {
        body: { folderIds },
      }),
    ),
  );
}
