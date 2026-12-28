/**
 * 汎用レコード操作（専用ツールの無い、単純な一覧・作成・更新・削除をまとめて扱う）
 *
 * 1ルート1ツールにすると、ツールの一覧だけで会話の枠を使ってしまう。
 * そこで「種類（type）→ ルート」の表を1つ持ち、5つのツール（list / get / create / update / delete）で共有する。
 * 一覧でも更新でもない1回きりの操作（やり直し・適用など）は RECORD_ACTIONS に置き、record_action で行う。
 * 専用ツールがある操作はこの表に入れない（例: タスクの更新は task_update）。
 *
 * 入れてはいけないもの: 会社・プロジェクト・メンバー・招待・APIキー・トークン・個人/会社の設定・
 * 認証情報を持つ接続（GitHub / DB / 外部トラッカー / Webhook。扱える操作だけ connections.mjs にある）。
 * 道具にしないルートは、理由をつけて ../excluded_routes.mjs に書く。
 *
 * ルートの :projectId / :parentId / :id は、ツールの同名の引数で埋める。parentId の意味は parent に書く。
 */

import { z } from 'zod';
import { wrap } from '../lib/api.mjs';
import { describeRoute } from '../lib/openapi.mjs';
import { fillRoute } from '../lib/route.mjs';

const ACTIONS = ['list', 'get', 'create', 'update', 'delete'];

/** /projects/:projectId/<path> で一覧・作成、/<path>/:id で更新・削除する、よくある形。 */
function resource(label, path, only = ACTIONS, updateMethod = 'PATCH') {
  const routes = {
    list: `GET /projects/:projectId/${path}`,
    get: `GET /${path}/:id`,
    create: `POST /projects/:projectId/${path}`,
    update: `${updateMethod} /${path}/:id`,
    delete: `DELETE /${path}/:id`,
  };
  return { label, ...Object.fromEntries(only.map((action) => [action, routes[action]])) };
}

const LIST_CREATE_EDIT = ['list', 'create', 'update', 'delete'];
const EDIT = ['update', 'delete'];

export const RECORD_TYPES = {
  // 現状把握・分析
  asis_memo: resource('ASISメモ', 'asis-memos', LIST_CREATE_EDIT),
  issue_tree: resource('イシューツリー', 'issue-trees', EDIT, 'PUT'),
  issue_node: resource('全ツリーのイシューノード', 'issue-nodes', ['list']),
  issue_node_verification: {
    label: 'イシューノードの検証結果と根拠',
    parent: 'ツリーID',
    update: 'PUT /issue-trees/:parentId/nodes/:id/verification',
  },
  gap: resource('GAP', 'gap-items', ['get', 'delete']),
  overview_matrix: resource('俯瞰マトリクス', 'overview-matrices'),

  // 業務フロー
  flow_folder: resource('フローのフォルダ', 'flow-folders', LIST_CREATE_EDIT),
  flow_definition: resource('全フローの業務定義', 'flow-definitions', ['list']),
  flow_annotation: {
    label: 'フローの付箋・枠',
    parent: 'フローID',
    list: 'GET /business-flows/:parentId/annotations',
    create: 'POST /business-flows/:parentId/annotations',
    update: 'PATCH /business-flows/:parentId/annotations/:id',
    delete: 'DELETE /business-flows/:parentId/annotations/:id',
  },
  flow_node_link: {
    label: '工程から別フローへの入出力リンク',
    parent: 'ノードID',
    list: 'GET /business-flows/nodes/:parentId/links',
    create: 'POST /business-flows/nodes/:parentId/links',
    delete: 'DELETE /business-flows/node-links/:id',
  },
  flow_child_link: {
    label: '工程と子フローの紐付け（id はノードID。子フローは残る）',
    parent: 'フローID',
    delete: 'DELETE /business-flows/:parentId/nodes/:id/child-flow',
  },
  page_screenshot: resource('画面のスクリーンショット', 'page-screenshots', EDIT),
  screen: resource('画面一覧の画面（目的・項目・操作・決まりごとなどの仕様）', 'screens'),
  screen_image: resource('画面一覧の画像（登録は file_upload）', 'screen-images', EDIT),
  screen_link_options: {
    label: '画面につなげるロール・要求・フロー・テーブルの候補（id=プロジェクトID）',
    get: 'GET /projects/:id/screens/link-options',
  },

  // DFD・関係性マップ・図
  dfd_node: resource('DFDのノード', 'dfd-nodes', EDIT),
  dfd_dataflow: resource('DFDの矢印', 'dfd-flows', EDIT),
  dfd_annotation: {
    ...resource('DFDの付箋', 'dfd-annotations', EDIT),
    parent: 'DFD図ID',
    list: 'GET /dfd-diagrams/:parentId/annotations',
    create: 'POST /dfd-diagrams/:parentId/annotations',
  },
  data_object: resource('データオブジェクト', 'data-objects', ['delete']),
  data_object_relation: resource('オブジェクトの関係線', 'data-object-relations', EDIT),
  data_object_annotation: resource('関係性マップの付箋・枠', 'data-object-annotations', ['list', ...EDIT]),
  diagram_element: resource('図に置いた画像・文字・図形', 'diagram-elements', LIST_CREATE_EDIT),
  node_attachment: resource('図のノードに付けた添付', 'node-attachments', LIST_CREATE_EDIT),
  image_board: resource('業務イメージボード', 'image-boards'),

  // データカタログ
  table: resource('テーブル', 'tables', ['delete']),
  column: {
    label: 'カラム',
    parent: 'テーブルID',
    list: 'GET /tables/:parentId/columns',
    delete: 'DELETE /tables/:parentId/columns/:id',
  },
  table_csv_template: { label: 'テーブルを取り込む CSV のひな形（引数なし）', list: 'GET /tables/import/csv/template' },
  crud_mapping: { label: 'CRUDの登録', delete: 'DELETE /tables/crud-mappings/:id' },
  table_status: {
    label: 'テーブルのステータス',
    parent: 'テーブルID',
    list: 'GET /projects/:projectId/table-statuses',
    create: 'POST /tables/:parentId/statuses',
    update: 'PUT /statuses/:id',
    delete: 'DELETE /statuses/:id',
  },
  api_endpoint: resource('システムのAPI', 'api-endpoints', ['list', ...EDIT], 'PUT'),

  // TOBE・要求・ロードマップ
  tobe_vision: resource('TOBEビジョン', 'tobe-visions', EDIT),
  tobe_roadmap: resource('TOBEロードマップの行', 'tobe-roadmaps', EDIT),
  roadmap_phase: resource('ロードマップのフェーズ（name・order のほか、period=時期「2026/04〜2027/03」、budget=予算（円の数値）、budgetNote=内訳）', 'roadmap-phases', LIST_CREATE_EDIT),
  requirement: resource('要求', 'requirements', ['delete']),

  // 推進
  task_comment: {
    ...resource('タスクのコメント（更新・削除は投稿者だけ）', 'task-comments', EDIT, 'PUT'),
    parent: 'タスクID',
    list: 'GET /tasks/:parentId/comments',
    create: 'POST /tasks/:parentId/comments',
  },
  risk_category: resource('リスクカテゴリ', 'risk-categories', ['create', ...EDIT]),
  stakeholder: resource('ステークホルダー', 'stakeholders', ['delete']),
  stakeholder_assignment: resource('全ステークホルダーの担当領域（RACI）', 'stakeholder-assignments', ['list']),
  interest_row: resource('関心ごとマトリクスの行', 'interest-rows', LIST_CREATE_EDIT),
  meeting: resource('会議体', 'meetings', EDIT),
  meeting_occurrence: resource('実会議（議事録）', 'meeting-occurrences', ['get', ...EDIT]),
  inquiry: resource('確認事項・ご意見', 'inquiries', ['get', 'create', ...EDIT]),
  decision: resource('決定の記録', 'decisions', ['get', 'create', ...EDIT]),
  report_calendar: resource('報告カレンダー', 'report-calendars', LIST_CREATE_EDIT),
  daily_digest: resource('日次ダイジェスト', 'daily-digests', EDIT),
  kpi: resource('KPI', 'kpis', ['delete']),
  adoption_status: resource('導入状況', 'adoption-statuses', ['delete']),
  phase: resource('方法論フェーズ', 'phases', ['get', 'create', 'delete']),
  charter_related: {
    label: '背景・目的につながる要求・GAP・制約・リスク・KPI などの件数（id=プロジェクトID）',
    get: 'GET /projects/:id/charter/related',
  },

  // マスタ
  sub_project: resource('領域', 'sub-projects', EDIT, 'PUT'),
  role: resource('ロール', 'roles', EDIT),
  role_lane_height: { label: 'フロー図のレーンの高さ（id=ロールID）', update: 'PUT /roles/:id/lane-height' },
  system: resource('システム', 'systems', EDIT),
  constraint: resource('制約・前提', 'constraints', EDIT),
  information_type: resource('情報種別', 'information-types', EDIT),
  data_source_location: resource('一次データの所在', 'data-source-locations', EDIT),
  glossary_term: resource('用語', 'glossary-terms', ['delete']),
  glossary_mapping: resource('用語対応', 'glossary-term-mappings', EDIT),
  product: resource('商品', 'products', LIST_CREATE_EDIT),
  supplier: resource('仕入先', 'suppliers', LIST_CREATE_EDIT),
  demand_data: resource('需要データ', 'demand-data', LIST_CREATE_EDIT),

  // 添付（ファイル本体は file_upload / file_download）
  attachment: resource('プロジェクトの資料ファイル', 'attachments', ['list', ...EDIT], 'PUT'),
  phase_attachment: {
    label: 'フェーズの添付',
    parent: 'フェーズID',
    list: 'GET /projects/:projectId/phases/:parentId/attachments',
  },
  task_attachment: { label: 'タスクの添付', parent: 'タスクID', list: 'GET /tasks/:parentId/attachments' },
  flow_attachment: { label: 'フローの添付', parent: 'フローID', list: 'GET /business-flows/:parentId/attachments' },
  information_type_attachment: {
    label: '情報種別の帳票（create は外部リンクの登録。ファイルは file_upload）',
    parent: '情報種別ID',
    list: 'GET /information-types/:parentId/attachments',
    create: 'POST /information-types/:parentId/attachments/link',
  },

  // ナレッジ
  knowledge_node: resource('ナレッジノード', 'knowledge-nodes', ['get', ...EDIT]),
  knowledge_relation: resource('ナレッジの関係', 'knowledge-relations', EDIT),
  knowledge_document: {
    ...resource('ナレッジ文書（全文は get の contentText）', 'knowledge-documents', ['get', ...EDIT]),
    list: 'GET /projects/:projectId/knowledge/documents',
  },
  knowledge_document_page: {
    label: 'ナレッジ文書のページ',
    parent: 'ナレッジ文書ID',
    list: 'GET /knowledge-documents/:parentId/pages',
  },
  knowledge_document_position: {
    label: 'ナレッジ文書のグラフ上の位置（id=文書ID）',
    update: 'PATCH /knowledge-documents/:id/position',
  },
  knowledge_folder: {
    label: 'ナレッジライブラリのフォルダ',
    list: 'GET /projects/:projectId/knowledge-folders',
    create: 'POST /projects/:projectId/knowledge-folders',
    update: 'PATCH /projects/:projectId/knowledge-folders/:id',
    delete: 'DELETE /projects/:projectId/knowledge-folders/:id',
  },
  knowledge_folder_delete_preview: {
    label: 'フォルダを消すと何が外れるか（projectId も必要）',
    get: 'GET /projects/:projectId/knowledge-folders/:id/delete-preview',
  },
  knowledge_folder_item: {
    label: 'フォルダに入れる項目（今ある項目は残る）',
    parent: 'フォルダID',
    create: 'POST /projects/:projectId/knowledge-folders/:parentId/items',
  },
  knowledge_folder_template: {
    label: 'フォルダ構成のひな形（会社で共有。create は今のフォルダ構成を保存）',
    list: 'GET /projects/:projectId/knowledge-folder-templates',
    create: 'POST /projects/:projectId/knowledge-folder-templates',
    update: 'PATCH /projects/:projectId/knowledge-folder-templates/:id',
    delete: 'DELETE /projects/:projectId/knowledge-folder-templates/:id',
  },
  knowledge_settings: {
    label: 'ナレッジの取り込み設定（AI抽出・OCRを使うかなど。id=プロジェクトID）',
    get: 'GET /projects/:id/knowledge/settings',
    update: 'PUT /projects/:id/knowledge/settings',
  },
  rag_document: { label: '検索用の索引（RAG）の文書', list: 'GET /projects/:projectId/rag/documents' },

  // 取り込みの元と経過
  ingestion_batch: resource('取り込みバッチ', 'ingestion-batches', ['list']),
  ingestion_source_attachment: {
    label: '取り込みに使える資料ファイル',
    list: 'GET /projects/:projectId/ingestion-sources/attachments',
  },
  drive_file: {
    label: 'Google ドライブのファイル（外部へ通信する。個人のアカウントをつないでいなければフォルダの指定が必要）',
    list: 'GET /projects/:projectId/drive/files',
  },
  external_material: {
    label: 'LINE・Slack から登録した資料の状態（projectId も必要）',
    get: 'GET /projects/:projectId/external-materials/:id',
  },
};

/** 一覧・作成・更新・削除のどれでもない、1回きりの操作。 */
export const RECORD_ACTIONS = {
  phase_transition: {
    label: '方法論フェーズの状態を進める（data.status: NOT_STARTED|IN_PROGRESS|BLOCKED|APPROVED|DONE）',
    route: 'POST /phases/:id/transition',
  },
  knowledge_folder_template_apply: {
    label: 'フォルダ構成のひな形をプロジェクトに当てる（今あるフォルダは残る。projectId も必要）',
    route: 'POST /projects/:projectId/knowledge-folder-templates/:id/apply',
  },
  knowledge_document_extract: {
    label: 'ナレッジ文書を AI に読ませ直して、グラフに足す（AI の料金がかかる）',
    route: 'POST /knowledge-documents/:id/extract',
  },
  knowledge_document_page_retry: {
    label: '読み取りに失敗したナレッジ文書のページのやり直し（id=ページID。AI の料金がかかる）',
    route: 'POST /knowledge-document-pages/:id/retry',
  },
  ingestion_file_skip: {
    label: '取り込みファイルを飛ばす（data.reason に理由）',
    route: 'POST /ingestion-files/:id/skip',
  },
  job_retry: {
    label: '失敗したジョブのやり直し（AI を使うジョブなら料金がかかる）',
    route: 'POST /jobs/:id/retry',
  },
  job_resume: {
    label: '止まった資料の取り込みを、終わっていないページから再開（id=親ジョブID。projectId も必要。AI の料金がかかる）',
    route: 'POST /projects/:projectId/jobs/:id/resume',
  },
  page_screenshot_import: {
    label:
      'GitHub の docs/screenshots/ から画面画像を取り込む（id=プロジェクトID。外部へ通信する。' +
      '元のファイルが消えた画像は Brain Pro からも消える）',
    route: 'POST /projects/:id/page-screenshots/import',
  },
};

/** 関連付けをまるごと置き換えるルート。ids は field の名前で送る。 */
export const RECORD_LINKS = {
  flow_stakeholders: {
    label: '業務フローの担当者（id=フローID, ids=ステークホルダーID）',
    route: 'PUT /business-flows/:id/stakeholders',
    field: 'stakeholderIds',
  },
  meeting_stakeholders: {
    label: '会議体の出席者（id=会議ID, ids=ステークホルダーID）',
    route: 'PUT /meetings/:id/stakeholders',
    field: 'stakeholderIds',
  },
  meeting_sub_projects: {
    label: '会議体の対象領域（id=会議ID, ids=領域ID）',
    route: 'PUT /meetings/:id/sub-projects',
    field: 'subProjectIds',
  },
  kpi_information_types: {
    label: 'KPIの測定対象（id=KPI ID, ids=情報種別ID）',
    route: 'PUT /kpis/:id/information-types',
    field: 'informationTypeIds',
  },
  information_type_tables: {
    label: '帳票に結ぶカタログ表（id=帳票（情報種別）ID, ids=テーブルID）',
    route: 'PATCH /information-types/:id',
    field: 'tableIds',
  },
  flow_edge_api_endpoints: {
    label: '矢印が使うAPI（id=エッジID, ids=APIのID。record_list の api_endpoint で取得）',
    route: 'PUT /flow-edges/:id/api-links',
    field: 'apiEndpointIds',
  },
  role_order: {
    label: 'ロール（レーン）の並び順（id=プロジェクトID, ids=全ロールIDを上から順に）',
    route: 'PUT /roles/project/:id/order',
    field: 'roleIds',
  },
};

const typesFor = (action) => Object.keys(RECORD_TYPES).filter((type) => RECORD_TYPES[type][action]);

const typeList = (action) =>
  '種類: ' + typesFor(action).map((type) => `${type}=${RECORD_TYPES[type].label}`).join(' / ') + '。';

const projectId = z.string().optional().describe('プロジェクトID（一覧・作成と、knowledge_folder で始まる種類で使う）');
const parentIdFor = (action) =>
  z
    .string()
    .optional()
    .describe(
      '親のID。必要な種類: ' +
        typesFor(action)
          .filter((type) => RECORD_TYPES[type][action].includes(':parentId'))
          .map((type) => `${type}=${RECORD_TYPES[type].parent}`)
          .join(' / '),
    );

export function registerTools(server, call, describe = describeRoute) {
  const inputs = async (route) => {
    const [method, path] = route.split(' ');
    try {
      const { query, body } = (await describe(method, path)) ?? {};
      return [body && `項目（* は必須）: ${body}`, query && `filter: ${query}`].filter(Boolean).join('\n');
    } catch {
      return '';
    }
  };

  /** 400 は項目名や値の誤りなので、使える項目を添えて返す。 */
  const request = async (route, args, options, parent) => {
    const [method, path] = fillRoute(route, args, { parentId: parent });
    try {
      return await call(method, path, ...(options ? [options] : []));
    } catch (error) {
      const hint = error?.status === 400 ? await inputs(route) : '';
      throw hint ? new Error(`${error.message}\n${hint}`) : error;
    }
  };
  const send = (action, args, options) => {
    const { [action]: route, parent } = RECORD_TYPES[args.type];
    return request(route, args, options, parent);
  };

  const write = (action, field) =>
    wrap(async (args) => {
      const body = args[field];
      if (Object.keys(body).length > 0) return send(action, args, { body });
      return {
        message: `何も送っていません。${field} に次の項目を入れてください`,
        fields: await inputs(RECORD_TYPES[args.type][action]),
      };
    });

  server.tool(
    'record_list',
    '専用の一覧ツールが無い種類のレコードを一覧する。' + typeList('list'),
    {
      type: z.enum(typesFor('list')).describe('種類'),
      projectId,
      parentId: parentIdFor('list'),
      filter: z
        .record(z.union([z.string(), z.number(), z.boolean()]))
        .optional()
        .describe(
          '絞り込み。必須: diagram_element は diagramKind（FLOW|DFD|OBJECT_MAP）と diagramId、node_attachment は nodeKind と nodeId。' +
            '任意: rag_document は featureType / scopeLevel / limit、drive_file は folderId か folderUrl / q',
        ),
    },
    wrap(({ filter, ...args }) => send('list', args, { query: filter })),
  );

  server.tool(
    'record_get',
    '専用の取得ツールが無い種類のレコードを 1 件取得する。' + typeList('get'),
    { type: z.enum(typesFor('get')).describe('種類'), id: z.string().describe('レコードのID'), projectId },
    wrap((args) => send('get', args)),
  );

  server.tool(
    'record_create',
    '専用の作成ツールが無い種類のレコードを作成する。data を {} にすると、登録できる項目の一覧を返す（何も作らない）。' +
      typeList('create'),
    {
      type: z.enum(typesFor('create')).describe('種類'),
      projectId,
      parentId: parentIdFor('create'),
      data: z.record(z.any()).describe('登録する項目'),
    },
    write('create', 'data'),
  );

  server.tool(
    'record_update',
    '専用の更新ツールが無い種類のレコードを部分更新する（送った項目だけ変わる）。' +
      'patch を {} にすると、変更できる項目の一覧を返す（何も変えない）。' +
      typeList('update'),
    {
      type: z.enum(typesFor('update')).describe('種類'),
      id: z.string().describe('レコードのID'),
      projectId,
      parentId: parentIdFor('update'),
      patch: z.record(z.any()).describe('変更する項目'),
    },
    write('update', 'patch'),
  );

  server.tool(
    'record_delete',
    '専用の削除ツールが無い種類のレコードを削除する。取り消せないので、消してよいか確かめてから呼ぶ。' +
      typeList('delete'),
    {
      type: z.enum(typesFor('delete')).describe('種類'),
      id: z.string().describe('レコードのID'),
      projectId,
      parentId: parentIdFor('delete'),
    },
    wrap((args) => send('delete', args)),
  );

  server.tool(
    'record_action',
    'レコードに対する1回きりの操作（やり直し・適用・状態を進めるなど）を行う。種類: ' +
      Object.entries(RECORD_ACTIONS).map(([type, { label }]) => `${type}=${label}`).join(' / ') +
      '。',
    {
      type: z.enum(Object.keys(RECORD_ACTIONS)).describe('操作の種類'),
      id: z.string().describe('対象のID'),
      projectId,
      data: z.record(z.any()).optional().describe('操作に添える項目（種類の説明に data. とあるもの）'),
    },
    wrap(({ data, ...args }) => request(RECORD_ACTIONS[args.type].route, args, data && { body: data })),
  );

  server.tool(
    'record_links_set',
    '関連付けをまるごと置き換える（ids に無いものは外れる。role_order は並び順）。種類: ' +
      Object.entries(RECORD_LINKS).map(([type, { label }]) => `${type}=${label}`).join(' / ') +
      '。',
    {
      type: z.enum(Object.keys(RECORD_LINKS)).describe('種類'),
      id: z.string().describe('対象のID'),
      ids: z.array(z.string()).describe('関連付けるIDの完全なリスト'),
    },
    wrap(({ type, id, ids }) => {
      const { route, field } = RECORD_LINKS[type];
      const [method, path] = fillRoute(route, { id });
      return call(method, path, { body: { [field]: ids } });
    }),
  );
}
