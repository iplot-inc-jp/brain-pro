# brain-pro MCP server

brain-pro バックエンド（NestJS, `/api` 以下の全ルート）を **APIキー認証**で叩く MCP サーバ。
Claude（Code / Desktop）から IPLoT 方法論パイプライン（Ph.0〜7・ASIS/TOBE業務フロー・イシューツリー・GAP・DFD・データカタログ・タスク・リスク・KPI・導入状況）を直接操作できる。

ツールは全部で 253 個。画面でできることは、ほぼすべて次のどちらかでできる。

- 専用ツール（モジュール別、下表）
- 専用ツールの無い単純な一覧・作成・更新・削除と、やり直しなどの1回きりの操作は `record_*`

ログイン・鍵の発行・会社とメンバーの管理・外部サービスをつなぐ操作など、わざと入れていないものは [excluded_routes.mjs](excluded_routes.mjs) に理由つきで並べてある。

ファイルの受け渡しは `file_upload` と `file_download` で行う。MCP サーバーは手元で動くので、手元のファイルの場所をそのまま渡せる。

## セットアップ

```bash
cd mcp
npm install
```

### APIキーの発行（POST /api/api-keys）

1. ログインして JWT を取得:

```bash
curl -s -X POST http://localhost:5021/api/auth/login \
  -H "Content-Type: application/json" \
  -d '{"email":"demo@iplot.local","password":"password123"}'
# → { "accessToken": "<JWT>", ... }
```

2. APIキーを発行（**平文キー `sk_...` はこのレスポンスでのみ返る**）:

```bash
curl -s -X POST http://localhost:5021/api/api-keys \
  -H "Authorization: Bearer <JWT>" \
  -H "Content-Type: application/json" \
  -d '{"name":"mcp","role":"COMPANY_ADMIN","organizationId":"<会社ID>"}'
# → { "key": "sk_xxxxxxxx...", ... } を控える
```

会社IDは `GET /api/organizations`（同じ JWT）で分かる。キーを発行できるのは、その会社の管理者だけ。
一覧は `GET /api/api-keys`、失効は `DELETE /api/api-keys/:id`。

キーの権限は発行時の `role` で決まる:

| role | できること |
|---|---|
| `COMPANY_ADMIN` | 会社の全プロジェクトの読み書き、メンバー権限の設定（`project_member_*`） |
| `GENERAL_USER` | 発行時に指定したプロジェクト（`projectIds` か `projectId`。必須）だけの読み書き |

どちらのキーでも、キーやトークンの発行・招待・会社の設定とメンバー・パスワード変更・AIのAPIキーの保存・プロジェクトの削除はできない（403）。これらは画面でログインして行う。

## 環境変数

| 変数 | 既定値 | 説明 |
|---|---|---|
| `AIDATAFLOW_API_URL` | `http://localhost:5021` | バックエンドのベースURL |
| `AIDATAFLOW_API_KEY` | （必須） | 発行した `sk_...` キー |

## Claude Code への登録

```bash
claude mcp add brain-pro \
  -e AIDATAFLOW_API_KEY=sk_... \
  -- node /Users/kazuyukijimbo/brain-pro/mcp/index.mjs
```

本番（Vercel）に向ける場合:

```bash
claude mcp add brain-pro \
  -e AIDATAFLOW_API_URL=https://brain-pro-api.vercel.app \
  -e AIDATAFLOW_API_KEY=sk_... \
  -- node /Users/kazuyukijimbo/brain-pro/mcp/index.mjs
```

## Claude Desktop への登録

`claude_desktop_config.json` に追加:

```json
{
  "mcpServers": {
    "brain-pro": {
      "command": "node",
      "args": ["/Users/kazuyukijimbo/brain-pro/mcp/index.mjs"],
      "env": {
        "AIDATAFLOW_API_URL": "http://localhost:5021",
        "AIDATAFLOW_API_KEY": "sk_..."
      }
    }
  }
}
```

## 手動起動（デバッグ）

```bash
AIDATAFLOW_API_KEY=sk_... node index.mjs
```

接続確認はまず `whoami` ツール（GET /auth/me）を呼ぶ。

## ツール一覧（モジュール別）

### 汎用・コア（tools/generic.mjs）

| ツール | 説明 |
|---|---|
| `list_capabilities` | 全ルートをタグ別に列挙。`domain`（タグ名かパスの一部）で絞り込むと、本文とクエリの項目も返す |
| `api_request` | 任意のルートを直接叩く（method / path / query / body）。path は `/projects/...` 形式（`/api` プレフィックス不要） |
| `whoami` | GET /auth/me。APIキーの疎通・権限確認 |

### レコードの汎用操作（tools/records.mjs）

専用ツールの無い、単純な一覧・作成・更新・削除を、種類（`type`）を指定して行う。
項目が分からないときは、`patch`（作成なら `data`）を `{}` にして呼ぶと、送れる項目の一覧が返る（何も変わらない）。
会社・プロジェクト・メンバー・招待・APIキー・トークン・外部との接続は対象外（接続は `connection_*`）。

| ツール | 説明 |
|---|---|
| `record_list` | 一覧。種類によって `projectId` か `parentId` を渡す |
| `record_get` | 1件取得。`knowledge_folder_delete_preview` と `external_material` は `projectId` も渡す |
| `record_create` | 作成。`data` を `{}` にすると、登録できる項目の一覧を返す |
| `record_update` | 部分更新。`patch` を `{}` にすると、変更できる項目の一覧を返す |
| `record_delete` | 削除（取り消せない） |
| `record_action` | 1回きりの操作（状態を進める・ひな形を当てる・やり直すなど。下の表） |
| `record_links_set` | 関連付けの置き換え（会議の出席者・フローの担当者・KPIの測定対象・矢印のAPI・ロールの並び順） |

種類の一覧（ルートの対応表は `tools/records.mjs`）:

| type | 内容 | できること | parentId |
|---|---|---|---|
| `asis_memo` | ASISメモ | 一覧・作成・更新・削除 |  |
| `issue_tree` | イシューツリー | 更新・削除 |  |
| `issue_node` | 全ツリーのイシューノード | 一覧 |  |
| `issue_node_verification` | イシューノードの検証結果と根拠 | 更新 | ツリーID |
| `gap` | GAP | 取得・削除 |  |
| `overview_matrix` | 俯瞰マトリクス | 一覧・取得・作成・更新・削除 |  |
| `flow_folder` | フローのフォルダ | 一覧・作成・更新・削除 |  |
| `flow_definition` | 全フローの業務定義 | 一覧 |  |
| `flow_annotation` | フローの付箋・枠 | 一覧・作成・更新・削除 | フローID |
| `flow_node_link` | 工程から別フローへの入出力リンク | 一覧・作成・削除 | ノードID |
| `flow_child_link` | 工程と子フローの紐付け（id はノードID。子フローは残る） | 削除 | フローID |
| `page_screenshot` | 画面のスクリーンショット | 更新・削除 |  |
| `screen` | 画面一覧の画面（目的・項目・操作・決まりごとなどの仕様） | 一覧・取得・作成・更新・削除 |  |
| `screen_image` | 画面一覧の画像（登録は file_upload） | 更新・削除 |  |
| `screen_link_options` | 画面につなげるロール・要求・フロー・テーブルの候補（id=プロジェクトID） | 取得 |  |
| `dfd_node` | DFDのノード | 更新・削除 |  |
| `dfd_dataflow` | DFDの矢印 | 更新・削除 |  |
| `dfd_annotation` | DFDの付箋 | 一覧・作成・更新・削除 | DFD図ID |
| `data_object` | データオブジェクト | 削除 |  |
| `data_object_relation` | オブジェクトの関係線 | 更新・削除 |  |
| `data_object_annotation` | 関係性マップの付箋・枠 | 一覧・更新・削除 |  |
| `diagram_element` | 図に置いた画像・文字・図形 | 一覧・作成・更新・削除 |  |
| `node_attachment` | 図のノードに付けた添付 | 一覧・作成・更新・削除 |  |
| `image_board` | 業務イメージボード | 一覧・取得・作成・更新・削除 |  |
| `table` | テーブル | 削除 |  |
| `column` | カラム | 一覧・削除 | テーブルID |
| `table_csv_template` | テーブルを取り込む CSV のひな形（引数なし） | 一覧 |  |
| `crud_mapping` | CRUDの登録 | 削除 |  |
| `table_status` | テーブルのステータス | 一覧・作成・更新・削除 | テーブルID |
| `api_endpoint` | システムのAPI | 一覧・更新・削除 |  |
| `tobe_vision` | TOBEビジョン | 更新・削除 |  |
| `tobe_roadmap` | TOBEロードマップの行 | 更新・削除 |  |
| `roadmap_phase` | ロードマップのフェーズ（時期・予算を含む） | 一覧・作成・更新・削除 |  |
| `requirement` | 要求 | 削除 |  |
| `task_comment` | タスクのコメント（更新・削除は投稿者だけ） | 一覧・作成・更新・削除 | タスクID |
| `risk_category` | リスクカテゴリ | 作成・更新・削除 |  |
| `stakeholder` | ステークホルダー | 削除 |  |
| `stakeholder_assignment` | 全ステークホルダーの担当領域（RACI） | 一覧 |  |
| `interest_row` | 関心ごとマトリクスの行 | 一覧・作成・更新・削除 |  |
| `meeting` | 会議体 | 更新・削除 |  |
| `meeting_occurrence` | 実会議（議事録） | 取得・更新・削除 |  |
| `inquiry` | 確認事項・ご意見（一覧は `inquiry_list`） | 取得・作成・更新・削除 |  |
| `decision` | 決定の記録（一覧は `decision_list`） | 取得・作成・更新・削除 |  |
| `report_calendar` | 報告カレンダー | 一覧・作成・更新・削除 |  |
| `daily_digest` | 日次ダイジェスト | 更新・削除 |  |
| `kpi` | KPI | 削除 |  |
| `adoption_status` | 導入状況 | 削除 |  |
| `phase` | 方法論フェーズ | 取得・作成・削除 |  |
| `charter_related` | 背景・目的につながる要求・GAP・制約・リスク・KPI などの件数（id=プロジェクトID） | 取得 |  |
| `sub_project` | 領域 | 更新・削除 |  |
| `role` | ロール | 更新・削除 |  |
| `role_lane_height` | フロー図のレーンの高さ（id=ロールID） | 更新 |  |
| `system` | システム | 更新・削除 |  |
| `constraint` | 制約・前提 | 更新・削除 |  |
| `information_type` | 情報種別 | 更新・削除 |  |
| `data_source_location` | 一次データの所在 | 更新・削除 |  |
| `glossary_term` | 用語 | 削除 |  |
| `glossary_mapping` | 用語対応 | 更新・削除 |  |
| `product` | 商品 | 一覧・作成・更新・削除 |  |
| `supplier` | 仕入先 | 一覧・作成・更新・削除 |  |
| `demand_data` | 需要データ | 一覧・作成・更新・削除 |  |
| `attachment` | プロジェクトの資料ファイル | 一覧・更新・削除 |  |
| `phase_attachment` | フェーズの添付 | 一覧 | フェーズID |
| `task_attachment` | タスクの添付 | 一覧 | タスクID |
| `flow_attachment` | フローの添付 | 一覧 | フローID |
| `information_type_attachment` | 情報種別の帳票（create は外部リンクの登録。ファイルは file_upload） | 一覧・作成 | 情報種別ID |
| `knowledge_node` | ナレッジノード | 取得・更新・削除 |  |
| `knowledge_relation` | ナレッジの関係 | 更新・削除 |  |
| `knowledge_document` | ナレッジ文書（全文は get の contentText） | 一覧・取得・更新・削除 |  |
| `knowledge_document_page` | ナレッジ文書のページ | 一覧 | ナレッジ文書ID |
| `knowledge_document_position` | ナレッジ文書のグラフ上の位置（id=文書ID） | 更新 |  |
| `knowledge_folder` | ナレッジライブラリのフォルダ | 一覧・作成・更新・削除 |  |
| `knowledge_folder_delete_preview` | フォルダを消すと何が外れるか（projectId も必要） | 取得 |  |
| `knowledge_folder_item` | フォルダに入れる項目（今ある項目は残る） | 作成 | フォルダID |
| `knowledge_folder_template` | フォルダ構成のひな形（会社で共有。create は今のフォルダ構成を保存） | 一覧・作成・更新・削除 |  |
| `knowledge_settings` | ナレッジの取り込み設定（AI抽出・OCRを使うかなど。id=プロジェクトID） | 取得・更新 |  |
| `rag_document` | 検索用の索引（RAG）の文書 | 一覧 |  |
| `ingestion_batch` | 取り込みバッチ | 一覧 |  |
| `ingestion_source_attachment` | 取り込みに使える資料ファイル | 一覧 |  |
| `drive_file` | Google ドライブのファイル（外部へ通信する。個人のアカウントをつないでいなければフォルダの指定が必要） | 一覧 |  |
| `external_material` | LINE・Slack から登録した資料の状態（projectId も必要） | 取得 |  |

`record_action` の種類:

| type | 内容 | ルート |
|---|---|---|
| `phase_transition` | 方法論フェーズの状態を進める（data.status: NOT_STARTED\|IN_PROGRESS\|BLOCKED\|APPROVED\|DONE） | POST /phases/:id/transition |
| `knowledge_folder_template_apply` | フォルダ構成のひな形をプロジェクトに当てる（今あるフォルダは残る。projectId も必要） | POST /projects/:projectId/knowledge-folder-templates/:id/apply |
| `knowledge_document_extract` | ナレッジ文書を AI に読ませ直して、グラフに足す（AI の料金がかかる） | POST /knowledge-documents/:id/extract |
| `knowledge_document_page_retry` | 読み取りに失敗したナレッジ文書のページのやり直し（id=ページID。AI の料金がかかる） | POST /knowledge-document-pages/:id/retry |
| `ingestion_file_skip` | 取り込みファイルを飛ばす（data.reason に理由） | POST /ingestion-files/:id/skip |
| `job_retry` | 失敗したジョブのやり直し（AI を使うジョブなら料金がかかる） | POST /jobs/:id/retry |
| `job_resume` | 止まった資料の取り込みを、終わっていないページから再開（id=親ジョブID。projectId も必要。AI の料金がかかる） | POST /projects/:projectId/jobs/:id/resume |
| `page_screenshot_import` | GitHub の docs/screenshots/ から画面画像を取り込む（id=プロジェクトID。外部へ通信する。元のファイルが消えた画像は Brain Pro からも消える） | POST /projects/:id/page-screenshots/import |

### RAG索引（tools/rag.mjs）

| ツール | 説明 |
|---|---|
| `rag_search` | Claudeで圧縮した全機能の概要・キーワード・別名・想定質問を横断検索し、元ページURLを返す |
| `rag_generate` | 指定機能の全体概要／コンポーネント概要の生成ジョブを開始する |
| `rag_status` | 指定機能の索引状態（未生成・最新・要更新）と生成済み全体概要を取得する |

### 組織・プロジェクト・フェーズ（tools/projects.mjs）

| ツール | エンドポイント |
|---|---|
| `org_list` | GET /organizations |
| `project_list` | GET /organizations/:organizationId/projects |
| `project_create` | POST /organizations/:organizationId/projects |
| `project_get` | GET /projects/:id |
| `project_update` | PUT /projects/:id（名前・スラッグ・説明。渡した項目だけ） |
| `phase_list` | GET /projects/:projectId/phases |
| `phase_initialize` | POST /projects/:projectId/phases/initialize（Ph.0〜7 冪等初期化） |
| `phase_update` | PUT /phases/:id（summary / status / order / detail） |
| `project_readiness_get` | GET /projects/:projectId/readiness（設定の充実度＝方法論エリア別の件数/状態/全体%） |
| `project_readiness_analyze` | POST /projects/:projectId/readiness/analyze（LLM(Haiku)が優先着手・抜け漏れを講評） |

### 共有リンク（tools/share_links.mjs）

図の閲覧URL（`https://brain-pro.iplot.jp/share/{flow|dfd|object-map|issue-tree}/<token>`）を発行・管理する。
kind: FLOW（targetId=フローID）/ DFD（targetId=DFD図ID）/ OBJECT_MAP（targetId=プロジェクトID）/ ISSUE_TREE（targetId=ツリーID）。
scope: PUBLIC（リンクを知っていれば誰でも・ログイン不要）/ ORG（同組織のログインユーザーのみ）。
URLをチャットに貼るとOGPで図のプレビューが展開される（PUBLICのみ）。

| ツール | エンドポイント |
|---|---|
| `share_link_get` | GET /projects/:projectId/share-links?kind=&targetId= |
| `share_link_issue` | POST /projects/:projectId/share-links（既存なら scope 更新・token 維持） |
| `share_link_revoke` | DELETE /projects/:projectId/share-links?kind=&targetId= |

### 業務フロー（tools/flows.mjs）

| ツール | エンドポイント |
|---|---|
| `flow_list` | GET /business-flows/project/:projectId[/all\|/tree]（`view`: ALL=全件 / ROOT=いちばん上だけ / TREE=入れ子） |
| `flow_get` | GET /business-flows/:id（ノード・エッジ同梱） |
| `flow_create` | POST /business-flows（`kind`: ASIS\|TOBE） |
| `flow_update` | PUT /business-flows/:id |
| `flow_delete` | DELETE /business-flows/:id |
| `flow_graph_create` | POST /business-flows/:flowId/graph（ロール・ノード・矢印・画面を一括作成。**フローを作るときはこれ**） |
| `flow_check` | GET /business-flows/:flowId/check（向きの誤り・行き止まり・分岐条件の抜けなどを検査） |
| `flow_auto_layout` | POST /business-flows/:flowId/auto-layout（自動整列に戻す） |
| `flow_node_create` | POST /business-flows/:flowId/nodes（座標は省略可＝自動配置） |
| `flow_node_update` | PUT /business-flows/:flowId/nodes/:nodeId |
| `flow_node_delete` | DELETE /business-flows/:flowId/nodes/:nodeId |
| `flow_edge_create` | POST /business-flows/:flowId/edges（sourceNodeId/targetNodeId） |
| `flow_edge_update` | PATCH /business-flows/:flowId/edges/:edgeId（つなぎ替え・向きの反転・ラベル） |
| `flow_edge_delete` | DELETE /business-flows/:flowId/edges/:edgeId |
| `flow_node_io_set` | PUT /business-flows/:flowId/nodes/:nodeId/information-links（一括置換。DFD の元データ） |
| `flow_node_screens_set` | PUT /business-flows/:flowId/nodes/:nodeId/screens（工程で使う画面の紐づけ。一括置換） |
| `page_screenshot_list` | GET /projects/:projectId/page-screenshots（紐づけに使う画面の slug 一覧） |
| `page_screenshot_add` | POST /projects/:projectId/page-screenshots/link（画像URL / Figma リンクで登録） |
| `flow_mermaid_import` | POST /business-flows/:id/import-mermaid（Mermaid か業務の説明文から。説明文はAIを使う） |
| `flow_definition_upsert` | PUT /business-flows/:flowId/definition（業務定義シート③） |
| `flow_info_get` | GET /business-flows/:flowId/{definition\|cruoa\|io-summary\|crud-mappings\|mermaid\|snapshots}（`kind` で種類を選ぶ。`nodeId` を渡すと工程1つ分の入出力か CRUD） |
| `flow_cruoa_replace` | PUT /business-flows/:flowId/cruoa（CRUOA 情報の地図・全置換） |
| `flow_child_create` | POST /business-flows/:flowId/nodes/:nodeId/child-flow（PROCESS / DECISION の工程だけ） |

### 業務フローの控え（tools/flow_snapshots.mjs）

| ツール | エンドポイント |
|---|---|
| `flow_snapshot` | `SAVE`: POST /business-flows/:flowId/snapshots（いまの図を控えに残す） / `RESTORE`: PUT /business-flows/:flowId/restore（控えの時点に戻す。戻す直前の図も自動で控えに残す） |

### 操作履歴（tools/operation_history.mjs）

画面の ⌘Z・⌘⇧Z と同じ履歴。画面・API・MCP のどこから変えた操作も入る。

| ツール | エンドポイント |
|---|---|
| `operation_history_list` | GET /projects/:projectId/operation-history?on=… |
| `operation_history_restore` | `UNDO`: POST …/operation-history/undo / `REDO`: POST …/redo / `GO_TO`: POST …/go-to（選んだ時点まで戻す・やり直す） |
| `deleted_item_list` | GET /projects/:projectId/deleted-items?model=…&treeId=…（削除済みの項目。だれが・いつ削除したかと中身） |
| `deleted_item_restore` | POST /projects/:projectId/deleted-items/restore（一緒に削除された項目とつながりごと復元） |

### 図の位置と、図に置いた画像（tools/diagrams.mjs）

| ツール | エンドポイント |
|---|---|
| `diagram_positions_save` | PUT で位置をまとめて保存。`kind`: FLOW=/business-flows/:id/nodes/positions / DFD=/dfd-diagrams/:id/positions / OBJECT_MAP=/projects/:id/data-objects/positions / ER=/projects/:id/er-positions |
| `diagram_elements_apply` | POST /projects/:projectId/diagram-elements/ops（足す・変える・消すをまとめて）。`replaceImages` なら PUT …/restore（まるごと置き換え） |

### イシューツリー・GAP（tools/issues_gaps.mjs）

| ツール | エンドポイント |
|---|---|
| `issue_tree_list` | GET /projects/:projectId/issue-trees |
| `issue_tree_get` | GET /issue-trees/:id |
| `issue_tree_create` | POST /projects/:projectId/issue-trees |
| `issue_node_add` | POST /issue-trees/:treeId/nodes |
| `issue_node_update` | PUT /issue-trees/:treeId/nodes/:nodeId |
| `issue_node_delete` | DELETE /issue-trees/:treeId/nodes/:nodeId |
| `issue_node_suggest` | POST /issue-trees/:treeId/nodes/:nodeId/ai-suggest（下に足す候補を AI が考える。登録はしない。AI の料金がかかる） |
| `gap_list` | GET /projects/:projectId/gap-items |
| `gap_create` | POST /projects/:projectId/gap-items |
| `gap_update` | PUT /gap-items/:id |
| `issue_tree_merge` | POST /issue-trees/:id/merge（2本のツリーを1本にまとめる。打ち手は元の原因の下へ。`dryRun` で件数だけ確かめられる） |
| `issue_tree_import_nodes` | POST /issue-trees/:treeId/import（ノードを 1〜1000 件まとめて追加。親を先に書き `parentIndex` で指す） |
| `gap_status_set` | POST /gap-items/:id/{resolve\|reopen}（解決済みにする / 未解決に戻す） |
| `gap_ledger_get` / `gap_ledger_upsert` | GET / PUT /projects/:projectId/gap-ledgers（GAP台帳の追記。渡した行・項目だけ変わる） |
| `gap_analysis_get` / `gap_analysis_replace` | GET / PUT /projects/:projectId/analysis-{pareto\|sensitivity\|gap\|leak}（PUT は全置換） |
| `overview_matrix_replace` | PUT /overview-matrices/:id（俯瞰マトリクスの中身を全置換。一覧・作成・削除は `record_*`） |

### TOBE・要求（tools/tobe_requirements.mjs）

| ツール | エンドポイント |
|---|---|
| `tobe_vision_list` | GET /projects/:projectId/tobe-visions |
| `tobe_vision_create` | POST /projects/:projectId/tobe-visions |
| `tobe_roadmap_list` | GET /projects/:projectId/tobe-roadmaps |
| `tobe_roadmap_create` | POST /projects/:projectId/tobe-roadmaps |
| `requirement_list` | GET /requirements/project/:projectId |
| `requirement_create` | POST /requirements |
| `requirement_update` | PUT /requirements/:id |
| `requirement_link_flow` | POST /requirements/:id/link-flow |
| `requirement_get` | GET /requirements/:id（紐付いたフローと CRUD を含む） |
| `requirement_parse` / `requirement_refine` | POST /requirements/parse / POST /requirements/:id/refine（AIで文章から作る / 詳しく書き直す） |
| `requirement_link_crud` | POST /requirements/:id/link-crud |
| `requirement_unlink` | DELETE /requirements/:id/{link-flow\|link-crud}/:mappingId |

### タスク（tools/tasks.mjs）

| ツール | エンドポイント |
|---|---|
| `task_list` | GET /projects/:projectId/tasks |
| `task_get` | GET /tasks/:id |
| `task_create` | POST /projects/:projectId/tasks（issueType / epicId / sprint / storyPoints も指定可） |
| `task_update` | PUT /tasks/:id |
| `task_bulk_update` | PUT /projects/:projectId/tasks/bulk（1 件でも不正なら何も変更しない） |
| `task_baseline_set` | POST /projects/:projectId/tasks/baseline（今の日程を計画として記録 / clear で消去） |
| `task_delete` | DELETE /tasks/:id |
| `task_dependency_add` | POST /tasks/:id/dependencies（type: FS\|SS\|FF\|SF、lagDays） |
| `task_dependency_remove` | DELETE /tasks/dependencies/:dependencyId |
| `task_suggest_from_meeting` | POST /projects/:projectId/tasks/suggest-from-meeting（議事録から、開始日・期限つきのタスクの案を AI が作る。マイルストーンと全体の日程を見る。登録はしない） |
| `task_suggest_from_gaps` | POST /projects/:projectId/tasks/suggest-from-gaps（GAP から、埋めるためのタスクの案を日程つきで AI が作る。登録はしない） |
| `meeting_task_draft_list` | GET /projects/:projectId/meeting-task-drafts（CRM から届いた会議に、自動で作ってあるタスク候補の件数と状態） |
| `meeting_task_draft_get` | GET /projects/:projectId/meeting-task-drafts/:occurrenceId（その候補の中身。AI は使わない） |
| `meeting_task_draft_finish` | PATCH /projects/:projectId/meeting-task-drafts/:occurrenceId（確認済みにする・確認待ちに戻す） |
| `task_dates_check` | POST /projects/:projectId/tasks/check-dates（これから入れる日付を、全体の日程・マイルストーン・休みと見比べる。AI は使わない） |
| `task_generate_from_issue_tree` | POST /projects/:projectId/tasks/generate-from-issue-tree（打ち手・行動ノードからタスクを作る） |
| `task_import_csv` | POST /projects/:projectId/tasks/import-{backlog\|jira}（課題キーで照合。同じCSVを再度取り込んでも重複しない） |

### リスク・ステークホルダー（tools/risks_stakeholders.mjs）

| ツール | エンドポイント |
|---|---|
| `risk_list` | GET /projects/:projectId/risks |
| `risk_create` | POST /projects/:projectId/risks |
| `risk_update` | PATCH /risks/:id |
| `risk_delete` | DELETE /risks/:id |
| `risk_signs` | GET /projects/:projectId/risks/signs（自動の点検。決まった規則で兆しを見つける。AI は使わない） |
| `risk_suggest` | POST /projects/:projectId/risks/suggest（記録や議事録を AI が読み、まだ無いリスクの候補を返す。登録はしない） |
| `risk_fill` | POST /projects/:projectId/risks/fill（登録済みのリスクの空欄に AI が案を出す。保存はしない） |
| `risk_review` | POST /risks/:id/review（見直しを残す。`result`: SAME=変わらない / GREW=大きくなった / CLOSED=終わった） |
| `risk_category_list` | GET /projects/:projectId/risk-categories（0件なら PMBOK RBS をシード） |
| `stakeholder_list` | GET /projects/:projectId/stakeholders |
| `stakeholder_create` | POST /projects/:projectId/stakeholders |
| `stakeholder_update` | PATCH /stakeholders/:id |
| `stakeholder_domain_assign` | PUT /stakeholders/:id/domain-assignments（領域×RACI 全置換） |

### マスタ（tools/masters.mjs）

| ツール | エンドポイント |
|---|---|
| `sub_project_list` | GET /projects/:projectId/sub-projects |
| `sub_project_create` | POST /projects/:projectId/sub-projects |
| `information_type_list` | GET /projects/:projectId/information-types |
| `information_type_create` | POST /projects/:projectId/information-types |
| `system_list` | GET /projects/:projectId/systems |
| `system_create` | POST /projects/:projectId/systems |
| `constraint_list` | GET /projects/:projectId/constraints |
| `constraint_create` | POST /projects/:projectId/constraints（`title` が必須） |
| `data_source_location_list` | GET /projects/:projectId/data-source-locations（一次データ所在マップ） |
| `data_source_location_create` | POST /projects/:projectId/data-source-locations（`sourceLinks` で複数リンク可） |
| `role_list` | GET /roles/project/:projectId（スイムレーンのレーン定義） |
| `role_create` | POST /roles（`type`: HUMAN\|SYSTEM\|OTHER 必須） |
| `glossary_term_list` / `glossary_term_create` | GET / POST /projects/:projectId/glossary-terms（用語集。`mappings` で各システムでの呼び名も登録） |
| `glossary_term_update` | PATCH /glossary-terms/:id |
| `glossary_mapping_create` | POST /glossary-terms/:termId/mappings |

### 会議・議事録・会議資料（tools/meeting_documents.mjs）

Google のドキュメント・スプレッドシート・スライドの中身を読むには、次のどちらかが必要:
- `google_share_accounts_get` が返すアカウントのどれか1つを、ファイルの共有設定で**閲覧者**に招待する（SERVICE_ACCOUNT=会社が登録したサービスアカウント。無ければシステム共通のもの / CONNECTED_ACCOUNT=プロジェクトに接続した Google アカウント）。
- プロジェクトに接続した Google アカウントが、もともとそのファイルを開ける。

招待したら `meeting_document_fetch` で読み込み、`meeting_document_get` の `fetchedContent` で本文を読む。

| ツール | エンドポイント |
|---|---|
| `meeting_list` / `meeting_create` | GET / POST /projects/:projectId/meetings（定例などの会議体） |
| `meeting_occurrence_list` / `meeting_occurrence_create` | GET / POST /projects/:projectId/meeting-occurrences（開催した会議の議事録。キーワード・開催日で検索。話したことの全文は `transcript` に入れ、`record_get`（`meeting_occurrence`）で読む） |
| `meeting_document_list` / `meeting_document_create` | GET / POST /projects/:projectId/meeting-documents（会議の資料。Google のリンクは `kind=GOOGLE_DOC`、PDF などのファイルは `file_upload` で登録してから `kind=FILE`＋`attachmentId`。`occurrenceId` で開催回に紐づく） |
| `meeting_document_get` / `meeting_document_update` / `meeting_document_delete` | GET / PATCH / DELETE /meeting-documents/:id（本文は `fetchedContent`） |
| `meeting_document_fetch` | POST /meeting-documents/:id/{fetch\|google-tabs}（Google から本文 / タブの一覧を読み込む） |
| `google_share_accounts_get` | GET /projects/:projectId/google-share-accounts（Google のファイルに閲覧者として招待するアカウント） |
| `google_url_check` | POST /projects/:projectId/google-check（Google の URL を読めるか確かめる。読めない理由も返る） |

### 確認事項・ご意見と決定の記録（tools/inquiries.mjs）

1件ずつの取得・作成・更新・削除は `record_*`（`type=inquiry` / `decision`）。まとめて入れるときは `feature_import`（`key=inquiries` / `decisions`）で、元の資料の番号 `ref` が同じものは更新になる。

| ツール | エンドポイント |
|---|---|
| `inquiry_list` | GET /projects/:projectId/inquiries（種類・状態・優先度・相手・期限切れ・キーワードで絞り込み） |
| `decision_list` | GET /projects/:projectId/decisions（新しい順。状態・キーワードで絞り込み） |
| `decision_create_from_inquiry` | POST /projects/:projectId/decisions（確認事項の回答から作る） |
| `decision_create_bulk` | POST /projects/:projectId/decisions/bulk（議事録の決定事項などをまとめて） |

### 日次ダイジェスト（tools/daily_digest.mjs）

Chat/メール/Drive更新などの生ログを、その日の要約として1件保存する置き場。要約自体はエージェント側が作る。`projectId`＋`date` で一意。

| ツール | エンドポイント |
|---|---|
| `daily_digest_list` | GET /projects/:projectId/daily-digests（日付降順。`fromDate`/`toDate` で絞り込み） |
| `daily_digest_create` | POST /projects/:projectId/daily-digests（同日分が既にあれば409。更新は `record_update`。`sourceLinks` で複数リンク可） |

### DFD・データオブジェクト（tools/data_objects_dfd.mjs）

| ツール | エンドポイント |
|---|---|
| `dfd_level1_get` | GET /projects/:projectId/dfd（get-or-create） |
| `dfd_level1_sync` | POST /projects/:projectId/dfd（冪等同期） |
| `dfd_level2_get` | GET /business-flows/:flowId/dfd |
| `dfd_level2_sync` | POST /business-flows/:flowId/dfd |
| `dfd_diagram_list` / `dfd_diagram_create` | GET / POST /projects/:projectId/dfd-diagrams（全体の図・追加した図・フローの図の一覧 / 図の追加。`copyFromId` で写しを作る） |
| `dfd_diagram_get` / `dfd_diagram_update` / `dfd_diagram_delete` | GET / PATCH / DELETE /dfd-diagrams/:id（題名と並び順の変更。削除できるのは追加した図だけ） |
| `dfd_node_add` | POST /dfd-diagrams/:diagramId/nodes（kind: FUNCTION\|EXTERNAL_ENTITY\|DATA_STORE） |
| `dfd_dataflow_add` | POST /dfd-diagrams/:diagramId/flows（矢印ラベルは `dataItem`） |
| `data_object_list` | GET /projects/:projectId/data-objects（`includeTables` で ER 図 /er-graph） |
| `data_object_create` | POST /projects/:projectId/data-objects |
| `data_object_update` | PATCH /data-objects/:id |
| `data_object_relation_create` | POST /projects/:projectId/data-object-relations |
| `data_object_import_from_dfd` | POST /projects/:projectId/data-objects/import-from-dfd（冪等） |
| `data_object_link_table` | PUT /tables/:tableId/data-object（null で解除） |
| `data_object_set_sub_project` | PUT /data-objects/:id/sub-project（領域紐付け。null で解除） |
| `data_object_annotation_create` | POST /projects/:projectId/data-object-annotations（kind: STICKY\|COMMENT\|SCOPE） |
| `data_object_apply_scope_links` | POST /data-object-annotations/:id/apply-scope-links（SCOPE枠内を一括領域紐付け） |
| `data_object_import_mermaid` | POST /projects/:projectId/data-objects/import-mermaid（Mermaid をAI解析→オブジェクトマップに取り込み。冪等。**Anthropic APIキー必須**、未設定は 400） |

### データカタログ（tools/catalog.mjs）

| ツール | エンドポイント |
|---|---|
| `table_list` | GET /tables/project/:projectId（`includeColumns` でカラムと CRUD の登録も） |
| `table_get` | GET /tables/:id（`columnId` を渡すと GET /tables/:id/columns/:columnId/crud-mappings） |
| `table_create` | POST /tables |
| `table_update` | PUT /tables/:id |
| `column_create` | POST /tables/:tableId/columns |
| `column_update` | PUT /tables/:tableId/columns/:columnId（部分更新） |
| `crud_mapping_create` | POST /tables/crud-mappings（columnId・roleId・operation 必須） |
| `table_import` | POST /tables/import/csv / POST /projects/:projectId/catalog/analyze-schema（CSV から / スキーマ定義の文章からAIで） |
| `role_permission_set` | PUT /api-endpoints/:id/roles/:roleId / PUT /statuses/:id/roles/:roleId（API・ステータスごとのロール権限） |

### PM（tools/pm.mjs）

| ツール | エンドポイント |
|---|---|
| `charter_get` | GET /projects/:projectId/charter |
| `charter_upsert` | PUT /projects/:projectId/charter（予算の補足・スポンサー・承認者に加え、`details` にまとめと小項目のリスト（`lists`） / 測れる目標 / 成功基準の表 / スコープの表（実施・対象外の行と、つながる要求・GAP） / 人・もの・金の行（ASIS → TOBE → GAP と、つながる GAP 一覧の項目）。渡した項目だけ変わる） |
| `charter_suggest` | POST /projects/:projectId/charter/suggest（実現すること・数値目標・成功基準・人もの金の候補を、記録から根拠つきで AI が出す。保存はしない） |
| `kpi_list` | GET /projects/:projectId/kpis（category/flowId/systemId フィルタ可） |
| `kpi_create` | POST /projects/:projectId/kpis（category: BUSINESS\|AI_QUALITY） |
| `kpi_update` | PATCH /kpis/:id |
| `kpi_generate` | POST /projects/:projectId/kpis/generate（KPI の案を AI が作り、下書きとして保存する。AI の料金がかかる） |
| `adoption_status_list` | GET /projects/:projectId/adoption-statuses |
| `adoption_status_upsert` | PUT /projects/:projectId/adoption-statuses/upsert |
| `change_log_list` | GET /projects/:projectId/change-logs（操作履歴・body含む。`limit` 可。会社/全体管理者限定） |

### RBAC（tools/rbac.mjs）

プロジェクト単位のメンバー権限。`project_member_*` は会社の管理者限定。
APIキーで使うときは `COMPANY_ADMIN` ロールのキーが必要（`GENERAL_USER` のキーは `project_my_access` だけ使える）。

| ツール | エンドポイント |
|---|---|
| `project_member_list` | GET /projects/:projectId/members（org 全ユーザー＋実効権限。userId はここから） |
| `project_member_set` | PUT /projects/:projectId/members/:userId（accessLevel: VIEW\|EDIT、upsert） |
| `project_member_remove` | DELETE /projects/:projectId/members/:userId（管理者以外は見えなくなる） |
| `project_my_access` | GET /projects/:projectId/my-access（使っているキー/トークンの実効権限。**最低 VIEW が必要**。アクセス権なしは accessLevel:null でなく 403） |

### AI設定・AI使用量（tools/ai_settings.mjs）

| ツール | エンドポイント |
|---|---|
| `ai_prompt_get` | GET /projects/:projectId/prompts[/:key]（`key` 省略で一覧） |
| `ai_prompt_update` | PUT /projects/:projectId/prompts/:key（モデルだけ・本文だけの変更も可） |
| `ai_prompt_reset` | POST /projects/:projectId/prompts/:key/reset（会社の標準に戻す） |
| `ai_standard_get` | GET /organizations/:organizationId/prompts[/:key]（会社の標準。会社の管理者だけ） |
| `ai_standard_update` | PUT /organizations/:organizationId/prompts/:key |
| `ai_standard_reset` | POST /organizations/:organizationId/prompts/:key/reset（はじめの設定に戻す） |
| `llm_usage_get` | GET /projects/:projectId/llm-usage（AI使用量と概算コスト。`period`: month / all） |

### ナレッジ（tools/knowledge.mjs）

| ツール | エンドポイント |
|---|---|
| `knowledge_ingest_start` | POST /projects/:projectId/ingestion-batches（文書の取り込みを開始。手元のファイルは先に `file_upload` の `target=INGESTION` で送る） |
| `knowledge_batch_status` | GET /ingestion-batches/:id（ファイルごとの進み具合） |
| `knowledge_batch_control` | POST /ingestion-batches/:id/{resume\|cancel}（再開 / 中止） |
| `knowledge_file_retry` | POST /ingestion-files/:id/retry（失敗したファイルだけやり直す） |
| `knowledge_graph_query` | GET /projects/:projectId/knowledge/{graph\|search}（`q` 省略でグラフ全体） |
| `knowledge_graph_pending` | GET /projects/:projectId/knowledge/graph/pending（まだグラフにつながっていない文書） |
| `knowledge_graph_write` | PUT /knowledge-documents/:id/graph（文書1件のタグ・実体・関係を書く。Brain Pro の AI の料金はかからない） |
| `knowledge_node_merge` | POST /knowledge-nodes/:id/merge（重複したノードを1つにまとめる） |
| `knowledge_library_search` | GET /projects/:projectId/knowledge-library/search（RAG・文書・ノード・チャット・外部資料を横断検索） |
| `knowledge_item_folders_set` | PUT /projects/:projectId/knowledge-library/items/:itemType/:itemId/folders（項目を入れるフォルダ） |

### エンティティの JSON 入出力（tools/entity_json.mjs）

フロー・DFD・イシューツリーを1つの JSON として取得し、編集して書き戻す。

| ツール | エンドポイント |
|---|---|
| `entity_json_schema` | GET /entity-json/schema（形式の確認。最初に呼ぶ） |
| `flow_get_json` / `flow_replace_json` | GET / PUT /business-flows/:id/json（フローをまるごと取得・置換） |
| `flow_create_json` | POST /projects/:projectId/flows/json |
| `dfd_get_json` / `dfd_replace_json` | GET / PUT /business-flows/:flowId/dfd/json, /projects/:projectId/dfd/json, /dfd-diagrams/:id/json（level 2 / level 1 / 追加した図） |
| `issue_tree_get_json` / `issue_tree_replace_json` | GET / PUT /issue-trees/:id/json |
| `issue_tree_create_json` | POST /projects/:projectId/issue-trees/json |

### プロジェクト・機能単位の入出力（tools/project_bundle.mjs, tools/feature_io.mjs）

| ツール | エンドポイント |
|---|---|
| `project_bundle_schema` | GET /export-schema（形式の確認） |
| `project_export` / `project_import` | GET /projects/:projectId/export / POST /projects/:projectId/import（プロジェクト全体） |
| `project_import_as_new` | POST /organizations/:organizationId/projects/import（複製・ひな形からの作成） |
| `feature_sections_list` / `feature_sections_schema` | GET /projects/:projectId/feature-sections / GET /feature-sections/schema（機能の一覧と形式） |
| `feature_export` / `feature_import` | GET / POST /projects/:projectId/feature-sections/:key/{export\|import}（機能1つだけ） |

### ジョブ（tools/jobs.mjs）

重いAI生成は**非同期ジョブ**。`ai_job_enqueue` で起票 → `ai_job_get` でポーリングして完了を待つ（本番 QStash／ローカル inline 実行）。

| ツール | エンドポイント |
|---|---|
| `ai_job_enqueue` | POST /projects/:projectId/ai-jobs（type: AI_MERMAID_OBJECTMAP\|AI_MERMAID_FLOW\|AI_KPI\|AI_ISSUE_SUGGEST、payload）。戻り `{jobId, status}`。MERMAID系は payload.mermaid（既存の Mermaid）か payload.description（説明文）のどちらか。OBJECTMAP は保存まで行う（再 import 不要）、FLOW は result に flow を返すだけ |
| `ai_job_get` | GET /jobs/:id（status=SUCCEEDED で result を読む） |
| `ai_jobs_list` | GET /projects/:projectId/jobs（直近一覧。`limit` 可）。`status` を渡すと GET /projects/:projectId/batch-jobs（試行の記録つき。管理者だけ） |

### ファイル（tools/files.mjs）

手元のファイルの場所（`/` か `~/` から始める）を渡す。送れる大きさは、添付が 100MB まで（4MB を超えるものは保管場所へ直接送る）、画像が 4MB まで、`INGESTION` が 50MB まで（本番では約4.5MB を超えると受け取れない）。
隠しファイル（`.env` や `.ssh` の中など）は送らず、保存先にすでにファイルがあるときは上書きしない。

| ツール | エンドポイント |
|---|---|
| `file_upload` | `target` で送り先を選ぶ。PROJECT / PHASE / TASK / FLOW / INFORMATION_TYPE=添付、SCREEN_IMAGE=画面一覧の画像、PAGE_SCREENSHOT=画面のスクリーンショット、INGESTION=ナレッジの取り込み用 |
| `file_text_get` | GET /attachments/:id/text（PowerPoint・Word・Excel・CSV・テキストの中身を文字で読む。長い資料は `offset` で続きを読む） |
| `file_download` | GET /attachments/:id/file、/screen-images/:id/file、/page-screenshots/:id/file、/knowledge-documents/:id/file、/ingestion-files/:id/file、/projects/:projectId/external-materials/:id/download-url（`kind` で選ぶ） |
| `task_import_excel_ai` | POST /projects/:projectId/tasks/import-excel-ai（Excel を AI が読んでタスクを作る。AI の料金がかかる） |
| `external_material_import` | POST /projects/:projectId/external-materials/prepare → 保管場所へ送信 → POST …/:importId/finalize（LINE・Slack で受け取った PDF / PPTX） |

### 外部サービスとの連携（tools/connections.mjs）

つなぐ操作と設定の変更は、パスワードやトークンを渡すので画面で行う。一覧に鍵は出ない。通知（Webhook）の送り先は、URL が鍵を兼ねることがあるのでサイト名だけを返す。

| ツール | エンドポイント |
|---|---|
| `connection_list` | GET /projects/:projectId/{github-connections\|database-connections\|tracker-connections\|webhooks\|ipro-webhook-sources}（`kind` で選ぶ。GITHUB は `historyOf` で同期の履歴） |
| `connection_run` | 同期・全件の取り込み・接続テスト・受け取りの停止と再開（`action`）。外部のサービスと通信する。GITHUB の同期は AI の料金もかかる |
| `connection_delete` | 連携の解除（鍵も消えるので元に戻せない）。GOOGLE_DRIVE も解除できる |

### チャットの履歴（tools/chat_history.mjs）

| ツール | エンドポイント |
|---|---|
| `chat_history_search` | GET /projects/:projectId/chat-history[/facets\|/messages/:id/context]（`view`: MESSAGES=発言の一覧 / FACETS=部屋・発言者ごとの件数 / CONTEXT=前後の会話） |

### CRM受信箱（tools/crm_inbox.mjs）

CRM から届いたチャットと議事録を、案件ごとにプロジェクトへ割り当てる。`crm_*` は会社の管理者のキーかトークンが必要。
`project_crm*` はプロジェクトの側からで、メンバーも、本人が CRM で見られるお客様・案件だけを入れられる。
受け口を作る・URL と署名の鍵を作り直す・CRM を読む鍵を入れる・受け口を消すのは、鍵を AI に渡さないため画面で行う。

| ツール | エンドポイント |
|---|---|
| `project_crm` | GET /projects/:projectId/crm（入れてあるお客様・案件と件数、できない理由） |
| `project_crm_search` | GET /projects/:projectId/crm/candidates（`q`） |
| `project_crm_link` | POST /projects/:projectId/crm/links（写し終わるまで `/resume` を続けて呼び、最後に `/links/:kind/:id/past` でこの1年の分も頼む） |
| `project_crm_unlink` | DELETE /projects/:projectId/crm/links/:kind/:id |
| `crm_inbox_tree` | GET /organizations/:organizationId/crm-inbox/tree（お客様 → 案件ごとの件数と、プロジェクトごとに入ってくるもの。`state`、`q`） |
| `crm_inbox_list` | GET /organizations/:organizationId/crm-inbox（`state`: unassigned / all / ignored、`q`、`companyId`・`dealId`、`limit`・`offset`） |
| `crm_inbox_preview` | GET /organizations/:organizationId/crm-inbox/threads/:threadId |
| `crm_inbox_assign` | POST /organizations/:organizationId/crm-inbox/assign（写し終わるまで `/resume` を続けて呼ぶ。下の3つも同じ） |
| `crm_deal_project_set` | PUT /organizations/:organizationId/crm-inbox/deals/:dealId |
| `crm_company_default_set` | PUT /organizations/:organizationId/crm-inbox/companies/:companyId |
| `crm_inbox_ignore` | POST /organizations/:organizationId/crm-inbox/ignore |
| `crm_connection` | GET・PATCH /organizations/:organizationId/crm-connection（状態を見る・止める・再開する） |

## 汎用 `api_request` の使い方

ほとんどの操作は専用ツールか `record_*` でできる。新しく増えたルートを試すときや、生の応答を見たいときは、
まず `list_capabilities` で探す。絞り込むと本文の項目も返る:

```
list_capabilities { "domain": "GAP" }
→ { "method": "GET", "path": "/projects/{projectId}/gap-items", "query": "phaseId, priority, status" } など
```

見つけた method/path を `api_request` で叩く（path に `/api` は付けない）:

```
api_request {
  "method": "GET",
  "path": "/projects/xxx/gap-items",
  "query": { "status": "OPEN", "priority": "HIGH" }
}
```

ファイルの受け渡し（multipart）は `api_request` ではできない。`file_upload` と `file_download` を使う。

## ファイル構成

```
mcp/
├── index.mjs                  # エントリ（McpServer + 全モジュール登録 + stdio）
├── excluded_routes.mjs        # ツールにしないルートと、その理由
├── lib/
│   ├── api.mjs                # fetch クライアント（x-api-key、multipart、ファイルの取得、エラー整形、ok/wrap）
│   ├── files.mjs              # 手元のファイルの読み書き（大きさ・種類・隠しファイル・上書きの確認）
│   ├── route.mjs              # "PATCH /xxx/:id" の :id を引数で埋める
│   ├── openapi.mjs            # /api/docs-json のキャッシュ（ルートの一覧・本文の項目）
│   └── test-*.mjs             # テスト用の補助
└── tools/
    ├── generic.mjs            # list_capabilities / api_request / whoami
    ├── records.mjs            # record_*（種類 → ルートの表。単純な操作はここに1行足す）
    ├── projects.mjs           # 組織・プロジェクト・フェーズ
    ├── flows.mjs              # 業務フロー・業務定義
    ├── flow_snapshots.mjs     # 業務フローの控えを残す・戻す
    ├── operation_history.mjs  # 操作履歴（戻す・やり直す）と、削除済みの項目
    ├── diagrams.mjs           # 図の位置の一括保存・図に置いた画像
    ├── issues_gaps.mjs        # イシューツリー・GAP
    ├── tobe_requirements.mjs  # TOBEビジョン/ロードマップ・要求
    ├── tasks.mjs              # タスク（WBS）
    ├── risks_stakeholders.mjs # リスク（RBS）・ステークホルダー（RACI）
    ├── masters.mjs            # 領域/情報種別/システム/制約/一次データ所在/ロール/用語集
    ├── meeting_documents.mjs  # 会議体・議事録・会議資料（Google の読み込み）
    ├── inquiries.mjs          # 確認事項・ご意見と決定の記録（絞り込みの一覧・回答からの作成・まとめて作成）
    ├── daily_digest.mjs       # 日次ダイジェスト（projectId+dateで一意。sourceLinksで複数リンク）
    ├── data_objects_dfd.mjs   # DFD・データオブジェクト（領域紐付け/注釈/Mermaidインポート含む）
    ├── catalog.mjs            # テーブル/カラム/CRUD
    ├── pm.mjs                 # 憲章/KPI/導入状況/変更履歴
    ├── rag.mjs                # Claude圧縮RAG索引の生成・状態確認・横断検索
    ├── ai_settings.mjs        # プロンプト・モデルの設定、AI使用量
    ├── knowledge.mjs          # 文書の取り込み・ナレッジグラフ・ナレッジライブラリ
    ├── entity_json.mjs        # フロー/DFD/イシューツリーの JSON 入出力
    ├── feature_io.mjs         # 機能単位の入出力
    ├── project_bundle.mjs     # プロジェクト全体の入出力
    ├── share_links.mjs        # 図の共有リンク
    ├── rbac.mjs               # プロジェクト単位メンバー権限（VIEW/EDIT）・my-access
    ├── files.mjs              # ファイルの受け渡し・Excel からのタスク作成・外部資料の登録
    ├── connections.mjs        # 外部サービスとの連携（一覧・同期・テスト・解除）
    ├── chat_history.mjs       # チャットの履歴の検索
    ├── crm_inbox.mjs          # CRM受信箱（チャットと議事録を案件ごとにプロジェクトへ割り当てる）
    └── jobs.mjs               # 非同期AIジョブ（enqueue → ai_job_get ポーリング）
```

## テスト

```bash
node --test
```

- `routes.test.mjs` は、ツールが呼ぶルートがバックエンドにあること、逆にバックエンドの全ルートが
  ツール・`record_*` の表・`excluded_routes.mjs` のどれかに入っていることを確かめる。
  バックエンドにルートを足したら、ツールか表に足すか、入れない理由を `excluded_routes.mjs` に書く。
- `readme.test.mjs` は、この README にすべてのツールと種類が載っていて、件数が合っていることを確かめる。
- ファイルの送受信は、手元に立てた HTTP サーバーで確かめる（外部へは通信しない）。
