/**
 * DFD・データオブジェクト（関係性マップ/ER図）
 */

import { z } from 'zod';
import { wrap } from '../lib/api.mjs';

export function registerTools(server, call) {
  server.tool(
    'dfd_level1_get',
    'プロジェクトの第1レベルDFD（全体の図）を取得する（get-or-create。無ければ空の図を作って返す）。追加した図は dfd_diagram_list から選ぶ。',
    {
      projectId: z.string().describe('プロジェクトID'),
    },
    wrap(({ projectId }) => call('GET', `/projects/${projectId}/dfd`)),
  );

  server.tool(
    'dfd_level1_sync',
    '第1レベルDFDを業務フロー＋FlowNodeLink から冪等に生成・同期する。フローや入出力を編集した後に呼ぶ。',
    {
      projectId: z.string().describe('プロジェクトID'),
    },
    wrap(({ projectId }) => call('POST', `/projects/${projectId}/dfd`, { body: {} })),
  );

  server.tool(
    'dfd_level2_get',
    'フロー単位の第2レベルDFDを取得する（get-or-create）。',
    {
      flowId: z.string().describe('業務フローID'),
    },
    wrap(({ flowId }) => call('GET', `/business-flows/${flowId}/dfd`)),
  );

  server.tool(
    'dfd_level2_sync',
    '第2レベルDFDをノード入出力（flow_node_io_set の結果）から冪等に生成・同期する。',
    {
      flowId: z.string().describe('業務フローID'),
    },
    wrap(({ flowId }) => call('POST', `/business-flows/${flowId}/dfd`, { body: {} })),
  );

  server.tool(
    'dfd_diagram_list',
    'プロジェクトの DFD をすべて一覧する。kind は MAIN=プロジェクト全体の図（1枚。dfd_level1_sync で同期）/ ' +
      'EXTRA=追加した手描きの図（何枚でも）/ FLOW=業務フローごとの図（dfd_level2_sync で同期）。',
    {
      projectId: z.string().describe('プロジェクトID'),
    },
    wrap(({ projectId }) => call('GET', `/projects/${projectId}/dfd-diagrams`)),
  );

  server.tool(
    'dfd_diagram_create',
    'DFD を1枚追加する（kind=EXTRA）。空の図ができるので、dfd_node_add と dfd_dataflow_add で描く。業務フローとは同期しない。' +
      'copyFromId を渡すと、その図のノード・矢印・付箋・画像を写した図になる。',
    {
      projectId: z.string().describe('プロジェクトID'),
      title: z.string().describe('図の題名（1〜200文字。例: 出荷まわり）'),
      copyFromId: z.string().optional().describe('写す元の図ID（同じプロジェクトの図。dfd_diagram_list で取得）'),
    },
    wrap(({ projectId, ...body }) => call('POST', `/projects/${projectId}/dfd-diagrams`, { body })),
  );

  server.tool(
    'dfd_diagram_get',
    'DFD を1枚、図IDで取得する（ノードと矢印を含む）。',
    {
      diagramId: z.string().describe('DFD図ID（dfd_diagram_list で取得）'),
    },
    wrap(({ diagramId }) => call('GET', `/dfd-diagrams/${diagramId}`)),
  );

  server.tool(
    'dfd_diagram_update',
    'DFD の題名と並び順を変える。渡した項目だけが変わる。',
    {
      diagramId: z.string().describe('DFD図ID'),
      title: z.string().optional().describe('図の題名（1〜200文字）'),
      order: z.number().int().min(0).optional().describe('追加した図の並び順（0以上）'),
    },
    wrap(({ diagramId, ...body }) => call('PATCH', `/dfd-diagrams/${diagramId}`, { body })),
  );

  server.tool(
    'dfd_diagram_delete',
    '追加した DFD（kind=EXTRA）を中身ごと削除する。元に戻せない。全体の図と業務フローの図は削除できない。',
    {
      diagramId: z.string().describe('DFD図ID'),
    },
    wrap(({ diagramId }) => call('DELETE', `/dfd-diagrams/${diagramId}`)),
  );

  server.tool(
    'dfd_node_add',
    'DFDノード（プロセス/データストア/外部実体）を手動追加する。更新・削除は record_update / record_delete（type=dfd_node）。',
    {
      diagramId: z.string().describe('DFD図ID（dfd_diagram_list / dfd_level1_get / dfd_level2_get で取得。追加した図も可）'),
      label: z.string().describe('ノードのラベル'),
      kind: z
        .enum(['FUNCTION', 'EXTERNAL_ENTITY', 'DATA_STORE'])
        .describe('ノード種別（FUNCTION=プロセス / EXTERNAL_ENTITY=外部実体 / DATA_STORE=データストア）'),
      number: z.string().optional().describe('プロセス番号（例: "1.0"）'),
      dataObjectId: z.string().optional().describe('紐づくデータオブジェクトID（データストアの場合）'),
      positionX: z.number().optional().describe('X座標'),
      positionY: z.number().optional().describe('Y座標'),
    },
    wrap(({ diagramId, ...body }) => call('POST', `/dfd-diagrams/${diagramId}/nodes`, { body })),
  );

  server.tool(
    'dfd_dataflow_add',
    'DFDのデータフロー（矢印）を追加する。dataItem が矢印のラベル（流れるデータ名）。' +
      '更新・削除は record_update / record_delete（type=dfd_dataflow）。',
    {
      diagramId: z.string().describe('DFD図ID（追加した図も可）'),
      sourceNodeId: z.string().describe('接続元DFDノードID'),
      targetNodeId: z.string().describe('接続先DFDノードID'),
      dataItem: z.string().optional().describe('流れるデータ名（矢印のラベル）'),
      informationTypeId: z.string().optional().describe('情報種別マスタID'),
      order: z.number().optional().describe('並び順'),
    },
    wrap(({ diagramId, ...body }) => call('POST', `/dfd-diagrams/${diagramId}/flows`, { body })),
  );

  server.tool(
    'data_object_list',
    'オブジェクト関係性マップを取得する（objects＋relations）。includeTables=true で ER 図の形' +
      '（テーブル・カラムと外部キーの線も含む）で返す。',
    {
      projectId: z.string().describe('プロジェクトID'),
      includeTables: z.boolean().optional().describe('true で ER 図（テーブルと外部キー）も含める'),
    },
    wrap(({ projectId, includeTables }) =>
      includeTables
        ? call('GET', `/projects/${projectId}/er-graph`)
        : call('GET', `/projects/${projectId}/data-objects`),
    ),
  );

  server.tool(
    'data_object_create',
    'データオブジェクトを作成する。',
    {
      projectId: z.string().describe('プロジェクトID'),
      name: z.string().describe('オブジェクト名（例: 受注、顧客）'),
      description: z.string().optional().describe('説明'),
      color: z.string().optional().describe('カラー（HEX形式）'),
      positionX: z.number().optional().describe('X座標'),
      positionY: z.number().optional().describe('Y座標'),
      order: z.number().optional().describe('並び順'),
    },
    wrap(({ projectId, ...body }) => call('POST', `/projects/${projectId}/data-objects`, { body })),
  );

  server.tool(
    'data_object_update',
    'データオブジェクトを部分更新する（渡した項目だけ変わる。null で空に戻す）。',
    {
      id: z.string().describe('データオブジェクトID'),
      name: z.string().optional().describe('オブジェクト名'),
      description: z.string().nullable().optional().describe('説明'),
      color: z.string().nullable().optional().describe('カラー（HEX形式）'),
      order: z.number().optional().describe('並び順'),
    },
    wrap(({ id, ...body }) => call('PATCH', `/data-objects/${id}`, { body })),
  );

  server.tool(
    'data_object_relation_create',
    'オブジェクト間の関係線を作成する（source=target は拒否される）。' +
      '更新・削除は record_update / record_delete（type=data_object_relation）。',
    {
      projectId: z.string().describe('プロジェクトID'),
      sourceObjectId: z.string().describe('接続元オブジェクトID'),
      targetObjectId: z.string().describe('接続先オブジェクトID'),
      cardinality: z
        .enum(['ONE_TO_ONE', 'ONE_TO_MANY', 'MANY_TO_MANY'])
        .optional()
        .describe('多重度（1:1 / 1:N / N:N）'),
      label: z.string().optional().describe('関係線のラベル'),
      description: z.string().optional().describe('説明'),
    },
    wrap(({ projectId, ...body }) =>
      call('POST', `/projects/${projectId}/data-object-relations`, { body }),
    ),
  );

  server.tool(
    'data_object_import_from_dfd',
    '全体のDFDと追加したDFDのデータストアから、データオブジェクトを冪等に取り込む（DFD→オブジェクトの橋渡し）。業務フローごとのDFDは対象外。',
    {
      projectId: z.string().describe('プロジェクトID'),
    },
    wrap(({ projectId }) => call('POST', `/projects/${projectId}/data-objects/import-from-dfd`, { body: {} })),
  );

  server.tool(
    'data_object_link_table',
    'データカタログのテーブルをデータオブジェクトに紐付け/解除する（ER図統合）。dataObjectId に null を渡すと解除。',
    {
      tableId: z.string().describe('テーブルID'),
      dataObjectId: z.string().nullable().describe('データオブジェクトID（null で紐付け解除）'),
    },
    wrap(({ tableId, dataObjectId }) =>
      call('PUT', `/tables/${tableId}/data-object`, { body: { dataObjectId } }),
    ),
  );

  server.tool(
    'data_object_set_sub_project',
    'データオブジェクトを領域（サブプロジェクト）に紐付け/解除する。' +
      'subProjectId に null を渡すと領域紐付けを解除。SCOPE 注釈（領域枠）と組み合わせて使う。',
    {
      id: z.string().describe('データオブジェクトID'),
      subProjectId: z
        .string()
        .nullable()
        .describe('領域（サブプロジェクト）ID。null で紐付け解除'),
    },
    wrap(({ id, subProjectId }) =>
      call('PUT', `/data-objects/${id}/sub-project`, { body: { subProjectId } }),
    ),
  );

  server.tool(
    'data_object_annotation_create',
    'オブジェクト関係性マップ上の注釈を作成する。kind=STICKY（付箋）/ COMMENT（メモ）/ SCOPE（領域枠）。' +
      'SCOPE はキャンバス上の矩形で領域（サブプロジェクト）を可視化する枠で、borderStyle/fillOpacity/subProjectId/visible を指定し、' +
      'data_object_apply_scope_links でその枠内のオブジェクトを subProjectId に一括紐付けできる。' +
      '取得・更新・削除は record_list / record_update / record_delete（type=data_object_annotation）。',
    {
      projectId: z.string().describe('プロジェクトID'),
      kind: z
        .enum(['STICKY', 'COMMENT', 'SCOPE'])
        .describe('注釈種別（STICKY=付箋 / COMMENT=メモ / SCOPE=領域枠）'),
      text: z.string().optional().describe('注釈テキスト'),
      positionX: z.number().optional().describe('X座標'),
      positionY: z.number().optional().describe('Y座標'),
      width: z.number().nullable().optional().describe('幅（SCOPE枠で使う）'),
      height: z.number().nullable().optional().describe('高さ（SCOPE枠で使う）'),
      color: z.string().nullable().optional().describe('カラー（HEX形式）'),
      borderStyle: z
        .enum(['dashed', 'solid'])
        .optional()
        .describe('枠線スタイル（SCOPE枠: dashed/solid）'),
      fillOpacity: z
        .number()
        .nullable()
        .optional()
        .describe('塗りつぶし不透明度（0〜1、SCOPE枠）'),
      subProjectId: z
        .string()
        .nullable()
        .optional()
        .describe('紐づく領域（サブプロジェクト）ID（SCOPE枠）'),
      visible: z.boolean().optional().describe('表示/非表示'),
      order: z.number().optional().describe('並び順'),
    },
    wrap(({ projectId, ...body }) =>
      call('POST', `/projects/${projectId}/data-object-annotations`, { body }),
    ),
  );

  server.tool(
    'data_object_apply_scope_links',
    'SCOPE 注釈（領域枠）の矩形内に収まるデータオブジェクトを、その注釈の subProjectId に一括で領域紐付けする。' +
      'data_object_annotation_create で kind=SCOPE の注釈を作った後に呼ぶ。ボディ不要。',
    {
      id: z.string().describe('SCOPE 注釈ID（data_object_annotation_create の戻り）'),
    },
    wrap(({ id }) => call('POST', `/data-object-annotations/${id}/apply-scope-links`)),
  );

  server.tool(
    'data_object_import_mermaid',
    'Mermaid 記法（erDiagram 等）をAIで解析してオブジェクト関係性マップに冪等インポートする（同期）。' +
      'mermaid テキストは呼び出し側が用意する。内部で Anthropic API を呼ぶため Anthropic APIキーが必要' +
      '（未設定だと 400「Anthropic APIキーが未設定です」）。' +
      '人が削除したオブジェクトは作り直さず、戻り値の known に入る。' +
      '同じ取り込みを非同期ジョブで回したい場合は ai_job_enqueue(type=AI_MERMAID_OBJECTMAP, payload={mermaid:...}) ' +
      'を使う（こちらもジョブ内で取り込みまで行うので、別途ここへ渡し直す必要はない）。',
    {
      projectId: z.string().describe('プロジェクトID'),
      mermaid: z.string().describe('Mermaid 記法のグラフ定義（例: "erDiagram\\n  CUSTOMER ||--o{ ORDER : places"）'),
    },
    wrap(({ projectId, mermaid }) =>
      call('POST', `/projects/${projectId}/data-objects/import-mermaid`, { body: { mermaid } }),
    ),
  );
}
