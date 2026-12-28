# Brain Pro — AI連携ガイド（MCP / REST API）

> このドキュメントは、生成AIエージェント（Claude など）が **Brain Pro**（= brain-pro バックエンド）を
> 自走して操作するための統合ガイドです。AIが仕様を読んで自力で「プロジェクト作成 → 業務フロー → 課題 → GAP → タスク」までを
> 完遂できることをゴールにしています。
>
> 記載のツール名・エンドポイントはすべて実在するものです（裏取り元: `mcp/tools/*.mjs` と `GET /api/docs-json`）。
> 旧 `docs/01〜06`（2024-12 の「DataFlow」データカタログSaaS 設計書）は前身プロダクトの設計書であり、
> 現行の AI 連携仕様は本ドキュメントが正です。

---

## 1. 概要

**Brain Pro** は、IPLoT 方法論（Ph.0 背景 → Ph.1 現状把握/ASIS → Ph.2 ヒアリング → Ph.3 課題構造化 →
Ph.4 TOBE設計+GAP → Ph.5 提案 → Ph.6 要件定義 → Ph.7 推進）を一気通貫でデータモデル化した
プロジェクト管理ツールです。1つのプロジェクトの中で次が連鎖します。

1. **現状把握（ASIS）** — 業務フロー（スイムレーン）で現状の仕事の流れ・担当ロール・流れる情報を描く
2. **課題分析（イシューツリー / GAP）** — 「なぜ型(WHY)」で原因を掘り、「打ち手型(SOLUTION)」で対策を出す。ASIS↔TOBE の差分を **GAP** として台帳化＝これが本当の課題
3. **あるべき姿（TOBE）** — TOBEビジョン / ロードマップ / TOBE業務フロー
4. **GAP → 要件 / CRUD** — GAP を要件（Requirements）へ、データカタログ（テーブル・カラム）と CRUD マッピングへ展開
5. **推進** — タスク（WBS/ガント）・リスク（RBS）・ステークホルダー（RACI）・KPI（業務KPI×AI精度KPI）・導入状況（定着度）
6. **データの可視化** — DFD（データフロー図）Level1/Level2、オブジェクト関係性マップ / ER図 を業務フローの入出力から半自動生成

### 接続は2系統

| 系統 | 何 | こんなとき |
|---|---|---|
| **(a) MCP サーバ** | リポジトリ同梱 `mcp/index.mjs`（Node, stdio）。専用ツール ＋ `record_*` ＋ 任意のルートを叩く `api_request` | Claude Code / Desktop から対話的に操作する。**まずこちらを推奨** |
| **(b) REST API + Swagger** | `/api` 以下の全ルート。機械可読仕様 `GET /api/docs-json`、人間用 UI `GET /api/docs` | スクリプト/他言語から叩く、MCP に無い操作を直接叩く |

MCP は内部でこの REST を叩いているだけなので、両者は同じバックエンド・同じ権限で動きます。

---

## 2. 認証

### ベースURL

| 環境 | ベースURL（REST） | MCP の `AIDATAFLOW_API_URL` |
|---|---|---|
| 本番 | `https://brain-pro-api.vercel.app/api` | `https://brain-pro-api.vercel.app` |
| ローカル | `http://localhost:5021/api` | `http://localhost:5021`（既定） |

> REST 直叩きは `/api` 付き。MCP の `AIDATAFLOW_API_URL` は `/api` を**付けない**（クライアントが自動で前置する）。

### 認証ヘッダ（いずれか）

OpenAPI のセキュリティスキーム名は **`api-key`**（ヘッダ `x-api-key`）と **`bearer`**（`Authorization: Bearer ...`）です。

```
x-api-key: sk_xxxxxxxx...
# または
Authorization: Bearer sk_xxxxxxxx...
# または（UIログインで得た）JWT
Authorization: Bearer <JWT>
```

`GET /api/docs-json`（OpenAPI 仕様の取得）だけは**認証不要**です。

### APIキー発行手順

平文キー `sk_...` は**作成レスポンスでのみ**返ります（以後は `keyPrefix` のみ）。発行できるのは会社の管理者で、画面ログイン（JWT）が必要です。
JWT はログインしたユーザーの権限で、APIキーは発行時の `role` で動きます。

| role | できること |
|---|---|
| `COMPANY_ADMIN` | 会社の全プロジェクトの読み書き、メンバー権限の設定（members 系） |
| `GENERAL_USER` | 発行時に `projectIds`（または `projectId`）で指定したプロジェクトだけの読み書き。指定は必須 |

```bash
# 1) ログインして JWT（accessToken）を得る
curl -s -X POST https://brain-pro-api.vercel.app/api/auth/login \
  -H "Content-Type: application/json" \
  -d '{"email":"demo@iplot.local","password":"password123"}'
# → { "accessToken": "<JWT>", "user": {...} }

# 2) 会社IDを調べる
curl -s https://brain-pro-api.vercel.app/api/organizations -H "Authorization: Bearer <JWT>"

# 3) APIキーを発行（name・role・organizationId が必須。返る "key" が平文 sk_...）
curl -s -X POST https://brain-pro-api.vercel.app/api/api-keys \
  -H "Authorization: Bearer <JWT>" -H "Content-Type: application/json" \
  -d '{"name":"ai-agent","role":"COMPANY_ADMIN","organizationId":"<会社ID>"}'
# → { "id":"...", "name":"ai-agent", "keyPrefix":"sk_xxxx", "key":"sk_xxxxxxxx..." }
```

一覧: `GET /api/api-keys` ／ 失効: `DELETE /api/api-keys/:id`。

> **デモ**: 本番（UI `https://brain-pro.iplot.jp` / API `https://brain-pro-api.vercel.app`）には
> 全機能サンプル「発注業務DX」と `demo@iplot.local` / `password123` が投入済み。
> ローカル既定シードは `admin@example.com` / `dev@example.com`、`demo@iplot.local` は `npm run seed:demo` で作成。

---

## 3. 権限モデル（RBAC）

権限は **2層**で効きます。

### (1) 会社（組織）ロール

ユーザーは所属組織で `OWNER` / `ADMIN` / `MEMBER` のいずれか。

- **会社管理者** = `OWNER` / `ADMIN`。配下プロジェクトに常に EDIT が効き、メンバー権限の設定や操作履歴の閲覧ができる。
- **全体管理者（super-admin）** = `SUPER_ADMIN_EMAILS` で起動時に付与される特権ユーザー。全社・全プロジェクトをまたいで EDIT・管理ができる。
- **会社（組織）の作成は全体管理者のみ**（`POST /api/organizations`）。

### (2) プロジェクト単位のメンバー権限

各ユーザーにプロジェクトごとの明示権限 `VIEW`（閲覧専用）/ `EDIT`（編集可）を付与できます。
明示が無い `MEMBER` / `VIEWER` には見えません（一覧にも出ず、開くと `403`）。だれも登録していないプロジェクトは、会社管理者だけが開けます。
プロジェクトを作った人は、自動で `EDIT` のメンバーになります。会社から外れた人は、登録が残っていても開けません。

| 操作 | REST | MCP | 権限 |
|---|---|---|---|
| 自分の実効権限を確認 | `GET /projects/:projectId/my-access` | `project_my_access` | **最低 VIEW**（後述） |
| メンバー一覧＋実効権限 | `GET /projects/:projectId/members` | `project_member_list` | 管理者限定 |
| 明示権限を upsert | `PUT /projects/:projectId/members/:userId` body `{accessLevel:"VIEW"｜"EDIT"}` | `project_member_set` | 管理者限定 |
| 明示権限を削除（管理者以外は見えなくなる） | `DELETE /projects/:projectId/members/:userId` | `project_member_remove` | 管理者限定 |

### 挙動の要点（AIが踏みやすい落とし穴）

- **閲覧専用（VIEW）で書き込むと `403 Forbidden`**。読み取り（GET）は通る。書き込みで 403 が出たら、まず `my-access` で自分の権限を確認する。
- **`my-access` 自体も最低 VIEW を要する**（GET なので ProjectAccessGuard が `view` を要求する）。VIEW も EDIT も無いユーザー（=実効 `null` 相当）が呼ぶと、`{accessLevel:null}` ではなく **`403`** が返る。つまり「権限が全く無い project に対し my-access で安全確認する」ことはできず、アクセスできない project かどうかの切り分けは、403 が返ること自体で判断する。
- **メンバー管理 API（members 系）・操作履歴（`change-logs`）は管理者以外 `403`**。APIキーで members 系を使うには `COMPANY_ADMIN` ロールのキーが必要。
- **画面ログイン専用の操作は、APIキーとトークンでは `403`**。キーやトークンの発行・失効、招待リンク、会社の設定とメンバー、プロフィールとパスワードの変更、AIのAPIキーの保存、プロジェクトの削除が該当する。
- **別のプロジェクトの ID を渡すと `404`**。ID は必ず同じプロジェクトの一覧から取る。
- `members` の対象 `userId` は必ず `project_member_list` の値を使う（同一組織のメンバーである必要がある）。

---

## 4. 非同期ジョブ（AI生成）

時間のかかる AI 生成（図の取り込み・KPI 生成・イシュー候補生成など）は、同期で待たず**ジョブとして起票（enqueue）→ ポーリング**します。
本番は **Upstash QStash** 経由で非同期実行、ローカルは enqueue 内で inline 実行されます。

### 手順（enqueue → poll）

```bash
H=(-H "x-api-key: $KEY" -H "Content-Type: application/json")
BASE=https://brain-pro-api.vercel.app/api

# 1) 起票（type 必須。payload は種別ごとの入力。秘匿情報は入れない）
#    AI_MERMAID_OBJECTMAP / AI_MERMAID_FLOW は payload.mermaid（既存の Mermaid）か payload.description（説明文）のどちらかが必須。
curl -s -X POST "${H[@]}" $BASE/projects/<projectId>/ai-jobs \
  -d '{"type":"AI_MERMAID_OBJECTMAP","payload":{"mermaid":"erDiagram\n  CUSTOMER ||--o{ ORDER : places"}}'
# → { "jobId":"<jobId>", "status":"QUEUED" }

# 2) 完了までポーリング（status が SUCCEEDED / FAILED になるまで数秒間隔）
curl -s "${H[@]}" $BASE/jobs/<jobId>
# → { "id","type","status":"SUCCEEDED","result":{ ... } }

# 3) 直近ジョブ一覧
curl -s "${H[@]}" "$BASE/projects/<projectId>/jobs?limit=20"
```

MCP では `ai_job_enqueue` → `ai_job_get`（ポーリング）→ `ai_jobs_list`。

### type 一覧

| type | 内容 | payload（必須） | result |
|---|---|---|---|
| `AI_MERMAID_OBJECTMAP` | Mermaid（erDiagram 等）か説明文から、**オブジェクト関係性マップに取り込む（保存される）** | `mermaid` か `description` | `{ kind:"OBJECT_GRAPH", graph }`（取り込み後のマップ） |
| `AI_MERMAID_FLOW` | Mermaid（flowchart 等）か説明文から、**業務フロー構造（roles/nodes/edges）に変換**（保存はしない） | `mermaid` か `description`。任意で `flowKind`（`ASIS`｜`TOBE`） | `{ kind:"MERMAID_FLOW", flow }`（クライアント側で適用する） |
| `AI_KPI` | KPI 候補を生成（DRAFT で永続） | `category`（`BUSINESS`｜`AI_QUALITY`）ほか任意 | `{ kind:"KPIS", kpis }` |
| `AI_ISSUE_SUGGEST` | イシュー（課題/原因/打ち手）候補を生成 | `context`（`IssueNodeSuggestContext` 相当） | `{ kind:"ISSUE_SUGGESTIONS", suggestions }` |

> **重要**: MERMAID 系は `mermaid`（既存の Mermaid）と `description`（説明文）のどちらかを渡します。両方無いと FAILED になります。
> `AI_MERMAID_OBJECTMAP` はジョブ内で保存まで終わるので、`result` を `import-mermaid` に渡し直さないでください（二重取り込みになります）。
> `AI_MERMAID_FLOW` は `result` に構造を返すだけです。フローに直接保存するなら `POST /business-flows/:id/import-mermaid`（MCP `flow_mermaid_import`）を使います。
> `GET /jobs/:id` は `payload` を返しません。失敗の理由は `error` に入ります。

### AI を呼ぶ操作の失敗

AI を呼ぶ操作（同期・ジョブとも）には Anthropic APIキーの設定が必要で、無いと 400 になります。
呼び出しに失敗したときは、日本語の理由とともに次の状態が返ります。

- **422** — APIキーが無効・モデルが使えない・入力が受け付けられない。設定か入力を直す。
- **503** — AI 側の混雑・利用上限・時間切れ。時間をおいて再実行する。

使うモデルと指示文は機能ごとに変えられます（`ai_prompt_get` / `ai_prompt_update` / `ai_prompt_reset`）。会社の管理者は、全プロジェクトの標準も決められます（`ai_standard_get` / `ai_standard_update` / `ai_standard_reset`）。使用量と概算コストは `llm_usage_get` で見られます。

---

## 5. MCP ツールの地図

まず専用ツール、次に `record_*`、最後に `api_request` の順に使います。MCP path は `/api` 無し、REST は `/api` 付き。

### コア / 脱出ハッチ（generic）
| ツール | 対応 | 用途 |
|---|---|---|
| `whoami` | `GET /auth/me` | 疎通・認証確認（**最初に呼ぶ**） |
| `list_capabilities` | `GET /docs-json` を解析 | 全ルートをタグ別に列挙。`domain`（タグ名かパスの一部）で絞り込むと本文の項目も返る |
| `api_request` | 任意ルート | 専用ツールにも `record_*` にも無い操作を直接実行 |

### レコードの汎用操作（records）
`record_list` / `record_get` / `record_create` / `record_update` / `record_delete` に種類（`type`）を渡して、専用ツールの無い単純な操作を行います。
`patch`（作成なら `data`）を `{}` にすると、送れる項目の一覧が返ります（何も変わりません）。関連付けの置き換えは `record_links_set`。
会社・プロジェクト・メンバー・招待・APIキー・トークン・設定・外部との接続は対象外です。

### モジュール別（代表ツール。全一覧は `mcp/README.md`）
| モジュール | 代表ツール |
|---|---|
| 組織・プロジェクト・フェーズ（projects） | `org_list` / `project_list` / `project_create` / `project_get` / `project_update` / `phase_initialize` / `phase_update` / `project_readiness_get`（設定の充実度） / `project_readiness_analyze`（AIの講評） |
| 業務フロー ASIS/TOBE（flows） | `flow_list` / `flow_get` / `flow_create` / **`flow_graph_create`**（一括作成） / `flow_check`（検査） / `flow_mermaid_import` / `flow_node_io_set` / `flow_child_create` / `flow_definition_upsert` / `flow_info_get` |
| イシューツリー・GAP（issues_gaps） | `issue_tree_create` / `issue_tree_import_nodes` / `issue_node_add` / `gap_create` / `gap_update` / `gap_status_set` / `gap_ledger_upsert` / `gap_analysis_replace` / `overview_matrix_replace` |
| TOBE・要件（tobe_requirements） | `tobe_vision_create` / `tobe_roadmap_create` / `requirement_create` / `requirement_parse` / `requirement_link_flow` / `requirement_link_crud` |
| タスク（tasks） | `task_list` / `task_create` / `task_update` / `task_bulk_update` / `task_baseline_set` / `task_dependency_add` / `task_generate_from_issue_tree` / `task_import_csv` |
| リスク・ステークホルダー（risks_stakeholders） | `risk_category_list` / `risk_create` / `stakeholder_create` / `stakeholder_domain_assign` |
| マスタ（masters） | `sub_project_create`（領域） / `information_type_create` / `system_create` / `constraint_create` / `role_create` / `data_source_location_create` / `glossary_term_create` |
| 会議・資料（meeting_documents） | `meeting_create` / `meeting_occurrence_create`（議事録） / `meeting_document_create` / `meeting_document_fetch` / `google_share_accounts_get` |
| 確認事項・決定の記録（inquiries） | `inquiry_list` / `decision_list` / `decision_create_from_inquiry` / `decision_create_bulk` |
| CRM受信箱（crm_inbox） | `crm_inbox_tree` / `crm_inbox_list` / `crm_inbox_preview` / `crm_inbox_assign` / `crm_deal_project_set` / `crm_company_default_set` / `crm_inbox_ignore` / `crm_connection`（会社の管理者だけ） / `project_crm` / `project_crm_search` / `project_crm_link` / `project_crm_unlink`（プロジェクトのメンバーも。10章） |
| 日次ダイジェスト（daily_digest） | `daily_digest_list` / `daily_digest_create` |
| DFD・データオブジェクト（data_objects_dfd） | `dfd_level1_sync` / `dfd_level2_sync` / `data_object_list` / `data_object_relation_create` / `data_object_import_from_dfd` / `data_object_import_mermaid` / `data_object_apply_scope_links` |
| データカタログ（catalog） | `table_list` / `table_create` / `table_import` / `column_create` / `crud_mapping_create` / `role_permission_set` |
| PM（pm） | `charter_upsert`（背景・目的の文章と、小項目・測れる目標・成功基準の表・人もの金の行） / `kpi_create` / `adoption_status_upsert` / `change_log_list`（管理者限定） |
| 権限（rbac） | `project_my_access` / `project_member_list` / `project_member_set` / `project_member_remove` |
| ジョブ（jobs） | `ai_job_enqueue` / `ai_job_get` / `ai_jobs_list` |
| AI設定（ai_settings） | `ai_prompt_get` / `ai_prompt_update` / `ai_prompt_reset` / `ai_standard_get` / `ai_standard_update` / `ai_standard_reset` / `llm_usage_get` |
| RAG索引（rag） | `rag_search` / `rag_generate` / `rag_status` |
| ナレッジ（knowledge） | `knowledge_ingest_start` / `knowledge_batch_status` / `knowledge_graph_query` / `knowledge_library_search` |
| まるごと入出力（entity_json / project_bundle / feature_io） | `flow_get_json` / `flow_replace_json` / `project_export` / `project_import` / `feature_export` / `feature_import` |
| 共有リンク（share_links） | `share_link_issue` / `share_link_get` / `share_link_revoke` — 図の閲覧URL（`https://brain-pro.iplot.jp/share/{flow\|dfd\|object-map\|issue-tree}/<token>`、scope=PUBLIC/ORG） |

> わざとツールにしていないのは、ログイン・鍵・招待・会社の設定・連携の新しい接続（鍵を渡すもの）・人がする承認などです。
> 一覧と理由は `mcp/excluded_routes.mjs` にあります。ファイルは `file_upload` で送れます（1回 4MB まで）。

### 会議の資料（Google）を読むための準備

Google のドキュメント・スプレッドシート・スライドは、次のどちらかで読みます。

- **招待用アカウント（サービスアカウント）** — 会社の管理者が「外部連携」で鍵（JSON）を登録し、表示されたアドレスをファイルやフォルダの**閲覧者**に招待する。会社の全プロジェクトで使う。サーバーの環境変数 `GOOGLE_SA_KEY_B64` に鍵（JSON を base64 にしたもの）を置くと、鍵を登録していない会社の分として使う。
- **プロジェクトに接続した Google アカウント** — 画面で接続する。そのアカウントがファイルを開ければ読める。

招待する相手のメールアドレスは `google_share_accounts_get`（`GET /projects/:projectId/google-share-accounts`）で調べます。どれか1つを招待すれば読めます。

### Claude Code / Desktop への登録

```bash
# Claude Code（本番に向ける例）
claude mcp add brain-pro \
  -e AIDATAFLOW_API_KEY=sk_xxxxxxxx... \
  -e AIDATAFLOW_API_URL=https://brain-pro-api.vercel.app \
  -- node /Users/kazuyukijimbo/brain-pro/mcp/index.mjs
```

```jsonc
// Claude Desktop（claude_desktop_config.json）
{
  "mcpServers": {
    "brain-pro": {
      "command": "node",
      "args": ["/Users/kazuyukijimbo/brain-pro/mcp/index.mjs"],
      "env": {
        "AIDATAFLOW_API_URL": "https://brain-pro-api.vercel.app",
        "AIDATAFLOW_API_KEY": "sk_xxxxxxxx..."
      }
    }
  }
}
```

| 環境変数 | 既定 | 説明 |
|---|---|---|
| `AIDATAFLOW_API_URL` | `http://localhost:5021` | バックエンドのベースURL（`/api` は付けない） |
| `AIDATAFLOW_API_KEY` | （必須） | 発行した `sk_...` キー |

---

## 6. REST 早見表（主要リソースCRUD）

完全な機械可読仕様は **`GET /api/docs-json`**（OpenAPI 3）、人間用 UI は **`GET /api/docs`（Swagger UI）**。
全ルートと本文の項目は `skills/brain-pro/references/api-cheatsheet.md` にあります。主要リソースのみ抜粋:

| リソース | 一覧 | 作成 | 取得/更新 |
|---|---|---|---|
| 組織 | `GET /organizations` | `POST /organizations`（全体管理者のみ） | — |
| プロジェクト | `GET /organizations/:organizationId/projects` | `POST /organizations/:organizationId/projects`（*name,*slug） | `GET`/`PUT /projects/:id` |
| メンバー権限 | `GET /projects/:projectId/members` | — | `PUT`/`DELETE /projects/:projectId/members/:userId`・`GET /projects/:projectId/my-access` |
| フェーズ | `GET /projects/:projectId/phases` | `POST /projects/:projectId/phases/initialize`（冪等） | `PUT /phases/:id`・`POST /phases/:id/transition` |
| 業務フロー | `GET /business-flows/project/:projectId/all` | `POST /business-flows`（*projectId,*name,kind） | `GET`/`PUT`/`DELETE /business-flows/:id` |
| フローノード | `GET /business-flows/:id`（同梱） | `POST /business-flows/:flowId/graph`（工程と矢印を一括。座標は不要）・1つだけ足すなら `/nodes`（*label） | `PUT`/`DELETE /business-flows/:flowId/nodes/:nodeId` |
| イシューツリー | `GET /projects/:projectId/issue-trees` | `POST /projects/:projectId/issue-trees`（type=WHY｜SOLUTION） | `GET`/`PUT`/`DELETE /issue-trees/:id`・ノード `POST /issue-trees/:treeId/nodes`、まとめて `POST /issue-trees/:treeId/import` |
| GAP | `GET /projects/:projectId/gap-items` | `POST /projects/:projectId/gap-items`（*businessArea） | `PUT /gap-items/:id`・`POST /gap-items/:id/resolve`・`/reopen` |
| 要件 | `GET /requirements/project/:projectId` | `POST /requirements`（*projectId,*title） | `PUT /requirements/:id`・`POST /requirements/:id/link-flow` |
| タスク | `GET /projects/:projectId/tasks` | `POST /projects/:projectId/tasks`（*title） | `PUT`/`DELETE /tasks/:id`・`POST /tasks/:id/dependencies` |
| リスク | `GET /projects/:projectId/risks` | `POST /projects/:projectId/risks` | `PATCH`/`DELETE /risks/:id` |
| 確認事項・ご意見 | `GET /projects/:projectId/inquiries` | `POST /projects/:projectId/inquiries`（*title） | `GET`/`PATCH`/`DELETE /inquiries/:id` |
| 決定の記録 | `GET /projects/:projectId/decisions` | `POST /projects/:projectId/decisions`（*title か *inquiryId）・`/decisions/bulk` | `GET`/`PATCH`/`DELETE /decisions/:id` |
| ステークホルダー | `GET /projects/:projectId/stakeholders` | `POST /projects/:projectId/stakeholders`（*name） | `PATCH /stakeholders/:id`・`PUT /stakeholders/:id/domain-assignments` |
| KPI | `GET /projects/:projectId/kpis` | `POST /projects/:projectId/kpis`（*name,category） | `PATCH /kpis/:id` |
| データカタログ | `GET /tables/project/:projectId` | `POST /tables`（*projectId,*name）・`POST /tables/:tableId/columns` | `PUT /tables/:id`・`POST /tables/crud-mappings` |
| DFD | `GET /projects/:projectId/dfd`・`GET /business-flows/:flowId/dfd` | `POST .../dfd`（冪等同期） | `POST /dfd-diagrams/:diagramId/nodes`・`/flows` |
| オブジェクト関係性マップ | `GET /projects/:projectId/data-objects` | `POST /projects/:projectId/data-objects`・`/data-object-relations` | `POST .../import-from-dfd`・`.../import-mermaid`（**AI解析。Anthropic APIキー必須**）・`PUT /data-objects/:id/sub-project` |
| ジョブ | `GET /projects/:projectId/jobs` | `POST /projects/:projectId/ai-jobs`（*type） | `GET /jobs/:id`（ポーリング） |
| 操作履歴 | `GET /projects/:projectId/change-logs`（管理者限定） | — | — |
| 削除済みの項目 | `GET /projects/:projectId/deleted-items?model=risk,task`（だれが・いつ削除したかと、削除したときの中身） | `POST /projects/:projectId/deleted-items/restore`（*model, *id） | — |

> 削除した項目は `is_deleted` の印を付けて残る。項目を追加する前に、登録済みの一覧と `deleted-items` を見て、人が削除したもの（`byPerson: true`）を作り直さず、まだ挙がっていない次の候補を追加する。AI が候補を出す API の返事の `known` には、登録済み（`ACTIVE`・`DONE`）か削除済み（`DELETED`）のため候補に入れなかったものが入る。
> enum は仕様の候補値のみを使う（例 `kind`=ASIS｜TOBE、`accessLevel`=VIEW｜EDIT、ジョブ `type`=上記4種）。
> `analysis-*`・`cruoa`・`overview-matrices` の PUT は、まるごと置換する。渡さなかった行は消えるので、先に GET で読む。`gap-ledgers` の PUT は、渡した行の渡した項目だけを更新する。

---

## 7. 代表レシピ

詳細なコピペ例（curl / MCP）は `skills/brain-pro/references/recipes.md`。ここは流れの要点のみ。

### ① プロジェクト作成 → フロー → 課題 → GAP → タスク
1. `org_list` → organizationId（`GET /organizations`）
2. `project_create { organizationId, name, slug }`（`POST /organizations/:organizationId/projects`）→ projectId
3. `phase_initialize { projectId }`（Ph.0〜7 冪等）
4. `role_create`（レーン: 営業/経理/基幹システム…、type=HUMAN｜SYSTEM｜OTHER）
5. `flow_create { projectId, name, kind:"ASIS" }` → `flow_graph_create { flowId, nodes, edges }`（工程と矢印を一括。座標は書かない）→ `check` の指摘を直す
   - Mermaid か説明文があるなら `flow_mermaid_import { id:flowId, mermaid }` / `{ id:flowId, description }`
6. `issue_tree_create { type:"WHY", rootQuestion }` → `issue_node_add { kind:"ISSUE" }`→`{ kind:"CAUSE", parentId }`（なぜ掘り。まとめて足すなら `issue_tree_import_nodes`）
7. `issue_tree_create { type:"SOLUTION" }` → `issue_node_add { kind:"COUNTERMEASURE", recommendation:"ADOPT" }`
8. `gap_create { projectId, businessArea, asisDescription, tobeDescription, gapDescription, priority, issueTreeId }`
9. `task_create { projectId, title, issueNodeId }`（打ち手ノードからタスク化）→ `task_dependency_add` で順序付け

### ② オブジェクトマップ生成（3通り）
- **フローから半自動**: `flow_node_io_set`（入出力）→ `dfd_level1_sync` → `data_object_import_from_dfd` → `data_object_relation_create`
- **Mermaid から取り込む**: `data_object_import_mermaid { projectId, mermaid:"erDiagram\n CUSTOMER ||--o{ ORDER : places" }`。**Mermaid を AI で解析して取り込む同期処理**（Anthropic APIキーが必要。冪等）
- **同じ取り込みを非同期ジョブで回す**: `ai_job_enqueue { type:"AI_MERMAID_OBJECTMAP", payload:{ mermaid:"..." } }`（`mermaid` の代わりに `description` でもよい）→ `ai_job_get` ポーリング → ジョブ内で取り込み済み（result は `{kind:"OBJECT_GRAPH", graph}`。再 import は不要）
- **領域分け**: `data_object_set_sub_project`、または `data_object_annotation_create { kind:"SCOPE", subProjectId }` → `data_object_apply_scope_links`

### ③ 読み取り俯瞰
`project_get` → `phase_list` → `flow_list` → `gap_list` → `task_list` → `risk_list` → `kpi_list` → `data_object_list`。
変更履歴は `change_log_list { projectId }`（管理者限定）。

---

## 8. AIが自走するための注意

1. **最初に `whoami`（`GET /auth/me`）** で疎通・認証を確認する。失敗したら APIキー/URL を疑う。
2. **`project_my_access` で権限を確認**してから書き込む。閲覧専用（VIEW）は書き込みで 403。ただし my-access 自体も最低 VIEW を要し、アクセス権の無い project では `null` でなく 403 が返る（= my-access が 403 ならその project には触れない）。`members` 系・`change-logs` は管理者限定。
3. **list で全体像を掴む**: `org_list` → `project_list` → `list_capabilities`（タグ別ルート一覧）で地図を持つ。
4. **専用ツールを最優先**。単純な更新・削除は `record_*`。どちらにも無ければ `list_capabilities { domain:"..." }` で正確な method/path を探し、`api_request` で叩く（パスを推測しない）。
5. **ID は必ず実取得値**を使う。一覧→詳細→作成→更新の順で、レスポンスの `id` を次の呼び出しへ。ID をでっち上げない。
6. **MCP の path は `/api` 無し**、**REST 直叩きは `/api` 付き**。ローカルは `:5021`、本番は `brain-pro-api.vercel.app`。
7. **業務フローは `flow_graph_create` で作る**。座標は書かない（ロールと前後関係から自動で決まる）。担当は `roleName` か `roleId` で必ず付ける（無いとレーンに乗らない）。作ったら `flow_check` の指摘を直す。
8. **マスタ依存に注意**: 入出力/DFDは `information_type`、CRUD は `column` と `role`、KPI/リスク/ステークホルダーは `sub_project`（領域）を先に作る。
9. **冪等な初期化を使う**: `phase_initialize` / `*_sync` / `import-from-dfd` は重複作成しないので、迷ったら再実行してよい。`import-mermaid` も冪等（get-or-create）だが、これは **AI 解析を伴い Anthropic APIキーが必要**（鍵未設定だと 400『Anthropic APIキーが未設定です』）なので、鍵なしで叩ける純粋な初期化とは別扱い。
10. **重いAI生成は非同期ジョブ**（`ai_job_enqueue` → `ai_job_get` ポーリング）。payload に秘匿情報を入れない。`AI_MERMAID_OBJECTMAP` / `AI_MERMAID_FLOW` は `payload.mermaid`（Mermaid解析）**または** `payload.description`（自然言語からのAI生成。`AI_MERMAID_FLOW` は `payload.flowKind: 'ASIS'|'TOBE'` 任意）を受け付ける。どちらも無いと FAILED になる。
11. 書き込み後は **対応する `*_list` / `*_get` で確認**し、必要なら `change_log_list` で監査する（管理者のみ）。

---

## 9. ipro-bot AIゲートウェイ連携

組織単位で AI 呼び出しを ipro-bot の `POST /api/ai/run` 経由に切り替えられる。
設計: `docs/superpowers/specs/2026-07-11-ipro-bot-ai-gateway-design.md`

- **設定**: 会社設定ページ（`/dashboard/companies/[orgId]` の AIタブ）の「ipro-bot連携」パネル
  （ゲートウェイURL / `aig_` トークン（伏字運用）/ 有効 / 厳格モード / 接続テスト）。
  DB設定が無い場合は env `IPRO_BOT_URL` + `IPRO_BOT_API_TOKEN` にフォールバック。
- **トークン発行（ipro-bot 側）**: `node --env-file=.env.local scripts/issue-ai-gateway-token.mjs <companyId> [label]`
- **経由時の挙動**: taskType（LlmUsageArea）または明示 `skill` に応じて IPLoT頭脳（method.md、
  ipro-bot のプロンプト管理DBで編集可能）が system 先頭に注入され、ipro-bot 側の会社別AI予算ガード・
  usage記録（purpose=`gateway:<taskType>`）が適用される。usage は従来どおり Brain Pro の LlmUsageLog にも記録される。
- **フォールバック**: ゲートウェイ障害時（5xx/断/429）は直接 Anthropic に自動フォールバック
  （厳格モード時と 401 は即エラー）。env `ANTHROPIC_API_KEY` は引き続き必須。
- **制限（P1）**: マルチモーダル（PDF/画像を含むナレッジ抽出）は常に直接 Anthropic（ボディ上限対策）。
- **自然言語→図生成**: 業務フロー / オブジェクトマップの「AIで生成」ダイアログの自然言語モードは、
  既存ロール・システム・情報種別（オブジェクトマップは既存オブジェクト名）を文脈注入し、
  「背景・目的」ページの記入内容（文章・小項目・人もの金の行。長い文章は先頭だけ）も参考として渡す。
  ゲートウェイ経由時は `asis-flow` / `tobe-flow` / `system-landscape` の頭脳が効く。
- **逆方向の連携（ipro-bot側の機能）**: 定期「外部に保存」（ipro-bot の知識を Brain Pro 等へ構造化保存）と
  `read_workspace`（Brain Pro の構造化データを毎回取得）は ipro-bot リポジトリの
  `docs/external-save.md` / `docs/architecture-ai.md` を参照。

---

## 10. CRM受信箱（CRM → Brain Pro）

会社に1つの受け口（Webhook）で CRM のチャットと議事録を受け取り、会社の管理者が案件ごとにプロジェクトへ振り分ける。
画面は `/dashboard/companies/[orgId]/crm-inbox`。

### 受け取り

`POST /api/webhooks/crm/:token`。URL と署名の鍵は、画面の「URL と鍵を表示」でいつでも見られる。
CRM の「設定・管理」→「外部連携」（`/settings/webhooks`）に貼る。

- ヘッダ: `x-ipro-event-id`・`x-ipro-event-type`・`x-ipro-timestamp`（UNIX 秒。前後5分まで）・
  `x-ipro-signature: v1=<HMAC-SHA256(鍵, "<timestamp>.<本文>") の16進>`
- 本文（1 MB まで）: `{ specVersion:"1.0", eventId, eventType, customer:{id,name}, deals:[{id,name}], occurredAt, data }`
  - `deals` は案件。**`id` で見分ける**（名前は変わることも、重なることもある。届いた新しい名前に直し、割り当ては残す）。
    空の配列は「案件なし」、項目がなければ前の案件のまま。
  - 前の形（`customer` の代わりに `companyId`・`companyName`・`projectIds`、数の `id`）も受け取る。ID は文字にそろえる。
  - 会議の案件が変わったら、CRM は同じ中身を新しい `eventId` で送り直す（議事録は2つにならない）。部屋の案件は、次の発言と一緒に届く。

| eventType | data | 届いたとき |
|---|---|---|
| `ping` | 何でもよい | 最後に届いた時刻だけを残す |
| `chat.message.created` | *platform, *roomId, *messageId, roomName, roomType, userId, userName, text | 同じ部屋の同じ発言は上書き |
| `meeting.minutes.upserted` | *meetingId, title, startedAt, endedAt, attendees[], minutes, decisions, nextActions, url, seriesName | 同じ会議は上書き |

応答: 200 `{ok:true, duplicate}` / 401 URL・鍵・時刻が違うか停止中 / 400 形が違う / 413 大きすぎる / 503 一時的に保存できない（送り直してよい）。

### プロジェクトの側から入れる

プロジェクトの「外部連携」の CRM の欄、または `project_crm*` で、お客様・案件をそのプロジェクトに入れる。

| メソッド | パス | 中身 |
|---|---|---|
| GET | `/api/projects/:projectId/crm` | 入れてあるもの・件数・できない理由（`blocked`） |
| GET | `/api/projects/:projectId/crm/candidates?q=` | 入れられるお客様・案件 |
| POST | `/api/projects/:projectId/crm/links` | `{ kind:"customer"\|"deal", externalId, name }` |
| DELETE | `/api/projects/:projectId/crm/links/:kind/:id` | 外す |
| POST | `/api/projects/:projectId/crm/links/:kind/:id/past` | この1年の分を CRM から取り寄せる |
| POST | `/api/projects/:projectId/crm/resume` | 続きを写す |

できる人は次のとおり。サーバーで毎回確かめる。

- 会社の管理者は、すべて。
- メンバーは、**そのプロジェクトにメンバーとして登録されていて**（編集できる人）、**本人が CRM で見られるお客様・案件**だけ。
  本人かどうかは、Google でログインしているアカウントのメールアドレスで見分ける。CRM にいない人には何も出ない。
- ほかのプロジェクトに入っているものを移せるのは、その元のプロジェクトのメンバーでもある人と、会社の管理者だけ。

候補を CRM から読むには、会社の管理者が「CRM受信箱」で「CRM を読む鍵」を1つ入れておく（CRM の管理者の API キー。暗号で保存し、返さない）。
メンバーごとの鍵は要らない。Brain Pro はログインしている人のメールアドレスを `x-view-as` ヘッダで CRM の `GET /api/data/picker` に渡し、
CRM がその人の範囲だけを `{ rows, as: { email, name, found } }` で返す。`as` が返らないときは、範囲が分からないので何も出さない。

### 割り当ての決まり

- 届け先は「部屋・会議ごとに人が選んだもの → 案件のプロジェクト → お客様の既定 → なし」の順（一覧の `via` が HAND / DEAL / CUSTOMER / null）。
  なしの間は、どのプロジェクトにも現れない。
- 1つの部屋に案件がいくつもあるときは、プロジェクトが決まっている案件がすべて同じプロジェクトなら、そこに入る。
  違うときは、お客様の既定にも入れず、未割り当てのままにする（`attention: "DEALS_DISAGREE"`）。
- 割り当てると、それまでに届いた分も入る。チャットは「チャット履歴」と文書の検索、議事録は「実会議」（`source: "CRM"`）。
- 議事録が送り直されたら、Brain Pro で人が直していない欄だけを新しくする。
- 割り当て先を変えると中身も移る。資料・決定・確認事項・会議体が付いた会議と、人が直した会議は元のプロジェクトにも残り、`kept` で返る。
- CRM で部屋のお客様が付け替えられた・前の案件が外れたら、受信箱でも新しいほうへ移す（`attention: "CUSTOMER_CHANGED"` / `"DEAL_CHANGED"`）。
  前の発言が混ざるので、人が割り当てを選び直すまで、案件やお客様の既定では入らない。人が選んであった割り当て先は変わらない。
  案件が足されただけのとき・案件が替わっても入る先が同じときは、そのまま。
- 会議は丸ごと送り直されて混ざらないので、新しい案件・お客様に従う。ただし、プロジェクトで資料などを付けた会議と人が直した会議は動かさず、`attention` を付ける。
- プロジェクトを消すと、割り当てていたものは未割り当てに戻る。
- 中身が多いと1回では写し終わらない。応答の `unfinished` が 0 になるまで `POST …/crm-inbox/resume` を呼ぶ（MCP のツールは自動で続ける）。

---

## 関連ドキュメント

- `skills/brain-pro/SKILL.md` — Brain Pro 操作スキル（入口・地図・ベストプラクティス）
- `skills/brain-pro/references/recipes.md` — タスク別レシピ（curl / MCP コピペ）
- `skills/brain-pro/references/api-cheatsheet.md` — 全ルートと本文の項目をタグ別にまとめた早見表
- `mcp/README.md` — MCP サーバのセットアップとツール一覧
- `GET /api/docs`（Swagger UI）／ `GET /api/docs-json`（OpenAPI、認証不要）
