---
name: brain-pro
description: 生成AIが Brain Pro（IPLoT方法論パイプラインのプロジェクト管理ツール）を MCP または REST API 経由で操作するときに使う。プロジェクト/業務フロー(ASIS/TOBE)/イシューツリー/GAP/要件/タスク/リスク/ステークホルダー/KPI/DFD/オブジェクト関係性マップ/会議資料・議事録/ナレッジ の読み書きが必要なときに参照する。
---

# Brain Pro 操作スキル

Brain Pro（= brain-pro バックエンド）は **IPLoT 方法論**を一気通貫で回すプロジェクト管理ツール。
生成AIエージェントは **MCP サーバ** または **REST API 直叩き** で操作する。

このファイルは入口・地図・ベストプラクティス。具体的なコピペ例は次を参照:
- `references/recipes.md` — タスク別レシピ（curl と MCP 呼び出し例）
- `references/api-cheatsheet.md` — 全ルートと本文の項目をタグ別にまとめた早見表

---

## 1. 製品概要（IPLoT 方法論）

Brain Pro はコンサルが業務を「見える化 → 課題分析 → あるべき姿 → 実装」へ落とす一連の流れをデータモデル化している。1プロジェクトの中で以下が連鎖する:

1. **現状把握（ASIS）** — 業務フロー（スイムレーン）でいまの仕事の流れ・担当ロール・流れる情報を描く。
2. **課題分析（イシューツリー / GAP）** — 「なぜ型(WHY)」ツリーで原因を掘り、「打ち手型(SOLUTION)」ツリーで対策を出す。ASIS↔TOBE の差分を **GAP** として台帳化＝これが本当の課題。
3. **あるべき姿（TOBE）** — TOBEビジョン・ロードマップ・TOBE業務フローを描く。
4. **GAP → 要件 / CRUD** — GAP を要件（Requirements）に落とし、データカタログ（テーブル・カラム）と CRUD マッピング（誰がどのデータをCRUDするか）に展開。
5. **推進** — タスク（WBS/ガント）、リスク（RBS）、ステークホルダー（RACI）、KPI（業務KPI×AI精度KPI）、導入状況（定着度）。
6. **データの可視化** — **DFD（データフロー図）** Level1/Level2 と **オブジェクト関係性マップ / ER図** を業務フローの入出力から半自動生成。

各プロジェクトは方法論フェーズ **Ph.0〜7**（`phase_initialize` で冪等初期化）で進捗管理する。

---

## 2. 接続方法（2系統）

### (a) MCP サーバ — まずこちらを推奨

リポジトリ同梱の `mcp/index.mjs`（Node, stdio）。専用ツール ＋ 単純な操作をまとめた `record_*` ＋ 任意のルートを叩く `api_request`。

**Claude Code に登録:**

```bash
# 本番（Vercel）に向ける
claude mcp add brain-pro \
  -e AIDATAFLOW_API_KEY=sk_xxxxxxxx... \
  -e AIDATAFLOW_API_URL=https://brain-pro-api.vercel.app \
  -- node /Users/kazuyukijimbo/brain-pro/mcp/index.mjs

# ローカル backend に向ける（AIDATAFLOW_API_URL 省略時の既定が http://localhost:5021）
claude mcp add brain-pro \
  -e AIDATAFLOW_API_KEY=sk_xxxxxxxx... \
  -- node /Users/kazuyukijimbo/brain-pro/mcp/index.mjs
```

**Claude Desktop に登録**（`claude_desktop_config.json`）:

```json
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

環境変数:

| 変数 | 既定 | 説明 |
|---|---|---|
| `AIDATAFLOW_API_URL` | `http://localhost:5021` | バックエンドのベースURL（`/api` は付けない） |
| `AIDATAFLOW_API_KEY` | （必須） | 発行した `sk_...` キー |

> MCP の各ツールが内部で叩くパスは `/api` を**付けない**形式（例 `/projects/xxx`）。クライアントが `${URL}/api` を自動で前置する。

### (b) REST API 直叩き

| 環境 | ベースURL |
|---|---|
| 本番 | `https://brain-pro-api.vercel.app/api` |
| ローカル | `http://localhost:5021/api` |

認証ヘッダ（どちらか）:

```
x-api-key: sk_xxxxxxxx...
# または
Authorization: Bearer sk_xxxxxxxx...
# または（UIログインで得た）JWT
Authorization: Bearer <JWT>
```

機械可読仕様: **`GET /api/docs-json`**（OpenAPI 3。認証不要で取得可）。
人間用 Swagger UI: **`GET /api/docs`**。
認証スキーム名は `api-key`（ヘッダ `x-api-key`）と `bearer`（`Authorization: Bearer ...`）。

---

## 3. APIキー発行手順

平文キー `sk_...` は**作成レスポンスでのみ**返る（以後は `keyPrefix` のみ）。発行できるのは会社の管理者で、画面ログイン（JWT）が必要。

```bash
# 1) ログインして JWT を得る（レスポンスの accessToken）
#    認証情報は環境に依存（下の注記を参照）。
curl -s -X POST https://brain-pro-api.vercel.app/api/auth/login \
  -H "Content-Type: application/json" \
  -d '{"email":"<メールアドレス>","password":"<パスワード>"}'
# → { "accessToken": "<JWT>", "user": {...} }

# 2) 会社IDを調べる
curl -s https://brain-pro-api.vercel.app/api/organizations -H "Authorization: Bearer <JWT>"

# 3) APIキーを発行（name・role・organizationId が必須。返る "key" が平文 sk_...）
curl -s -X POST https://brain-pro-api.vercel.app/api/api-keys \
  -H "Authorization: Bearer <JWT>" \
  -H "Content-Type: application/json" \
  -d '{"name":"ai-agent","role":"COMPANY_ADMIN","organizationId":"<会社ID>"}'
# → { "id": "...", "name": "ai-agent", "keyPrefix": "sk_xxxx", "key": "sk_xxxxxxxx..." }
```

一覧: `GET /api/api-keys` ／ 失効: `DELETE /api/api-keys/:id`。
**キーの権限は `role` で決まる**（JWT はログインしたユーザーの権限で動く）:
- `COMPANY_ADMIN` — 会社の全プロジェクトの読み書きと、メンバー権限の設定。
- `GENERAL_USER` — 発行時に `projectIds`（または `projectId`）で指定したプロジェクトだけの読み書き。指定は必須。

> 認証情報:
> - 本番（https://brain-pro.iplot.jp / API https://brain-pro-api.vercel.app）: 会社の管理者から招待された、ユーザー自身のアカウントを使う。
> - ローカル: `prisma db seed`（`prisma/seed.ts`）が `admin@example.com` と `dev@example.com` を、`npm run seed:demo`（`prisma/seed-demo.ts`）が全機能サンプル「発注業務DX」とデモ用ユーザーを作る。パスワードはシードのファイルを参照。シードは本番に投入しない。
> - API/MCP を機械的に使うときは、上記でログイン → `POST /api/api-keys` で自分用の `sk_` キーを発行して使うのが推奨。

---

## 3.5 権限モデル（RBAC）

権限は **2層**で効く。

1. **会社（組織）ロール** — ユーザーは組織の `OWNER` / `ADMIN` / `MEMBER`。`OWNER`/`ADMIN` は**会社管理者**で、配下プロジェクトに常に EDIT が効き、メンバー権限の設定や操作履歴の閲覧ができる。さらに **全体管理者（super-admin）** は全社・全プロジェクトをまたいで EDIT・管理ができる（`SUPER_ADMIN_EMAILS` で起動時に付与）。
2. **プロジェクト単位のメンバー権限** — 各ユーザーに `VIEW`（閲覧専用）/ `EDIT`（編集可）を明示付与できる。明示が無い場合は会社ロール由来の既定にフォールバックする。

| ツール / REST | 用途 |
|---|---|
| `project_my_access` ／ `GET /projects/:projectId/my-access` | 自分の実効アクセス（`EDIT` / `VIEW`）を確認。書き込み前にこれで EDIT を確かめると安全。ただし**最低 VIEW が要る**（GET なのでアクセスガードが `view` を要求する）。アクセス権の無い project では `null` ではなく **403** が返る |
| `project_member_list` ／ `GET /projects/:projectId/members` | メンバー一覧＋実効権限（`userId` / `email` / `orgRole` / `explicitLevel` / `effectiveLevel`）。**管理者限定** |
| `project_member_set` ／ `PUT /projects/:projectId/members/:userId`（body `{accessLevel: "VIEW"\|"EDIT"}`） | 明示権限を upsert。**管理者限定** |
| `project_member_remove` ／ `DELETE /projects/:projectId/members/:userId` | 明示権限を消して既定に戻す。**管理者限定** |

挙動の要点:
- **閲覧専用（VIEW）で書き込むと `403 Forbidden`**。読み取り（GET 系）は通る。書き込みが 403 になったら、まず `project_my_access` で自分の権限を確認する。
- **`project_my_access` 自体も最低 VIEW を要する**。VIEW も EDIT も無い（実効 `null` 相当の）ユーザーが呼ぶと `{accessLevel:null}` ではなく **403** が返る。よって「触れない project かどうか」の判定は my-access が 403 になること自体で行う。返り値 `null` は VIEW 以上を別経路で持つケースでのみ観測される。
- **メンバー管理 API（members 系）・操作履歴（`change_log_list`）は管理者（会社 OWNER/ADMIN または super-admin）以外は `403`**。members 系は APIキーなら `COMPANY_ADMIN` ロールのキーだけが使える（`GENERAL_USER` のキーは発行者が管理者でも `403`）。
- **キー/トークンの発行・失効、会社メンバー・会社設定、招待リンク、自分のプロフィール・パスワード、プロジェクトの削除は、画面ログイン（ログイン JWT）専用**。`sk_` キーやユーザー追従トークンで呼ぶと `403`。
- `members` の対象 `userId` は必ず `project_member_list` の値を使う（対象は同一組織のメンバーである必要がある）。

---

## 4. 主要ツール / エンドポイントの地図

MCP の専用ツールと対応 REST。MCP path は `/api` 無し、REST は `/api` 付き。

### コア / 脱出ハッチ（generic）
| MCP ツール | REST | 用途 |
|---|---|---|
| `whoami` | `GET /auth/me` | 疎通・認証確認（最初に呼ぶ） |
| `list_capabilities` | `GET /docs-json` を解析 | 全ルートをタグ別に列挙。`domain`（タグ名かパスの一部）で絞り込むと本文の項目も返る |
| `api_request` | 任意 | 専用ツールにも `record_*` にも無い操作を直接実行 |

### レコードの汎用操作（records）
専用ツールの無い、単純な一覧・作成・更新・削除を、種類（`type`）を指定して行う。
項目が分からないときは、`patch`（作成なら `data`）を `{}` にして呼ぶと、送れる項目の一覧が返る（何も変わらない）。
会社・プロジェクト・メンバー・招待・APIキー・トークン・設定・外部との接続は対象外。

| MCP | 用途 |
|---|---|
| `record_list` | 一覧。種類によって `projectId` か `parentId` を渡す |
| `record_get` | 1件取得 |
| `record_create` | 作成。`data` を `{}` にすると、登録できる項目の一覧を返す |
| `record_update` | 部分更新。`patch` を `{}` にすると、変更できる項目の一覧を返す |
| `record_delete` | 削除（取り消せない） |
| `record_links_set` | 関連付けの置き換え（会議の出席者・フローの担当者・KPIの測定対象・矢印のAPI・ロールの並び順） |

`type` の一覧と、それぞれで使える操作は各ツールの説明か `mcp/README.md` にある。主なもの: `asis_memo` `role` `system` `sub_project` `constraint` `meeting` `meeting_occurrence` `tobe_vision` `tobe_roadmap` `roadmap_phase` `report_calendar` `interest_row` `overview_matrix` `image_board` `dfd_node` `dfd_dataflow` `data_object_relation` `diagram_element` `task_comment` `product` `supplier` `demand_data` `table_status` `api_endpoint` `knowledge_folder` `screen`（画面ごとの仕様） `knowledge_document`（`record_get` で全文）。

```jsonc
record_update { "type": "constraint", "id": "<id>", "patch": {} }                       // 変更できる項目を調べる
record_update { "type": "constraint", "id": "<id>", "patch": { "category": "期間" } }
record_list   { "type": "task_comment", "parentId": "<taskId>" }
record_links_set { "type": "meeting_stakeholders", "id": "<meetingId>", "ids": ["<stakeholderId>"] }
```

### 組織・プロジェクト・フェーズ（projects）
| MCP | REST |
|---|---|
| `org_list` | `GET /organizations` |
| `project_list` | `GET /organizations/:organizationId/projects` |
| `project_create` | `POST /organizations/:organizationId/projects`（name, slug 必須） |
| `project_get` | `GET /projects/:id` |
| `project_update` | `PUT /projects/:id`（名前・スラッグ・説明。渡した項目だけ） |
| `phase_list` | `GET /projects/:projectId/phases` |
| `phase_initialize` | `POST /projects/:projectId/phases/initialize`（Ph.0〜7 冪等） |
| `phase_update` | `PUT /phases/:id`（summary/status/order/detail） |
| `project_readiness_get` / `project_readiness_analyze` | `GET /projects/:projectId/readiness` / `POST …/readiness/analyze`（設定の充実度 / AIの講評） |

### 業務フロー / ASIS・TOBE（flows）
| MCP | REST |
|---|---|
| `flow_list` | `GET /business-flows/project/:projectId/all` |
| `flow_get` | `GET /business-flows/:id`（ノード・エッジ同梱） |
| `flow_create` | `POST /business-flows`（kind: ASIS\|TOBE） |
| `flow_update` / `flow_delete` | `PUT` / `DELETE /business-flows/:id` |
| `flow_graph_create` | `POST /business-flows/:flowId/graph`（**フロー作成はこれ**。ロール・ノード・矢印・画面を一括。座標は書かない） |
| `flow_check` | `GET /business-flows/:flowId/check`（作成・変更のあとに呼び、error / warning を直す） |
| `flow_auto_layout` | `POST /business-flows/:flowId/auto-layout`（崩れた配置を自動整列に戻す） |
| `flow_node_create` | `POST /business-flows/:flowId/nodes`（1 つだけ足すとき。座標は省略、roleId でレーン） |
| `flow_node_update` / `flow_node_delete` | `PUT` / `DELETE /business-flows/:flowId/nodes/:nodeId` |
| `flow_edge_create` / `flow_edge_update` / `flow_edge_delete` | `POST` / `PATCH` / `DELETE /business-flows/:flowId/edges[/:edgeId]`（source=先に行う工程 → target=次に行う工程。辺は自動） |
| `flow_node_io_set` | `PUT /business-flows/:flowId/nodes/:nodeId/information-links`（DFDの元データ・全置換） |
| `flow_node_screens_set` | `PUT /business-flows/:flowId/nodes/:nodeId/screens`（工程で使う画面・全置換。画像が未登録の slug も可） |
| `page_screenshot_list` / `page_screenshot_add` | `GET /projects/:projectId/page-screenshots` / `POST …/page-screenshots/link` |
| `flow_mermaid_import` | `POST /business-flows/:id/import-mermaid`（`mermaid` か `description`（業務の説明文。AIを使う）のどちらか。Mermaid の矢印は書いた向きのまま、subgraph がレーン） |
| `flow_definition_upsert` | `PUT /business-flows/:flowId/definition`（業務定義シート③） |
| `flow_info_get` | `GET /business-flows/:flowId/{definition\|cruoa\|io-summary\|crud-mappings\|mermaid\|snapshots}`（`kind` で種類を選ぶ） |
| `flow_cruoa_replace` | `PUT /business-flows/:flowId/cruoa`（CRUOA 情報の地図・全置換） |
| `flow_child_create` | `POST /business-flows/:flowId/nodes/:nodeId/child-flow`（PROCESS / DECISION の工程だけ） |

### イシューツリー・GAP（issues_gaps）
| MCP | REST |
|---|---|
| `issue_tree_list` | `GET /projects/:projectId/issue-trees`（type: WHY\|SOLUTION） |
| `issue_tree_get` | `GET /issue-trees/:id` |
| `issue_tree_create` | `POST /projects/:projectId/issue-trees`（gapItemId で GAP に紐付け可。type と pattern は片方だけでよい） |
| `issue_node_add` | `POST /issue-trees/:treeId/nodes`（kind: ISSUE/CAUSE/COUNTERMEASURE…） |
| `issue_node_update` / `issue_node_delete` | `PUT` / `DELETE /issue-trees/:treeId/nodes/:nodeId` |
| `gap_list` | `GET /projects/:projectId/gap-items`（status/priority/phaseId フィルタ） |
| `gap_create` | `POST /projects/:projectId/gap-items`（businessArea 必須） |
| `gap_update` | `PUT /gap-items/:id`（渡した項目だけ。ノードだけ送ってもフローは残り、フローを変えると前のノードは外れる） |
| `issue_tree_import_nodes` | `POST /issue-trees/:treeId/import`（ノードを 1〜1000 件まとめて追加。親を先に書き `parentIndex` で指す） |
| `gap_status_set` | `POST /gap-items/:id/{resolve\|reopen}`（解決済みにする / 未解決に戻す） |
| `gap_ledger_get` / `gap_ledger_upsert` | `GET / PUT /projects/:projectId/gap-ledgers`（GAP台帳の追記。渡した行・項目だけ変わる） |
| `gap_analysis_get` / `gap_analysis_replace` | `GET / PUT /projects/:projectId/analysis-{pareto\|sensitivity\|gap\|leak}`（PUT は全置換） |
| `overview_matrix_replace` | `PUT /overview-matrices/:id`（俯瞰マトリクスの中身を全置換。一覧・作成・削除は `record_*`） |

### TOBE・要件（tobe_requirements）
| MCP | REST |
|---|---|
| `tobe_vision_list` / `tobe_vision_create` | `GET` / `POST /projects/:projectId/tobe-visions` |
| `tobe_roadmap_list` / `tobe_roadmap_create` | `GET` / `POST /projects/:projectId/tobe-roadmaps` |
| `requirement_list` | `GET /requirements/project/:projectId` |
| `requirement_create` / `requirement_update` | `POST /requirements`（title 必須） / `PUT /requirements/:id` |
| `requirement_link_flow` | `POST /requirements/:id/link-flow` |
| `requirement_get` | `GET /requirements/:id`（紐付いたフローと CRUD を含む） |
| `requirement_parse` / `requirement_refine` | `POST /requirements/parse / POST /requirements/:id/refine`（AIで文章から作る / 詳しく書き直す） |
| `requirement_link_crud` | `POST /requirements/:id/link-crud` |
| `requirement_unlink` | `DELETE /requirements/:id/{link-flow\|link-crud}/:mappingId` |

### タスク（tasks）
| MCP | REST |
|---|---|
| `task_list` | `GET /projects/:projectId/tasks` |
| `task_get` | `GET /tasks/:id` |
| `task_create` | `POST /projects/:projectId/tasks`（title 必須。issueType=EPIC\|STORY\|TASK\|SUBTASK\|BUG\|OTHER、epicId、sprint、storyPoints、issueNodeId/riskId 紐付け可） |
| `task_update` / `task_delete` | `PUT` / `DELETE /tasks/:id` |
| `task_bulk_update` | `PUT /projects/:projectId/tasks/bulk`（スプリント割り当て・日程の一括変更など。1 件でも不正なら全件取り消し） |
| `task_baseline_set` | `POST /projects/:projectId/tasks/baseline`（計画が固まったら記録。以後ガントにずれが出る） |
| `task_dependency_add` / `task_dependency_remove` | `POST /tasks/:id/dependencies`（predecessorId、type=FS\|SS\|FF\|SF、lagDays） / `DELETE /tasks/dependencies/:dependencyId` |
| `task_suggest_from_meeting` / `task_dates_check` | `POST /projects/:projectId/tasks/{suggest-from-meeting\|check-dates}`（議事録から日程つきのタスク案を作る / 日付を全体の日程と見比べる。どちらも登録はしない） |
| `meeting_task_draft_list` / `meeting_task_draft_get` / `meeting_task_draft_finish` | `GET /projects/:projectId/meeting-task-drafts`、`GET / PATCH …/:occurrenceId`（CRM から届いた会議に、自動で作ってあるタスク候補） |
| `task_generate_from_issue_tree` | `POST /projects/:projectId/tasks/generate-from-issue-tree`（打ち手・行動ノードからタスクを作る） |
| `task_import_csv` | `POST /projects/:projectId/tasks/import-{backlog\|jira}`（課題キーで照合。同じCSVを再度取り込んでも重複しない） |

### リスク・ステークホルダー（risks_stakeholders）
| MCP | REST |
|---|---|
| `risk_list` / `risk_create` | `GET` / `POST /projects/:projectId/risks` |
| `risk_update` / `risk_delete` | `PATCH` / `DELETE /risks/:id` |
| `risk_category_list` | `GET /projects/:projectId/risk-categories`（0件で PMBOK RBS をシード） |
| `stakeholder_list` / `stakeholder_create` | `GET` / `POST /projects/:projectId/stakeholders`（name 必須） |
| `stakeholder_update` | `PATCH /stakeholders/:id` |
| `stakeholder_domain_assign` | `PUT /stakeholders/:id/domain-assignments`（領域×RACI 全置換） |

### マスタ（masters）
| MCP | REST |
|---|---|
| `sub_project_list` / `sub_project_create` | `GET` / `POST /projects/:projectId/sub-projects`（領域） |
| `information_type_list` / `information_type_create` | `GET` / `POST /projects/:projectId/information-types` |
| `system_list` / `system_create` | `GET` / `POST /projects/:projectId/systems` |
| `constraint_list` / `constraint_create` | `GET` / `POST /projects/:projectId/constraints`（title 必須） |
| `data_source_location_list` / `data_source_location_create` | `GET` / `POST /projects/:projectId/data-source-locations`（一次データ所在マップ。まだ取り込んでいない生データの置き場登録簿。sourceLinksで複数リンク可） |
| `role_list` | `GET /roles/project/:projectId`（スイムレーンのレーン定義） |
| `role_create` | `POST /roles`（type: HUMAN\|SYSTEM\|OTHER 必須） |
| `glossary_term_list` / `glossary_term_create` | `GET / POST /projects/:projectId/glossary-terms`（用語集。`mappings` で各システムでの呼び名も登録） |
| `glossary_term_update` | `PATCH /glossary-terms/:id` |
| `glossary_mapping_create` | `POST /glossary-terms/:termId/mappings` |

### 会議・議事録・会議資料（meeting_documents）

Google のドキュメント・スプレッドシート・スライドの中身を読むには、次のどちらかが必要:
- `google_share_accounts_get` が返すアカウントのどれか1つを、ファイルの共有設定で**閲覧者**に招待する（SERVICE_ACCOUNT=全プロジェクト共通のシステム用 / CONNECTED_ACCOUNT=プロジェクトに接続した Google アカウント）。
- プロジェクトに接続した Google アカウントが、もともとそのファイルを開ける。

招待したら `meeting_document_fetch` で読み込み、`meeting_document_get` の `fetchedContent` で本文を読む。

| MCP | REST |
|---|---|
| `meeting_list` / `meeting_create` | `GET / POST /projects/:projectId/meetings`（定例などの会議体） |
| `meeting_occurrence_list` / `meeting_occurrence_create` | `GET / POST /projects/:projectId/meeting-occurrences`（開催した会議の議事録。キーワード・開催日で検索） |
| `meeting_document_list` / `meeting_document_create` | `GET / POST /projects/:projectId/meeting-documents`（会議の資料。Google のリンクは `kind=GOOGLE_DOC`） |
| `meeting_document_get` / `meeting_document_update` / `meeting_document_delete` | `GET / PATCH / DELETE /meeting-documents/:id`（本文は `fetchedContent`） |
| `meeting_document_fetch` | `POST /meeting-documents/:id/{fetch\|google-tabs}`（Google から本文 / タブの一覧を読み込む） |
| `google_share_accounts_get` | `GET /projects/:projectId/google-share-accounts`（Google のファイルに閲覧者として招待するアカウント） |

### 確認事項・ご意見と決定の記録（inquiries）
お客様に聞くこと・もらったご意見は `inquiry`、決めたことは `decision`。1件ずつの操作は `record_*`、まとめて入れるときは `feature_import`（元の資料の番号 `ref` が同じものは更新になる）。
| MCP | REST |
|---|---|
| `inquiry_list` | `GET /projects/:projectId/inquiries`（種類・状態・優先度・相手・期限切れ・キーワード） |
| `decision_list` | `GET /projects/:projectId/decisions`（新しい順。前の決定・次の決定つき） |
| `decision_create_from_inquiry` | `POST /projects/:projectId/decisions`（`inquiryId` の回答から作る） |
| `decision_create_bulk` | `POST /projects/:projectId/decisions/bulk`（議事録の決定事項などをまとめて） |

### 日次ダイジェスト（daily_digest）
Chat/メール/Drive更新などの生ログを、その日の要約として1件保存する置き場。要約自体はエージェント側が作る。`projectId`＋`date`で一意（同日2件目は409。更新は `record_update` の `type=daily_digest`）。
| MCP | REST |
|---|---|
| `daily_digest_list` | `GET /projects/:projectId/daily-digests`（日付降順。fromDate/toDateで絞り込み） |
| `daily_digest_create` | `POST /projects/:projectId/daily-digests`（content必須。sourceLinksで複数リンク可） |

### DFD・データオブジェクト（data_objects_dfd）
| MCP | REST |
|---|---|
| `dfd_level1_get` / `dfd_level1_sync` | `GET` / `POST /projects/:projectId/dfd` |
| `dfd_level2_get` / `dfd_level2_sync` | `GET` / `POST /business-flows/:flowId/dfd` |
| `dfd_node_add` | `POST /dfd-diagrams/:diagramId/nodes`（kind: FUNCTION\|EXTERNAL_ENTITY\|DATA_STORE） |
| `dfd_dataflow_add` | `POST /dfd-diagrams/:diagramId/flows`（dataItem = 矢印ラベル） |
| `data_object_list` | `GET /projects/:projectId/data-objects`（objects + relations。`includeTables` で ER 図） |
| `data_object_create` / `data_object_update` | `POST /projects/:projectId/data-objects` / `PATCH /data-objects/:id` |
| `data_object_relation_create` | `POST /projects/:projectId/data-object-relations` |
| `data_object_import_from_dfd` | `POST /projects/:projectId/data-objects/import-from-dfd`（冪等） |
| `data_object_import_mermaid` | `POST /projects/:projectId/data-objects/import-mermaid`（Mermaid 記法をAI解析→マップに取り込み。冪等。**Anthropic APIキー必須**、未設定は 400） |
| `data_object_link_table` | `PUT /tables/:tableId/data-object`（null で解除） |
| `data_object_set_sub_project` | `PUT /data-objects/:id/sub-project`（領域＝サブプロジェクトに紐付け／null で解除） |
| `data_object_annotation_create` | `POST /projects/:projectId/data-object-annotations`（kind: STICKY/COMMENT/SCOPE。SCOPE=領域枠） |
| `data_object_apply_scope_links` | `POST /data-object-annotations/:id/apply-scope-links`（SCOPE 枠内のオブジェクトを一括領域紐付け） |

### データカタログ（catalog）
| MCP | REST |
|---|---|
| `table_list` / `table_get` | `GET /tables/project/:projectId`（`includeColumns` でカラムと CRUD の登録も＝CRUD表） / `GET /tables/:id` |
| `table_create` / `table_update` | `POST /tables`（name 必須） / `PUT /tables/:id` |
| `column_create` / `column_update` | `POST /tables/:tableId/columns`（name 必須） / `PUT /tables/:tableId/columns/:columnId`（部分更新） |
| `crud_mapping_create` | `POST /tables/crud-mappings`（columnId, operation, roleId 必須） |
| `table_import` | `POST /tables/import/csv / POST /projects/:projectId/catalog/analyze-schema`（CSV から / スキーマ定義の文章からAIで） |
| `role_permission_set` | `PUT /api-endpoints/:id/roles/:roleId / PUT /statuses/:id/roles/:roleId`（API・ステータスごとのロール権限） |

### PM（pm）
| MCP | REST |
|---|---|
| `charter_get` / `charter_upsert` | `GET` / `PUT /projects/:projectId/charter`（小項目・表・人もの金の行は `details`。渡した項目だけ変わる） |
| `kpi_list` / `kpi_create` | `GET` / `POST /projects/:projectId/kpis`（category: BUSINESS\|AI_QUALITY） |
| `kpi_update` | `PATCH /kpis/:id` |
| `adoption_status_list` / `adoption_status_upsert` | `GET` / `PUT /projects/:projectId/adoption-statuses[/upsert]` |
| `change_log_list` | `GET /projects/:projectId/change-logs`（**管理者限定**。一般メンバーは 403） |

### RBAC（プロジェクトメンバー権限）（rbac）
| MCP | REST |
|---|---|
| `project_my_access` | `GET /projects/:projectId/my-access`（自分の実効権限。**最低 VIEW が必要**。アクセス権なしは null でなく 403） |
| `project_member_list` | `GET /projects/:projectId/members`（**管理者限定**） |
| `project_member_set` | `PUT /projects/:projectId/members/:userId`（body `{accessLevel:"VIEW"\|"EDIT"}`。**管理者限定**） |
| `project_member_remove` | `DELETE /projects/:projectId/members/:userId`（**管理者限定**） |

### AI設定・AI使用量（ai_settings）
| MCP | REST |
|---|---|
| `ai_prompt_get` | `GET /projects/:projectId/prompts[/:key]`（`key` 省略で一覧） |
| `ai_prompt_update` | `PUT /projects/:projectId/prompts/:key`（モデルだけ・本文だけの変更も可） |
| `ai_prompt_reset` | `POST /projects/:projectId/prompts/:key/reset`（既定値に戻す） |
| `llm_usage_get` | `GET /projects/:projectId/llm-usage`（AI使用量と概算コスト。`period`: month / all） |

### RAG索引（rag）
| MCP | REST |
|---|---|
| `rag_search` | `GET /projects/:projectId/rag/search`（自然文で全機能を検索し、元ページのURLを返す） |
| `rag_generate` | `POST /projects/:projectId/rag/generate`（索引を作るジョブを起票） |
| `rag_status` | `GET /projects/:projectId/rag/status`（未生成・最新・要更新） |

### ナレッジ（knowledge）
| MCP | REST |
|---|---|
| `knowledge_ingest_start` | `POST /projects/:projectId/ingestion-batches`（文書の取り込みを開始） |
| `knowledge_batch_status` | `GET /ingestion-batches/:id`（ファイルごとの進み具合） |
| `knowledge_batch_control` | `POST /ingestion-batches/:id/{resume\|cancel}`（再開 / 中止） |
| `knowledge_file_retry` | `POST /ingestion-files/:id/retry`（失敗したファイルだけやり直す） |
| `knowledge_graph_query` | `GET /projects/:projectId/knowledge/{graph\|search}`（`q` 省略でグラフ全体） |
| `knowledge_node_merge` | `POST /knowledge-nodes/:id/merge`（重複したノードを1つにまとめる） |
| `knowledge_library_search` | `GET /projects/:projectId/knowledge-library/search`（RAG・文書・ノード・チャット・外部資料を横断検索） |
| `knowledge_item_folders_set` | `PUT /projects/:projectId/knowledge-library/items/:itemType/:itemId/folders`（項目を入れるフォルダ） |

### まるごと入出力（entity_json / project_bundle / feature_io）
| MCP | REST |
|---|---|
| `entity_json_schema` | `GET /entity-json/schema`（形式の確認。最初に呼ぶ） |
| `flow_get_json` / `flow_replace_json` | `GET / PUT /business-flows/:id/json`（フローをまるごと取得・置換） |
| `flow_create_json` | `POST /projects/:projectId/flows/json` |
| `dfd_get_json` / `dfd_replace_json` | `GET / PUT /business-flows/:flowId/dfd/json, /projects/:projectId/dfd/json`（level 2 / level 1） |
| `issue_tree_get_json` / `issue_tree_replace_json` | `GET / PUT /issue-trees/:id/json` |
| `issue_tree_create_json` | `POST /projects/:projectId/issue-trees/json` |
| `project_bundle_schema` | `GET /export-schema`（形式の確認） |
| `project_export` / `project_import` | `GET /projects/:projectId/export / POST /projects/:projectId/import`（プロジェクト全体） |
| `project_import_as_new` | `POST /organizations/:organizationId/projects/import`（複製・ひな形からの作成） |
| `feature_sections_list` / `feature_sections_schema` | `GET /projects/:projectId/feature-sections / GET /feature-sections/schema`（機能の一覧と形式） |
| `feature_export` / `feature_import` | `GET / POST /projects/:projectId/feature-sections/:key/{export\|import}`（機能1つだけ） |

### 共有リンク（share_links）
| MCP | REST |
|---|---|
| `share_link_get` / `share_link_issue` / `share_link_revoke` | `GET / POST / DELETE /projects/:projectId/share-links`（図の閲覧URL。scope: PUBLIC / ORG） |

### 非同期ジョブ（AI生成）（jobs）
| MCP | REST |
|---|---|
| `ai_job_enqueue` | `POST /projects/:projectId/ai-jobs`（body `{type, payload?}`。戻り `{jobId, status}`） |
| `ai_job_get` | `GET /jobs/:id`（ポーリング用。`status` が SUCCEEDED になったら `result` を読む） |
| `ai_jobs_list` | `GET /projects/:projectId/jobs`（直近一覧） |

`type` 一覧:
- `AI_MERMAID_OBJECTMAP` — `payload.mermaid`（既存の Mermaid）か `payload.description`（説明文）からオブジェクト関係性マップに取り込む（保存される。result `{kind:"OBJECT_GRAPH", graph}`）。
- `AI_MERMAID_FLOW` — `payload.mermaid` か `payload.description` から業務フロー構造を作る（保存せず result `{kind:"MERMAID_FLOW", flow}` で返す。`payload.flowKind` で ASIS / TOBE）。フローに直接保存するなら `flow_mermaid_import`。
- `AI_KPI` — KPI 生成（`payload.category` = `BUSINESS`｜`AI_QUALITY` 等）。
- `AI_ISSUE_SUGGEST` — イシュー候補生成（`payload.context`）。

> **注意**: MERMAID 系は `mermaid` と `description` の両方が無いと FAILED。`AI_MERMAID_OBJECTMAP` はジョブ内で取り込みまで完了するので、result を import-mermaid に渡し直さない（二重取り込みになる）。RAG の索引作成は `rag_generate` を使う。

本番は Upstash QStash 経由で非同期実行、ローカルは enqueue 内で inline 実行。

---

## 5. 専用ツールに無い操作

まず §4 の専用ツール、次に `record_*`（単純な一覧・作成・更新・削除）を使う。どちらにも無いのは、**GitHub・DB・外部トラッカー・Webhook の接続、ナレッジの設定、図のノードの一括配置**など。

1. `whoami` で疎通確認 →
2. `list_capabilities { "domain": "GitHub" }`（タグ名かパスの一部）で、正確な method/path と本文の項目を得る →
3. `api_request { "method": "...", "path": "...", "query": {...}, "body": {...} }` で実行。

```jsonc
// 例: GitHub リポジトリを同期する
api_request { "method": "POST", "path": "/github-connections/<id>/sync" }

// 例: 文書の取り込みで AI を使わないようにする
api_request { "method": "PUT", "path": "/projects/<projectId>/knowledge/settings", "body": { "aiExtractionEnabled": false } }
```

ファイル本体のアップロード（multipart）は MCP からは行えない。画面から行うか、REST を直接叩く。

主なタグ（`list_capabilities` の domain 値）: `Business Flows` / `データオブジェクト（オブジェクト関係性マップ・ER図）` / `DFD（データフロー図）` / `Tables` / `添付` / `イシューツリー` / `Requirements` / `コード抽出` / `組織` / `プロジェクトメンバー` / `ジョブ` / `GAP分析` / `プロジェクトフェーズ` / `GAP` / `タスク` / `KPI（業務KPI・AI精度KPI）` / `ロール` / `GitHub連携` / `ステークホルダー` / `会議体` / `DB接続` / `変更履歴` ほか。

---

## 6. 代表レシピ（要点。詳細・コピペは references/recipes.md）

### ① 新規プロジェクト → 領域 → ASIS業務フロー → ノード/エッジ
1. `org_list` → organizationId
2. `project_create { organizationId, name, slug }` → projectId
3. `phase_initialize { projectId }`（Ph.0〜7）
4. `sub_project_create { projectId, name }`（領域）
5. `role_create { projectId, name, type:"HUMAN" }` をレーン分（営業/経理…）
6. `flow_create { projectId, name, kind:"ASIS" }` → flowId
7. `flow_graph_create { flowId, nodes:[{ key, label, type, roleName, screens? }], edges:[{ from, to, label? }] }` で工程と矢印を一括作成
   - `from`=先に行う工程、`to`=次に行う工程。START で始まり END で終える。DECISION から出る矢印には条件（label）を書く
   - 座標と矢印の辺は指定しない（ロールと前後関係から自動で決まる）。5 のロール作成も、`roleName` を書けば省ける
8. 戻り値の `check`（または `flow_check`）に error / warning があれば直す。向きの誤りは `flow_edge_update` で source と target を入れ替える
   - Mermaid があるなら `flow_mermaid_import { id: flowId, mermaid }` でもよい（subgraph がレーンになる）。業務の説明文しか無いなら `description` を渡すと AI が組み立てる

### ② 課題ツリー（なぜ掘り）→ 打ち手 → GAP化 → タスク化
1. `issue_tree_create { projectId, name, type:"WHY", rootQuestion }` → treeId
2. `issue_node_add { treeId, label, kind:"ISSUE" }` → 課題ノード、その下に `kind:"CAUSE"` で原因（なぜ掘り、parentId で連鎖）
   - まとめて作るなら `issue_tree_import_nodes { treeId, nodes:[{ label, kind }, { parentIndex:0, label, kind }] }`
3. `issue_tree_create { projectId, name, type:"SOLUTION" }` で打ち手ツリー、`issue_node_add { kind:"COUNTERMEASURE" }`
4. `gap_create { projectId, businessArea, asisDescription, tobeDescription, gapDescription, priority, issueTreeId }`
5. `task_create { projectId, title, issueNodeId }`（打ち手ノードからタスク化。ツリー全体なら `task_generate_from_issue_tree`）／ `task_dependency_add` で順序付け
   - アジャイルで進めるなら、先に `issueType:"EPIC"` のタスクを作り、配下のストーリーに `epicId`・`sprint`・`storyPoints` を付ける
   - 日程が固まったら `task_baseline_set` で計画として記録する

### ③ オブジェクト関係性マップ生成（3通り）
- **フローから半自動**: ①ASISフローのノードに `flow_node_io_set { flowId, nodeId, links:[{informationTypeId, direction:"INPUT|OUTPUT"}] }`（information_type を先に作る）→ ②`dfd_level1_sync { projectId }`（第1レベルDFD生成）→ ③`data_object_import_from_dfd { projectId }`（データストア→オブジェクト冪等取り込み）→ ④`data_object_relation_create { projectId, sourceObjectId, targetObjectId, cardinality:"ONE_TO_MANY" }` で関係線。
- **Mermaid を渡して取り込む**: `data_object_import_mermaid { projectId, mermaid:"erDiagram\n  CUSTOMER ||--o{ ORDER : places" }`。mermaid は自分で用意する。**AI 解析を伴うため Anthropic APIキーが必要**（未設定は 400）。冪等。
- **同じ取り込みを非同期ジョブで回す**: `ai_job_enqueue { projectId, type:"AI_MERMAID_OBJECTMAP", payload:{ mermaid:"erDiagram\n ..." } }`（`mermaid` の代わりに `description`（説明文）でもよい）→ `ai_job_get { id:jobId }` を SUCCEEDED までポーリング → **ジョブ内で取り込み済み**（result `{kind:"OBJECT_GRAPH", graph}`。再 import 不要）。
- **領域分け**: `data_object_set_sub_project { id, subProjectId }` で個別に紐付け。または `data_object_annotation_create { projectId, kind:"SCOPE", subProjectId, positionX, positionY, width, height }` で領域枠を描き `data_object_apply_scope_links { id }` で枠内を一括紐付け。
- 確認: `data_object_list { projectId }`（ER図は `includeTables:true`）

### ④ リスク / ステークホルダー / KPI
- `risk_category_list { projectId }`（0件なら PMBOK RBS 自動シード）→ `risk_create { projectId, event, probabilityScore, impactScore, strategy, categoryId }`
- `stakeholder_create { projectId, name, influence, support, engagement }` → `stakeholder_domain_assign { id, items:[{subProjectId, raci:"A"}] }`
- `kpi_create { projectId, name, category:"BUSINESS", baselineValue, targetValue, direction:"DECREASE", unit }`（AI精度KPIは `category:"AI_QUALITY"` ＋ `systemId`）

### ⑤ プロジェクト俯瞰（読み取り）
`project_get` → `phase_list` → `flow_list` → `gap_list` → `task_list` → `risk_list` → `kpi_list` → `data_object_list`。
変更履歴は `change_log_list { projectId }`（管理者限定）。

### ⑥ 非同期AIジョブ（enqueue → poll）
1. `ai_job_enqueue { projectId, type:"AI_MERMAID_OBJECTMAP", payload:{ mermaid:"erDiagram\n ..." } }` → `{ jobId, status }`
   - MERMAID 系は `payload.mermaid`（用意した Mermaid）か `payload.description`（説明文）のどちらかを渡す。
2. `ai_job_get { id: jobId }` を `status` が `SUCCEEDED`（または `FAILED`）になるまで数秒間隔でポーリング
3. `SUCCEEDED` なら `result` を読む。
   - `AI_MERMAID_OBJECTMAP`: `result` は `{kind:"OBJECT_GRAPH", graph}`。**ジョブ内で取り込み済みなので import-mermaid に渡し直さない**。
   - `AI_MERMAID_FLOW`: `result` は `{kind:"MERMAID_FLOW", flow}`（クライアント側で適用）。
4. 履歴確認: `ai_jobs_list { projectId }`

### ⑦ 会議の資料（Google）を読む
1. `google_share_accounts_get { projectId }` → 返ったアカウントのどれか1つを、ファイルの共有設定で閲覧者に招待してもらう
2. `meeting_list` → `meeting_document_create { projectId, meetingId, kind:"GOOGLE_DOC", title, googleDocUrl }`
3. `meeting_document_fetch { id }` → `meeting_document_get { id }` の `fetchedContent` を読む
4. 会議の記録は `meeting_occurrence_create { projectId, meetingId, title, heldAt, minutes, decisions, nextActions }`

### ⑦-2 会議からタスクを登録する（日程つき）
- **CRM から届いた会議**: AI が候補を自動で作ってある。`meeting_task_draft_list { projectId }` で `status: READY` の会議を探す → `meeting_task_draft_get { projectId, meetingOccurrenceId }` で中身を読む（AI は使わない）
- **それ以外の会議・貼り付けた議事録**: `task_suggest_from_meeting { projectId, meetingOccurrenceId }` または `{ projectId, meetingText }`（AI を使う）
- どちらも登録はしない。**人に確認してもらってから**、新しいタスクは `task_create`、`taskId` つきの候補は `task_update` で登録する
- 自動の候補は、登録・見送りが済んだら `meeting_task_draft_finish { projectId, meetingOccurrenceId }` で確認済みにする

### ⑧ プロジェクト権限（RBAC）
1. `project_my_access { projectId }` で自分が EDIT か確認（VIEW なら書き込みは 403）。**my-access 自体も最低 VIEW を要する**ので、アクセス権の無い project では `null` でなく 403 が返る（= 403 ならその project には触れない）。
2. 管理者なら `project_member_list { projectId }` で userId を取得 → `project_member_set { projectId, userId, accessLevel:"VIEW" }` で閲覧専用に → `project_member_remove` で既定に戻す

---

## 7. ベストプラクティス

- **最初に `whoami`** を呼んで疎通・認証を確認する（失敗したら APIキー/URL を疑う）。
- **ID は必ず実取得値を使う**。`org_list` → `project_*` → 各 `*_list` の順に降りて、レスポンスの `id` を次の呼び出しに渡す。ID をでっち上げない。
- **専用ツールを最優先**。単純な更新・削除は `record_*`。どちらにも無ければ `list_capabilities` で探し、`api_request` で叩く（推測のパスを書かない）。
- **MCP の path は `/api` 無し**、**REST 直叩きは `/api` 付き**。ローカルは `:5021`、本番は `brain-pro-api.vercel.app`。
- **業務フローは `flow_graph_create` で作る**。座標は書かない（ロールと前後関係から自動で決まる）。担当は `roleName` か `roleId` で必ず付ける（無いとレーンに乗らない）。作ったら `flow_check` の指摘を直す。
- **マスタ依存に注意**: フローの入出力やDFDは `information_type`、CRUD は `column` と `role`、KPI/リスク/ステークホルダーは `sub_project`（領域）を先に作る。
- **DFD/オブジェクトマップは生成系**。手でノードを置くより、フローの入出力を整えてから `dfd_level1_sync` → `data_object_import_from_dfd` を冪等に回すのが正攻法。
- **冪等な初期化**を使う: `phase_initialize` / `*_sync` / `import-from-dfd` は重複作成しないので、迷ったら再実行してよい。
- **破壊的操作（delete系）は慎重に**。タスク削除は子・依存をカスケードする。
- **書き込み前に権限を意識する**: 403 が返ったら `project_my_access` を確認（VIEW=閲覧専用は書き込めない）。`members` 系・`change_log_list` は管理者限定。
- **重いAI生成は同期で待たず非同期ジョブにする**: `ai_job_enqueue` → `ai_job_get` でポーリング。payload に APIキー等の秘匿情報を入れない。
- **エラーの読み方**: 400=項目名や値の誤り（理由は日本語で返る）/ 403=権限不足 / 404=無い、または別プロジェクトの ID / 409=同じものがすでにある / 422・503=AI の失敗（422 は設定や入力を直す、503 は時間をおく）。
- 書き込み後は **対応する `*_list` / `*_get` で確認**し、必要なら `change_log_list` で監査する（管理者のみ）。
