/**
 * 業務フロー（ASIS/TOBE スイムレーン・業務定義）
 */

import { z } from 'zod';
import { wrap } from '../lib/api.mjs';
import { fillRoute } from '../lib/route.mjs';

const nodeType = z
  .enum([
    'START',
    'END',
    'PROCESS',
    'DECISION',
    'SYSTEM_INTEGRATION',
    'MANUAL_OPERATION',
    'DATA_STORE',
  ])
  .describe(
    'ノード種別。START=開始 / END=終了 / PROCESS=処理（既定） / DECISION=分岐 / ' +
      'SYSTEM_INTEGRATION=システム連携 / MANUAL_OPERATION=手作業 / DATA_STORE=データ保管',
  );

// 同じスキーマを使い回すと JSON Schema で $ref になり、読めないクライアントがあるので毎回作る。
const handleSide = () => z.enum(['top', 'right', 'bottom', 'left']).nullable();

const screens = z.array(
  z.object({
    slug: z.string().describe('画面のパス（例: /orders/new）。page_screenshot_list の slug と対応'),
    label: z.string().optional().describe('画面名（例: 受注登録）'),
  }),
);

/** フローに付いている情報の種類と、読み出すルート（/business-flows/:flowId/<path>）。 */
export const FLOW_INFO_KINDS = {
  DEFINITION: 'definition',
  CRUOA: 'cruoa',
  IO_SUMMARY: 'io-summary',
  CRUD_MAPPINGS: 'crud-mappings',
  MERMAID: 'mermaid',
  SNAPSHOTS: 'snapshots',
};

/** 工程（ノード）1つ分の情報。 */
export const FLOW_NODE_INFO_ROUTES = {
  NODE_IO: 'GET /business-flows/:flowId/nodes/:nodeId/information-links',
  CRUD_MAPPINGS: 'GET /business-flows/:flowId/nodes/:nodeId/crud-mappings',
};

export const FLOW_LIST_ROUTES = {
  ALL: 'GET /business-flows/project/:projectId/all',
  ROOT: 'GET /business-flows/project/:projectId',
  TREE: 'GET /business-flows/project/:projectId/tree',
};

export function registerTools(server, call) {
  server.tool(
    'flow_list',
    'プロジェクトの全業務フロー一覧を取得する（親子階層・ASIS/TOBE 種別を含む）。',
    {
      projectId: z.string().describe('プロジェクトID'),
      view: z
        .enum(Object.keys(FLOW_LIST_ROUTES))
        .optional()
        .describe('ALL=子フローも含めた全件（既定） / ROOT=いちばん上の階層だけ / TREE=親子を入れ子にした形'),
    },
    wrap(({ projectId, view = 'ALL' }) => call(...fillRoute(FLOW_LIST_ROUTES[view], { projectId }))),
  );

  server.tool(
    'flow_get',
    'フロー詳細を取得する（ノード・エッジ同梱）。スイムレーンの現状を読むときの基本ツール。',
    {
      id: z.string().describe('フローID'),
    },
    wrap(({ id }) => call('GET', `/business-flows/${id}`)),
  );

  server.tool(
    'flow_create',
    '業務フローを作成する。kind で ASIS/TOBE を指定。TOBE フローには asisFlowId で対応する ASIS を紐付けられる。',
    {
      projectId: z.string().describe('プロジェクトID'),
      name: z.string().describe('フロー名'),
      description: z.string().optional().describe('説明'),
      kind: z.enum(['ASIS', 'TOBE']).optional().describe('フロー種別（ASIS=現状 / TOBE=あるべき姿）'),
      parentId: z.string().optional().describe('親フローID（ドリルダウン階層にする場合）'),
      subProjectId: z.string().optional().describe('領域（サブプロジェクト）ID'),
      asisFlowId: z.string().optional().describe('対応するASISフローID（TOBE作成時のトレーサビリティ。同じプロジェクトの ASIS フローに限る）'),
      folderId: z.string().optional().describe('フローフォルダID（record_list の type=flow_folder で取得）'),
    },
    wrap((body) => call('POST', '/business-flows', { body })),
  );

  server.tool(
    'flow_update',
    'フローの名称・説明・種別・紐付け等を更新する。',
    {
      id: z.string().describe('フローID'),
      name: z.string().optional().describe('フロー名'),
      description: z.string().optional().describe('説明'),
      kind: z.enum(['ASIS', 'TOBE']).optional().describe('フロー種別'),
      subProjectId: z.string().nullable().optional().describe('領域（サブプロジェクト）ID。null で解除'),
      asisFlowId: z.string().nullable().optional().describe('対応するASISフローID。null で解除'),
      folderId: z.string().nullable().optional().describe('フローフォルダID。null で解除'),
    },
    wrap(({ id, ...body }) => call('PUT', `/business-flows/${id}`, { body })),
  );

  server.tool(
    'flow_delete',
    'フローを削除する。',
    {
      id: z.string().describe('フローID'),
    },
    wrap(({ id }) => call('DELETE', `/business-flows/${id}`)),
  );

  server.tool(
    'flow_graph_create',
    '【フローを組み立てるときの第一候補】ノードと矢印を 1 回でまとめて作る。座標は不要（ロールと前後関係から自動配置）。' +
      '矢印は from → to の向き（from=先に行う工程 / to=次に行う工程）。差し戻しは後の工程から前の工程へ張る。' +
      '担当は roleName で指定でき、プロジェクトに無いロールは作られる。既存フローへの追記にも使え、from / to には既存ノードIDも書ける。' +
      '戻り値の check に構造上の問題（向きの誤り・行き止まり・分岐条件の抜けなど）が入るので、あれば直すこと。',
    {
      flowId: z.string().describe('フローID'),
      roles: z
        .array(
          z.object({
            name: z.string().describe('ロール名'),
            type: z.enum(['HUMAN', 'SYSTEM', 'OTHER']).optional().describe('種別（既定 HUMAN）'),
          }),
        )
        .optional()
        .describe('新しく作るロール（レーン）。書いた順に上から並ぶ。既存のロール名は無視される'),
      nodes: z
        .array(
          z.object({
            key: z.string().describe('この呼び出しの中での参照名（edges の from / to に書く）'),
            label: z.string().describe('工程名'),
            type: nodeType.optional(),
            roleName: z.string().optional().describe('担当ロール名（レーン）'),
            roleId: z.string().optional().describe('担当ロールID（roleName の代わりに指定する場合）'),
            description: z.string().optional().describe('説明'),
            processingTime: z.string().optional().describe('処理時間（例: "30分"）'),
            handledCount: z.string().optional().describe('対応件数（例: "10件/日"）'),
            supplement: z.string().optional().describe('補足'),
            screens: screens.optional().describe('この工程で使う画面'),
          }),
        )
        .describe('ノード。START で始まり END で終わるようにする'),
      edges: z
        .array(
          z.object({
            from: z.string().describe('矢印の起点（先に行う工程）の key または既存ノードID'),
            to: z.string().describe('矢印の先（次に行う工程）の key または既存ノードID'),
            label: z.string().optional().describe('矢印のラベル。DECISION から出る矢印には条件を必ず書く'),
            condition: z.string().optional().describe('分岐条件'),
            informationTypeId: z.string().optional().describe('矢印上を流れるデータ（情報種別マスタID）'),
          }),
        )
        .describe('矢印'),
    },
    wrap(({ flowId, ...body }) => call('POST', `/business-flows/${flowId}/graph`, { body })),
  );

  server.tool(
    'flow_check',
    'フローの構造を検査する（開始へ入る / 終了から出る矢印＝向きの誤り、行き止まり、孤立、分岐条件の抜け、' +
      '開始から届かない工程、担当の未設定）。フローを作成・変更したら呼び、error と warning を直す。',
    {
      flowId: z.string().describe('フローID'),
    },
    wrap(({ flowId }) => call('GET', `/business-flows/${flowId}/check`)),
  );

  server.tool(
    'flow_auto_layout',
    'フロー全体を自動整列に戻す（手で動かした位置と、手で固定した矢印の接続辺はリセットされる）。' +
      '座標の指定で配置が崩れたフローを直すときに使う。',
    {
      flowId: z.string().describe('フローID'),
    },
    wrap(({ flowId }) => call('POST', `/business-flows/${flowId}/auto-layout`)),
  );

  server.tool(
    'flow_node_create',
    'フローにノード（工程）を 1 つ追加する。複数まとめて作るなら flow_graph_create を使う。' +
      '座標は省略する（ロールと前後関係から自動配置される）。roleId でレーン（担当ロール）を指定。',
    {
      flowId: z.string().describe('フローID'),
      label: z.string().describe('工程名（ノードのラベル）'),
      type: nodeType.optional(),
      description: z.string().optional().describe('説明'),
      positionX: z.number().optional().describe('X座標。通常は省略（自動配置）'),
      positionY: z.number().optional().describe('Y座標。通常は省略（自動配置）'),
      roleId: z.string().optional().describe('担当ロールID（スイムレーンのレーン。role_list で取得）'),
      processingTime: z.string().optional().describe('処理時間（例: "30分"）'),
      handledCount: z.string().optional().describe('対応件数（例: "10件/日"）'),
      supplement: z.string().optional().describe('補足'),
    },
    wrap(({ flowId, ...body }) => call('POST', `/business-flows/${flowId}/nodes`, { body })),
  );

  server.tool(
    'flow_node_update',
    'ノードを更新する（ラベル・種別・ロール・位置・大きさ・処理時間・補足など）。処理時間・件数・補足は null で空に戻る。',
    {
      flowId: z.string().describe('フローID'),
      nodeId: z.string().describe('ノードID'),
      label: z.string().optional().describe('工程名'),
      type: nodeType.optional(),
      description: z.string().optional().describe('説明'),
      roleId: z.string().nullable().optional().describe('担当ロールID（null で未割当）'),
      positionX: z.number().optional().describe('X座標（positionY と一緒に指定）'),
      positionY: z.number().optional().describe('Y座標（positionX と一緒に指定）'),
      width: z.number().nullable().optional().describe('幅（null で既定に戻す）'),
      height: z.number().nullable().optional().describe('高さ（null で既定に戻す）'),
      order: z.number().optional().describe('並び順'),
      processingTime: z.string().nullable().optional().describe('処理時間'),
      handledCount: z.string().nullable().optional().describe('対応件数'),
      supplement: z.string().nullable().optional().describe('補足'),
    },
    wrap(({ flowId, nodeId, ...body }) =>
      call('PUT', `/business-flows/${flowId}/nodes/${nodeId}`, { body }),
    ),
  );

  server.tool(
    'flow_node_delete',
    'ノードを削除する。',
    {
      flowId: z.string().describe('フローID'),
      nodeId: z.string().describe('ノードID'),
    },
    wrap(({ flowId, nodeId }) => call('DELETE', `/business-flows/${flowId}/nodes/${nodeId}`)),
  );

  server.tool(
    'flow_edge_create',
    'エッジ（矢印）を作成する。向きは sourceNodeId（先に行う工程）→ targetNodeId（次に行う工程）。' +
      '矢印が出入りする辺は自動で決まるので指定しなくてよい。' +
      'informationTypeId でこの矢印上を流れるデータ（情報種別マスタ）を紐付けられる。',
    {
      flowId: z.string().describe('フローID'),
      sourceNodeId: z.string().describe('接続元ノードID（先に行う工程）'),
      targetNodeId: z.string().describe('接続先ノードID（次に行う工程。矢じりが付く側）'),
      label: z.string().optional().describe('エッジのラベル'),
      condition: z.string().optional().describe('分岐条件'),
      informationTypeId: z.string().optional().describe('この矢印上を流れるデータ（情報種別マスタID）'),
    },
    wrap(({ flowId, ...body }) => call('POST', `/business-flows/${flowId}/edges`, { body })),
  );

  server.tool(
    'flow_edge_update',
    'エッジ（矢印）を更新する。つなぎ替え・向きの反転（sourceNodeId と targetNodeId を入れ替える）・ラベル・条件の変更に使う。',
    {
      flowId: z.string().describe('フローID'),
      edgeId: z.string().describe('エッジID'),
      sourceNodeId: z.string().optional().describe('接続元ノードID（先に行う工程）'),
      targetNodeId: z.string().optional().describe('接続先ノードID（次に行う工程）'),
      label: z.string().nullable().optional().describe('ラベル（null で消す）'),
      condition: z.string().nullable().optional().describe('分岐条件（null で消す）'),
      informationTypeId: z.string().nullable().optional().describe('流れるデータ（null で解除）'),
      sourceHandle: handleSide().optional().describe('矢印が出る辺を固定する場合のみ指定（null で自動に戻す）'),
      targetHandle: handleSide().optional().describe('矢印が入る辺を固定する場合のみ指定（null で自動に戻す）'),
    },
    wrap(({ flowId, edgeId, ...body }) =>
      call('PATCH', `/business-flows/${flowId}/edges/${edgeId}`, { body }),
    ),
  );

  server.tool(
    'flow_edge_delete',
    'エッジを削除する。',
    {
      flowId: z.string().describe('フローID'),
      edgeId: z.string().describe('エッジID'),
    },
    wrap(({ flowId, edgeId }) => call('DELETE', `/business-flows/${flowId}/edges/${edgeId}`)),
  );

  server.tool(
    'flow_node_io_set',
    'ノードの入出力（情報種別マスタ紐づけ）を一括置換する。DFD 生成（dfd_level1_sync / dfd_level2_sync）の元データになる。' +
      '空配列を渡すと全削除。',
    {
      flowId: z.string().describe('フローID'),
      nodeId: z.string().describe('ノードID'),
      links: z
        .array(
          z.object({
            informationTypeId: z.string().describe('情報種別マスタID（information_type_list で取得）'),
            direction: z.enum(['INPUT', 'OUTPUT']).describe('リンク方向（INPUT=入力 / OUTPUT=出力）'),
            order: z.number().optional().describe('並び順'),
          }),
        )
        .describe('入出力リンクの完全なリスト（既存は全置換される）'),
    },
    wrap(({ flowId, nodeId, links }) =>
      call('PUT', `/business-flows/${flowId}/nodes/${nodeId}/information-links`, { body: { links } }),
    ),
  );

  server.tool(
    'flow_node_screens_set',
    'ノード（工程）で使う画面の紐づけを一括置換する。空配列で全解除。現在の紐づけは flow_get の nodes[].screens。' +
      'スクリーンショットがまだ無い画面も slug だけで紐づけられる。',
    {
      flowId: z.string().describe('フローID'),
      nodeId: z.string().describe('ノードID'),
      screens: screens.describe('この工程で使う画面の完全なリスト（既存は全置換される）'),
    },
    wrap(({ flowId, nodeId, screens: list }) =>
      call('PUT', `/business-flows/${flowId}/nodes/${nodeId}/screens`, { body: { screens: list } }),
    ),
  );

  server.tool(
    'page_screenshot_list',
    'プロジェクトの画面（ページ別スクリーンショット）一覧を取得する。slug が flow_node_screens_set で使う画面のパス。' +
      '同じ URL の画面一覧の画面と画像（screens）、その URL を使っている工程（usedIn）も返る。',
    {
      projectId: z.string().describe('プロジェクトID'),
    },
    wrap(({ projectId }) => call('GET', `/projects/${projectId}/page-screenshots`)),
  );

  server.tool(
    'page_screenshot_add',
    '画面のスクリーンショットを、画像URL または Figma の共有リンクで登録する。',
    {
      projectId: z.string().describe('プロジェクトID'),
      slug: z.string().describe('画面のパス（例: /orders/new）'),
      source: z.enum(['IMAGE_URL', 'FIGMA']).describe('IMAGE_URL=画像のURL / FIGMA=Figmaの共有リンク'),
      linkUrl: z.string().describe('URL（https://...）'),
      caption: z.string().optional().describe('説明'),
    },
    wrap(({ projectId, ...body }) => call('POST', `/projects/${projectId}/page-screenshots/link`, { body })),
  );

  server.tool(
    'flow_mermaid_import',
    'Mermaid 図（flowchart）、または業務の説明文からフローへ一括取り込みする。mermaid と description のどちらか一方を渡す。' +
      'Mermaid の矢印は書いたとおりの向きで入り、subgraph はロール（レーン）になる。' +
      '説明文からの生成はAIを使うため、Anthropic APIキーの設定が必要。' +
      '既存ノードがあるフローにも追記できる。担当や画面まで指定するなら flow_graph_create の方が確実。',
    {
      id: z.string().describe('取り込み先フローID'),
      mermaid: z.string().optional().describe('Mermaid flowchart のソーステキスト'),
      description: z.string().optional().describe('業務の説明文（この内容からAIがフローを組み立てる）'),
      flowKind: z.enum(['ASIS', 'TOBE']).optional().describe('description から作るときの種別（ASIS=現状 / TOBE=あるべき姿）'),
    },
    wrap(({ id, ...body }) => call('POST', `/business-flows/${id}/import-mermaid`, { body })),
  );

  server.tool(
    'flow_definition_upsert',
    '業務フローの個別定義のうち、手で書く分（目的・頻度・例外処理・暗黙知など）を保存する。渡した項目だけ変わる。' +
      '工程・担当・入出力・画面・システム・きっかけ・前後の業務はフロー図とマスタから自動で出るので、ここには書き写さず、' +
      'flow_node_update や flow_node_io_set で図のほうを直す。取得は flow_info_get（kind=DEFINITION）、全フローの一覧は record_list（type=flow_definition）。',
    {
      flowId: z.string().describe('フローID'),
      purpose: z.string().optional().describe('業務の目的'),
      owner: z.string().optional().describe('担当の補足（図に無いことだけ）'),
      stakeholders: z.string().optional().describe('関係者の補足（図に付けた担当者のほか）'),
      input: z.string().optional().describe('INPUT の補足（図に無いものだけ）'),
      inputDetail: z.string().optional().describe('INPUT の詳しい内容（項目・形式・注意）'),
      trigger: z.string().optional().describe('きっかけの補足'),
      doSteps: z.array(z.string()).optional().describe('手順。図に工程が無いとき、または図に無い手順だけ'),
      output: z.string().optional().describe('OUTPUT の補足（図に無いものだけ）'),
      nextProcess: z.string().optional().describe('次の業務の補足'),
      exceptionHandling: z.string().optional().describe('例外処理'),
      frequency: z.string().optional().describe('頻度'),
      system: z.string().optional().describe('システムの補足（図に無いものだけ）'),
      tacitNotes: z.string().optional().describe('暗黙知メモ'),
    },
    wrap(({ flowId, ...body }) => call('PUT', `/business-flows/${flowId}/definition`, { body })),
  );

  server.tool(
    'flow_info_get',
    'フローに付いている情報を種類ごとに取得する。工程と矢印そのものは flow_get。nodeId を渡すと工程1つ分だけを返す。',
    {
      flowId: z.string().describe('フローID'),
      kind: z
        .enum([...Object.keys(FLOW_INFO_KINDS), 'NODE_IO'])
        .describe(
          'DEFINITION=個別定義。fromFlow が図から分かること（工程ごとの担当・INPUT・OUTPUT・画面、全体の入出力、システム、前後の業務）、ほかは手で書いた分 / ' +
            'CRUOA=情報の地図。fromFlow が図と CRUD 表から分かる分（情報ごとの作成・参照・更新と、ほかの業務フローでの扱い）、cols / rows / cells は手で足した分 / ' +
            'IO_SUMMARY=入出力の情報種別のまとめ / CRUD_MAPPINGS=このフローの CRUD の登録 / ' +
            'MERMAID=Mermaid 形式の図 / SNAPSHOTS=図の控え（各時点の図を含むので大きい。戻すのは flow_snapshot） / ' +
            'NODE_IO=工程1つの入出力（nodeId が必須）',
        ),
      nodeId: z.string().optional().describe('工程（ノード）のID。NODE_IO と CRUD_MAPPINGS で使える'),
      limit: z.number().int().optional().describe('SNAPSHOTS の件数（新しいものから）'),
    },
    wrap(({ flowId, kind, nodeId, limit }) => {
      if (nodeId || kind === 'NODE_IO') {
        const route = FLOW_NODE_INFO_ROUTES[kind];
        if (!route) throw new Error('nodeId を使えるのは NODE_IO と CRUD_MAPPINGS だけです');
        return call(...fillRoute(route, { flowId, nodeId }));
      }
      return call('GET', `/business-flows/${flowId}/${FLOW_INFO_KINDS[kind]}`, { query: { limit } });
    }),
  );

  server.tool(
    'flow_cruoa_replace',
    '情報の地図（情報×担当の表）のうち、手で足した分をまるごと置き換える。図と CRUD 表から分かる作成・参照・更新は自動で出るので入れず、' +
      '承認（A）・出力（O）のように図から分からない印だけを入れる。渡さなかった行・列・セルは消えるので、' +
      '先に flow_info_get（kind=CRUOA）で読む。行と列の id は呼び出し側で決め、cells から rowId / colId で参照する。',
    {
      flowId: z.string().describe('フローID'),
      cols: z
        .array(
          z.object({
            id: z.string().describe('列のID（ほかと重複しない値。UUID を推奨）'),
            label: z.string().nullable().optional().describe('列名（担当など）'),
            roleId: z.string().nullable().optional().describe('対応するロールID'),
            order: z.number().optional().describe('並び順'),
          }),
        )
        .describe('列'),
      rows: z
        .array(
          z.object({
            id: z.string().describe('行のID（ほかと重複しない値。UUID を推奨）'),
            info: z.string().nullable().optional().describe('情報の名前'),
            informationTypeId: z.string().nullable().optional().describe('帳票一覧（input/output）の ID。一覧にある情報は必ず付ける'),
            order: z.number().optional().describe('並び順'),
          }),
        )
        .describe('行'),
      cells: z
        .array(
          z.object({
            rowId: z.string().describe('行のID'),
            colId: z.string().describe('列のID'),
            value: z.string().nullable().optional().describe('値（C / R / U / O / A の組み合わせなど）'),
          }),
        )
        .describe('セル'),
    },
    wrap(({ flowId, ...body }) => call('PUT', `/business-flows/${flowId}/cruoa`, { body })),
  );

  server.tool(
    'flow_child_create',
    '工程の中身を詳しく描くための子フローを作り、その工程に紐付ける。対象は PROCESS か DECISION の工程だけ。' +
      '紐付けの解除は record_delete（type=flow_child_link, id=ノードID, parentId=フローID）。',
    {
      flowId: z.string().describe('親のフローID'),
      nodeId: z.string().describe('工程のノードID'),
      name: z.string().optional().describe('子フロー名（省略時は工程名）'),
      description: z.string().optional().describe('説明'),
    },
    wrap(({ flowId, nodeId, ...body }) =>
      call('POST', `/business-flows/${flowId}/nodes/${nodeId}/child-flow`, { body }),
    ),
  );
}
