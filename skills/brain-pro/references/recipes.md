# Brain Pro レシピ集（curl ＆ MCP コピペ）

実在するツール名/パスのみ。**MCP の `path` は `/api` 無し**、**curl は `/api` 付き**。
変数の前提:

```bash
BASE=https://brain-pro-api.vercel.app/api      # ローカルは http://localhost:5021/api
KEY=sk_xxxxxxxx...                             # APIキー
H=(-H "x-api-key: $KEY" -H "Content-Type: application/json")
```

---

## 0. 疎通・キー発行

```bash
# 疎通確認
curl -s "${H[@]}" $BASE/auth/me        # MCP: whoami

# ログイン → JWT（accessToken）。認証情報は環境依存（既定シードは dev@example.com /
# admin@example.com、demo@iplot.local は npm run seed:demo を実行した場合のみ。本番はシード無し）
curl -s -X POST $BASE/auth/login -H "Content-Type: application/json" \
  -d '{"email":"dev@example.com","password":"password123"}'

# APIキー発行（会社の管理者の JWT が必要。返る "key" が平文 sk_...）
# organizationId は GET $BASE/organizations（同じ JWT）で調べる
curl -s -X POST $BASE/api-keys \
  -H "Authorization: Bearer <JWT>" -H "Content-Type: application/json" \
  -d '{"name":"ai-agent","role":"COMPANY_ADMIN","organizationId":"<orgId>"}'
# 特定のプロジェクトだけ触れるキーにするとき
#   -d '{"name":"ai-agent","role":"GENERAL_USER","organizationId":"<orgId>","projectIds":["<projectId>"]}'

# 自分のプロジェクト権限を確認（書き込み前にこれで EDIT を確かめる）。
# 最低 VIEW が要る: アクセス権の無い project では accessLevel:null ではなく 403 が返る。
curl -s "${H[@]}" $BASE/projects/<projectId>/my-access     # MCP: project_my_access
# → { "accessLevel": "EDIT" | "VIEW" }  （VIEW なら書き込みは 403。アクセス権なしは 403）
```

---

## 1. 新規プロジェクト → 領域 → ASIS業務フロー → ノード/エッジ

```bash
# 1) 組織IDを得る
curl -s "${H[@]}" $BASE/organizations
# MCP: org_list

# 2) プロジェクト作成（name, slug 必須）
curl -s -X POST "${H[@]}" $BASE/organizations/<orgId>/projects \
  -d '{"name":"受注業務改革","slug":"juchu-kaikaku","description":"受注プロセスのAI化"}'
# MCP: project_create { "organizationId":"<orgId>", "name":"受注業務改革", "slug":"juchu-kaikaku" }

# 3) フェーズ Ph.0〜7 を冪等初期化
curl -s -X POST "${H[@]}" $BASE/projects/<projectId>/phases/initialize -d '{}'
# MCP: phase_initialize { "projectId":"<projectId>" }

# 4) 領域（サブプロジェクト）
curl -s -X POST "${H[@]}" $BASE/projects/<projectId>/sub-projects \
  -d '{"name":"受注管理"}'
# MCP: sub_project_create { "projectId":"<projectId>", "name":"受注管理" }

# 5) ロール（スイムレーンのレーン。type 必須: HUMAN|SYSTEM|OTHER）
curl -s -X POST "${H[@]}" $BASE/roles \
  -d '{"projectId":"<projectId>","name":"営業","type":"HUMAN","color":"#4F46E5"}'
curl -s -X POST "${H[@]}" $BASE/roles \
  -d '{"projectId":"<projectId>","name":"基幹システム","type":"SYSTEM"}'
# MCP: role_create { "projectId":"<projectId>", "name":"営業", "type":"HUMAN" }

# 6) ASIS業務フロー作成
curl -s -X POST "${H[@]}" $BASE/business-flows \
  -d '{"projectId":"<projectId>","name":"受注処理フロー(現状)","kind":"ASIS","subProjectId":"<subProjectId>"}'
# MCP: flow_create { "projectId":"<projectId>", "name":"受注処理フロー(現状)", "kind":"ASIS" }

# 7) 工程と矢印を一括作成（座標・矢印の辺は書かない。ロールと前後関係から自動で決まる）
#    from=先に行う工程 / to=次に行う工程。DECISION から出る矢印には条件(label)を書く。roleName が無ければ作られる
curl -s -X POST "${H[@]}" $BASE/business-flows/<flowId>/graph \
  -d '{"nodes":[
        {"key":"start","label":"開始","type":"START","roleName":"営業"},
        {"key":"input","label":"受注を入力","type":"PROCESS","roleName":"営業","processingTime":"10分","screens":[{"slug":"/orders/new","label":"受注登録"}]},
        {"key":"stock","label":"在庫はある？","type":"DECISION","roleName":"基幹システム"},
        {"key":"ship","label":"出荷を指示","type":"PROCESS","roleName":"営業"},
        {"key":"end","label":"終了","type":"END","roleName":"営業"}],
       "edges":[
        {"from":"start","to":"input"},
        {"from":"input","to":"stock"},
        {"from":"stock","to":"ship","label":"ある"},
        {"from":"stock","to":"input","label":"ない"},
        {"from":"ship","to":"end"}]}'
# MCP: flow_graph_create { "flowId":"<flowId>", "nodes":[...], "edges":[...] }
# → 戻り値の check に error / warning があれば直す

# 8) 検査と手直し
curl -s "${H[@]}" $BASE/business-flows/<flowId>/check                       # MCP: flow_check { "flowId":"<flowId>" }
curl -s -X PATCH "${H[@]}" $BASE/business-flows/<flowId>/edges/<edgeId> \
  -d '{"sourceNodeId":"<nodeB>","targetNodeId":"<nodeA>"}'                   # 向きの反転。MCP: flow_edge_update

# 工程で使う画面の紐づけ（全置換。slug は page_screenshot_list で取得。画像が未登録でも可）
curl -s -X PUT "${H[@]}" $BASE/business-flows/<flowId>/nodes/<nodeId>/screens \
  -d '{"screens":[{"slug":"/orders/new","label":"受注登録"}]}'
# MCP: flow_node_screens_set { "flowId":"<flowId>", "nodeId":"<nodeId>", "screens":[{"slug":"/orders/new"}] }

# --- Mermaid があるなら一括取り込み（矢印は書いた向きのまま。subgraph がレーンになる） ---
curl -s -X POST "${H[@]}" $BASE/business-flows/<flowId>/import-mermaid \
  -d '{"mermaid":"flowchart LR\n subgraph 営業\n A[受注受付]\n end\n subgraph 倉庫\n B[在庫引当] --> C[出荷指示]\n end\n A --> B"}'
# MCP: flow_mermaid_import { "id":"<flowId>", "mermaid":"flowchart LR\n A-->B-->C" }

# --- 業務の説明文しか無いときは AI に組み立てさせる（Anthropic APIキーの設定が必要） ---
curl -s -X POST "${H[@]}" $BASE/business-flows/<flowId>/import-mermaid \
  -d '{"description":"営業が注文を受け、倉庫が在庫を確認して出荷する。在庫が無ければ仕入先に発注する。"}'
# MCP: flow_mermaid_import { "id":"<flowId>", "description":"..." }

# 工程の中身を別のフローで描く（PROCESS / DECISION の工程だけ）
curl -s -X POST "${H[@]}" $BASE/business-flows/<flowId>/nodes/<nodeId>/child-flow -d '{}'
# MCP: flow_child_create { "flowId":"<flowId>", "nodeId":"<nodeId>" }

# フロー確認（ノード・エッジ同梱）
curl -s "${H[@]}" $BASE/business-flows/<flowId>      # MCP: flow_get { "id":"<flowId>" }
```

業務定義シート③（フロー単位の目的・入出力など）:

```bash
curl -s -X PUT "${H[@]}" $BASE/business-flows/<flowId>/definition \
  -d '{"purpose":"受注を正確・迅速に処理する","input":"顧客からの注文","output":"出荷指示","trigger":"注文受信","doSteps":["受付","与信確認","在庫引当"]}'
# MCP: flow_definition_upsert { "flowId":"<flowId>", "purpose":"...", "doSteps":["..."] }
```

---

## 2. 課題ツリー（なぜ掘り）→ 打ち手 → GAP化 → タスク化

```bash
# 1) なぜ型(WHY)ツリー
curl -s -X POST "${H[@]}" $BASE/projects/<projectId>/issue-trees \
  -d '{"name":"受注遅延の原因","type":"WHY","rootQuestion":"なぜ受注処理が遅いのか"}'
# MCP: issue_tree_create { "projectId":"<projectId>", "name":"受注遅延の原因", "type":"WHY", "rootQuestion":"..." }

# 2) 課題ノード → 原因ノード（parentId で なぜ掘り）
curl -s -X POST "${H[@]}" $BASE/issue-trees/<treeId>/nodes \
  -d '{"label":"受注処理に時間がかかる","kind":"ISSUE"}'
curl -s -X POST "${H[@]}" $BASE/issue-trees/<treeId>/nodes \
  -d '{"label":"手入力が多い","kind":"CAUSE","parentId":"<issueNodeId>","verification":"CONFIRMED"}'
# MCP: issue_node_add { "treeId":"<treeId>", "label":"手入力が多い", "kind":"CAUSE", "parentId":"<issueNodeId>" }

# まとめて追加（親を先に書き、parentIndex で nodes の位置を指す。1〜1000 件。全件成功か全件取り消し）
curl -s -X POST "${H[@]}" $BASE/issue-trees/<treeId>/import \
  -d '{"nodes":[
        {"label":"受注処理に時間がかかる","kind":"ISSUE"},
        {"parentIndex":0,"label":"手入力が多い","kind":"CAUSE"},
        {"parentIndex":1,"label":"注文がFAXで届く","kind":"CAUSE"}]}'
# MCP: issue_tree_import_nodes { "treeId":"<treeId>", "nodes":[...] }   → { "count": 3 }

# 3) 打ち手型(SOLUTION)ツリー
curl -s -X POST "${H[@]}" $BASE/projects/<projectId>/issue-trees \
  -d '{"name":"受注AI化の打ち手","type":"SOLUTION"}'
curl -s -X POST "${H[@]}" $BASE/issue-trees/<solTreeId>/nodes \
  -d '{"label":"OCRで受注票を自動取り込み","kind":"COUNTERMEASURE","recommendation":"ADOPT"}'

# 4) GAP化（ASIS↔TOBE 差分 = 本当の課題。businessArea 必須。issueTreeId で打ち手ツリーに紐付け）
curl -s -X POST "${H[@]}" $BASE/projects/<projectId>/gap-items \
  -d '{"businessArea":"受注管理","asisDescription":"手入力で30分","tobeDescription":"OCRで自動化、3分","gapDescription":"入力工数27分/件","priority":"HIGH","issueTreeId":"<solTreeId>"}'
# MCP: gap_create { "projectId":"<projectId>", "businessArea":"受注管理", "priority":"HIGH", ... }

# 5) 打ち手ノードからタスク化（issueNodeId で紐付け）
curl -s -X POST "${H[@]}" $BASE/projects/<projectId>/tasks \
  -d '{"title":"OCRエンジン選定","issueNodeId":"<counterNodeId>","priority":"HIGH","status":"OPEN","dueDate":"2026-07-31"}'
# MCP: task_create { "projectId":"<projectId>", "title":"OCRエンジン選定", "issueNodeId":"<counterNodeId>" }

# 打ち手ツリー全体からまとめてタスク化
curl -s -X POST "${H[@]}" $BASE/projects/<projectId>/tasks/generate-from-issue-tree \
  -d '{"issueTreeId":"<solTreeId>"}'
# MCP: task_generate_from_issue_tree { "projectId":"<projectId>", "issueTreeId":"<solTreeId>" }

# Backlog / Jira の課題CSVを取り込む（課題キーで照合し、あれば更新・無ければ作成）
# MCP: task_import_csv { "projectId":"<projectId>", "source":"BACKLOG", "csv":"<CSVの中身>" }
# → { "created", "updated", "skipped", "errors" }

# タスク依存（後続 <taskB> を 先行 <taskA> に依存させる）
curl -s -X POST "${H[@]}" $BASE/tasks/<taskB>/dependencies \
  -d '{"predecessorId":"<taskA>","type":"FS","lagDays":0}'
# MCP: task_dependency_add { "id":"<taskB>", "predecessorId":"<taskA>" }   # type: FS|SS|FF|SF（既定 FS）

# エピック → ストーリー（スプリント・ストーリーポイント付き）
curl -s -X POST "${H[@]}" $BASE/projects/<projectId>/tasks \
  -d '{"title":"受注のAI化","issueType":"EPIC"}'
curl -s -X POST "${H[@]}" $BASE/projects/<projectId>/tasks \
  -d '{"title":"受注票を取り込める","issueType":"STORY","epicId":"<epicId>","sprint":"Sprint 1","storyPoints":5,"acceptanceCriteria":"PDFから明細まで入る"}'
# MCP: task_create { "projectId":"<projectId>", "title":"...", "issueType":"STORY", "epicId":"<epicId>", "sprint":"Sprint 1", "storyPoints":5 }

# まとめて次のスプリントへ（1 件でも不正なら何も変わらない）
curl -s -X PUT "${H[@]}" $BASE/projects/<projectId>/tasks/bulk \
  -d '{"updates":[{"id":"<taskA>","sprint":"Sprint 2"},{"id":"<taskB>","sprint":"Sprint 2"}]}'
# MCP: task_bulk_update

# 計画が固まったら、今の日程をベースラインとして記録（以後ガントに計画とのずれが出る）
curl -s -X POST "${H[@]}" $BASE/projects/<projectId>/tasks/baseline -d '{}'
# MCP: task_baseline_set { "projectId":"<projectId>" }

# GAP を解決済みにする（未解決に戻すのは /reopen）
curl -s -X POST "${H[@]}" $BASE/gap-items/<gapId>/resolve
# MCP: gap_status_set { "id":"<gapId>", "status":"RESOLVED" }
```

---

## 3. オブジェクト関係性マップ / DFD 生成

```bash
# 1) 情報種別マスタ（フロー入出力・DFDの素）
curl -s -X POST "${H[@]}" $BASE/projects/<projectId>/information-types \
  -d '{"name":"受注票","category":"DOCUMENT"}'
# MCP: information_type_create { "projectId":"<projectId>", "name":"受注票", "category":"DOCUMENT" }

# 2) フローノードの入出力を一括セット（全置換。DFDの元データ）
curl -s -X PUT "${H[@]}" $BASE/business-flows/<flowId>/nodes/<nodeId>/information-links \
  -d '{"links":[{"informationTypeId":"<infoTypeId>","direction":"INPUT","order":0},{"informationTypeId":"<infoTypeId2>","direction":"OUTPUT","order":1}]}'
# MCP: flow_node_io_set { "flowId":"<flowId>", "nodeId":"<nodeId>", "links":[{"informationTypeId":"<id>","direction":"INPUT"}] }

# 3) 第1レベルDFDを業務フロー＋入出力から冪等生成
curl -s -X POST "${H[@]}" $BASE/projects/<projectId>/dfd -d '{}'
# MCP: dfd_level1_sync { "projectId":"<projectId>" }
# 取得（get-or-create）: GET $BASE/projects/<projectId>/dfd  /  MCP: dfd_level1_get

# 4) DFDのデータストア → データオブジェクトへ冪等取り込み
curl -s -X POST "${H[@]}" $BASE/projects/<projectId>/data-objects/import-from-dfd -d '{}'
# MCP: data_object_import_from_dfd { "projectId":"<projectId>" }

# 5) オブジェクトを手で足す / 関係線を引く（source=target は拒否）
curl -s -X POST "${H[@]}" $BASE/projects/<projectId>/data-objects \
  -d '{"name":"顧客","color":"#10B981"}'
curl -s -X POST "${H[@]}" $BASE/projects/<projectId>/data-object-relations \
  -d '{"sourceObjectId":"<顧客Id>","targetObjectId":"<受注Id>","cardinality":"ONE_TO_MANY","label":"発注する"}'
# MCP: data_object_relation_create { "projectId":"<projectId>", "sourceObjectId":"...", "targetObjectId":"...", "cardinality":"ONE_TO_MANY" }

# 6) 確認（objects + relations）
curl -s "${H[@]}" $BASE/projects/<projectId>/data-objects     # MCP: data_object_list
# ER図（紐付いたテーブルとカラムも含む）
curl -s "${H[@]}" $BASE/projects/<projectId>/er-graph         # MCP: data_object_list { "projectId":"<projectId>", "includeTables":true }

# 7) データカタログのテーブルをオブジェクトに紐付け（ER統合）
curl -s -X PUT "${H[@]}" $BASE/tables/<tableId>/data-object \
  -d '{"dataObjectId":"<objId>"}'   # 解除は {"dataObjectId":null}
# MCP: data_object_link_table { "tableId":"<tableId>", "dataObjectId":"<objId>" }
```

第2レベル（フロー単位）DFD: `POST $BASE/business-flows/<flowId>/dfd`（MCP `dfd_level2_sync`）。

### 3.1 Mermaid から関係性マップを取り込む / 領域分け

```bash
# Mermaid 記法（erDiagram 等）をAIで解析して冪等にインポート。
# 内部で Anthropic API を呼ぶため Anthropic APIキーが必要（未設定だと 400「Anthropic APIキーが未設定です」）。
curl -s -X POST "${H[@]}" $BASE/projects/<projectId>/data-objects/import-mermaid \
  -d '{"mermaid":"erDiagram\n  CUSTOMER ||--o{ ORDER : places\n  ORDER ||--|{ ORDER_ITEM : contains"}'
# MCP: data_object_import_mermaid { "projectId":"<projectId>", "mermaid":"erDiagram\n ..." }

# オブジェクトを領域（サブプロジェクト）に紐付け（null で解除）
curl -s -X PUT "${H[@]}" $BASE/data-objects/<objId>/sub-project \
  -d '{"subProjectId":"<subProjectId>"}'
# MCP: data_object_set_sub_project { "id":"<objId>", "subProjectId":"<subProjectId>" }

# SCOPE 注釈（領域枠）を描いて、枠内のオブジェクトを一括で領域紐付け
curl -s -X POST "${H[@]}" $BASE/projects/<projectId>/data-object-annotations \
  -d '{"kind":"SCOPE","subProjectId":"<subProjectId>","positionX":0,"positionY":0,"width":600,"height":400,"borderStyle":"dashed","fillOpacity":0.1}'
# → 戻りの id（注釈ID）を使って枠内を一括紐付け
curl -s -X POST "${H[@]}" $BASE/data-object-annotations/<annotationId>/apply-scope-links
# MCP: data_object_annotation_create { ..., "kind":"SCOPE" } → data_object_apply_scope_links { "id":"<annotationId>" }
```

---

## 4. データカタログ ＆ CRUD マッピング

```bash
# テーブル（name 必須。informationTypeId で情報種別に紐付け可）
curl -s -X POST "${H[@]}" $BASE/tables \
  -d '{"projectId":"<projectId>","name":"orders","displayName":"受注","informationTypeId":"<infoTypeId>"}'
# MCP: table_create { "projectId":"<projectId>", "name":"orders", "displayName":"受注" }

# カラム
curl -s -X POST "${H[@]}" $BASE/tables/<tableId>/columns \
  -d '{"name":"order_id","displayName":"受注ID","dataType":"varchar","isPrimaryKey":true}'
# MCP: column_create { "tableId":"<tableId>", "name":"order_id", "isPrimaryKey":true }

# CRUD マッピング（columnId, operation, roleId 必須。任意で flow/flowNode 紐付け）
curl -s -X POST "${H[@]}" $BASE/tables/crud-mappings \
  -d '{"columnId":"<columnId>","operation":"CREATE","roleId":"<roleId>","flowNodeId":"<nodeId>"}'
# MCP: crud_mapping_create { "columnId":"<columnId>", "operation":"CREATE", "roleId":"<roleId>" }
```

---

## 5. リスク / ステークホルダー / KPI / 憲章

```bash
# リスクカテゴリ（RBS）— 0件なら PMBOK 初期カテゴリが自動シードされる
curl -s "${H[@]}" $BASE/projects/<projectId>/risk-categories   # MCP: risk_category_list

# リスク作成（全フィールド任意。スコア 1-5）
curl -s -X POST "${H[@]}" $BASE/projects/<projectId>/risks \
  -d '{"event":"OCR精度不足で手戻り","probabilityScore":3,"impactScore":4,"strategy":"軽減","countermeasure":"検証期間を設ける","categoryId":"<catId>"}'
# MCP: risk_create { "projectId":"<projectId>", "event":"...", "probabilityScore":3, "impactScore":4 }
# 更新は PATCH /risks/<id>（MCP: risk_update）

# ステークホルダー（name 必須）
curl -s -X POST "${H[@]}" $BASE/projects/<projectId>/stakeholders \
  -d '{"name":"営業部長","affiliation":"営業部","influence":"高","support":"中","side":"INTERNAL"}'
# MCP: stakeholder_create { "projectId":"<projectId>", "name":"営業部長" }

# 担当領域（サブプロジェクト×RACI）を全置換
curl -s -X PUT "${H[@]}" $BASE/stakeholders/<stakeholderId>/domain-assignments \
  -d '{"items":[{"subProjectId":"<subProjectId>","raci":"A"}]}'
# MCP: stakeholder_domain_assign { "id":"<stakeholderId>", "items":[{"subProjectId":"...","raci":"A"}] }

# KPI（category: BUSINESS|AI_QUALITY。業務KPIは flowId、AI精度KPIは systemId）
curl -s -X POST "${H[@]}" $BASE/projects/<projectId>/kpis \
  -d '{"name":"受注処理時間","category":"BUSINESS","unit":"分","baselineValue":30,"targetValue":3,"direction":"DECREASE","frequency":"MONTHLY","flowId":"<flowId>"}'
# MCP: kpi_create { "projectId":"<projectId>", "name":"受注処理時間", "category":"BUSINESS", "direction":"DECREASE" }

# AI精度KPI
curl -s -X POST "${H[@]}" $BASE/projects/<projectId>/kpis \
  -d '{"name":"OCR認識精度","category":"AI_QUALITY","unit":"%","targetValue":98,"direction":"INCREASE","systemId":"<systemId>"}'

# プロジェクト憲章（upsert）
curl -s -X PUT "${H[@]}" $BASE/projects/<projectId>/charter \
  -d '{"background":"受注処理の属人化","purpose":"AI化で処理時間1/10","successCriteria":"処理時間3分以下","scopeIn":"受注管理","scopeOut":"会計"}'
# MCP: charter_upsert { "projectId":"<projectId>", "purpose":"...", "successCriteria":"..." }

# 小項目・測れる目標・人もの金の行（details。渡した項目だけ変わる）
curl -s -X PUT "${H[@]}" $BASE/projects/<projectId>/charter \
  -d '{"details":{"background":{"whyNow":"担当者が3月に退職する"},"purpose":{"goals":[{"goal":"処理時間を減らす","metric":"1件あたり","current":"30分","target":"3分","due":"3月末"}]},"resources":{"people":{"rows":[{"topic":"発注の手順","asis":"2人だけが知る","tobe":"5人が同じ手順でできる","gap":"3人分の研修","gapItemIds":["<gapItemId>"]}]}}}}'

# 導入状況（定着度）upsert
curl -s -X PUT "${H[@]}" $BASE/projects/<projectId>/adoption-statuses/upsert \
  -d '{"stakeholderId":"<stakeholderId>","systemId":"<systemId>","stage":"TRIAL","nextAction":"全社展開の説明会"}'
# MCP: adoption_status_upsert { "projectId":"<projectId>", "stakeholderId":"...", "stage":"TRIAL" }
```

---

## 6. TOBE（ビジョン / ロードマップ）と要件

```bash
# TOBEビジョン
curl -s -X POST "${H[@]}" $BASE/projects/<projectId>/tobe-visions \
  -d '{"area":"受注管理","vision":"受注の完全自動化","countermeasure":"OCR+AI判定","effect":"工数90%削減","asisFlowId":"<asisFlowId>"}'
# MCP: tobe_vision_create

# TOBEロードマップ
curl -s -X POST "${H[@]}" $BASE/projects/<projectId>/tobe-roadmaps \
  -d '{"phase":"第1期","measure":"OCR導入","roi":"180%","cost":"500万","payback":"8ヶ月"}'
# MCP: tobe_roadmap_create

# 要件作成（title 必須）
curl -s -X POST "${H[@]}" $BASE/requirements \
  -d '{"projectId":"<projectId>","title":"受注票OCR取り込み","type":"FUNCTIONAL","priority":"HIGH"}'
# MCP: requirement_create { "projectId":"<projectId>", "title":"受注票OCR取り込み" }

# 要件を TOBEフローに紐付け（トレーサビリティ）
curl -s -X POST "${H[@]}" $BASE/requirements/<reqId>/link-flow \
  -d '{"flowId":"<tobeFlowId>","flowNodeId":"<nodeId>"}'
# MCP: requirement_link_flow { "id":"<reqId>", "flowId":"<tobeFlowId>" }

# 文章から要件をまとめて作る（AIを使う。Anthropic APIキーの設定が必要）
curl -s -X POST "${H[@]}" $BASE/requirements/parse \
  -d '{"projectId":"<projectId>","text":"受注票をOCRで読み、基幹に自動登録したい"}'
# MCP: requirement_parse { "projectId":"<projectId>", "text":"..." }
```

---

## 7. プロジェクト俯瞰（読み取り一括）

```bash
PID=<projectId>
curl -s "${H[@]}" $BASE/projects/$PID              # 概要（MCP: project_get）
curl -s "${H[@]}" $BASE/projects/$PID/phases       # Ph.0〜7（MCP: phase_list）
curl -s "${H[@]}" $BASE/business-flows/project/$PID/all   # フロー一覧（MCP: flow_list）
curl -s "${H[@]}" $BASE/projects/$PID/issue-trees  # イシューツリー（MCP: issue_tree_list）
curl -s "${H[@]}" $BASE/projects/$PID/gap-items    # GAP（MCP: gap_list）
curl -s "${H[@]}" $BASE/projects/$PID/tasks        # タスク（MCP: task_list）
curl -s "${H[@]}" $BASE/projects/$PID/risks        # リスク（MCP: risk_list）
curl -s "${H[@]}" $BASE/projects/$PID/stakeholders # ステークホルダー（MCP: stakeholder_list）
curl -s "${H[@]}" $BASE/projects/$PID/kpis         # KPI（MCP: kpi_list）
curl -s "${H[@]}" $BASE/projects/$PID/data-objects # 関係性マップ（MCP: data_object_list）
curl -s "${H[@]}" $BASE/projects/$PID/change-logs  # 変更履歴（MCP: change_log_list）
```

---

## 8. 専用ツールに無い操作

単純な一覧・作成・更新・削除は `record_*`:

```jsonc
// 変更できる項目を調べる（patch が空なら何も変わらない）
record_update { "type": "meeting", "id": "<meetingId>", "patch": {} }
// 更新
record_update { "type": "meeting", "id": "<meetingId>", "patch": { "frequency": "毎週月曜" } }
// 一覧（子のレコードは parentId を渡す）
record_list { "type": "task_comment", "parentId": "<taskId>" }
// 削除（取り消せない）
record_delete { "type": "asis_memo", "id": "<memoId>" }
// 会議の出席者を置き換える
record_links_set { "type": "meeting_stakeholders", "id": "<meetingId>", "ids": ["<stakeholderId>"] }
```

それ以外は、ルートを探して直接叩く:

```jsonc
// タグ名かパスの一部で絞り込むと、本文の項目も返る
list_capabilities { "domain": "GitHub" }

// 任意ルートを実行（path は /api 無し。method / query / body）
api_request {
  "method": "GET",
  "path": "/projects/<projectId>/gap-items",
  "query": { "status": "OPEN", "priority": "HIGH" }
}
api_request {
  "method": "PUT",
  "path": "/projects/<projectId>/knowledge/settings",
  "body": { "aiExtractionEnabled": false }
}
```

curl で同等のことをする場合は単にパスを叩く（`/api` 付き）:

```bash
curl -s "${H[@]}" "$BASE/projects/<projectId>/gap-items?status=OPEN&priority=HIGH"
```

---

## 9. プロジェクト権限（RBAC）

明示権限が無いときは会社ロール由来の既定にフォールバックする。**閲覧専用（VIEW）で書き込むと 403**。
members 系・操作履歴は **管理者（会社 OWNER/ADMIN または全体管理者）限定**。APIキーで members 系を使うには `COMPANY_ADMIN` ロールのキーが必要。
キーやトークンの発行・招待・会社の設定とメンバー・パスワード変更・プロジェクトの削除は、画面でログインしたときだけ行える（APIキーでは 403）。

```bash
# 自分の実効権限（最低 VIEW が必要。アクセス権の無い project では null でなく 403）
curl -s "${H[@]}" $BASE/projects/<projectId>/my-access      # MCP: project_my_access
# → { "accessLevel": "EDIT" | "VIEW" }（触れない project は 403。返り値 null は VIEW以上を別経路で持つ稀なケースのみ）

# メンバー一覧＋実効権限（管理者限定）。set/remove の userId はここから取る
curl -s "${H[@]}" $BASE/projects/<projectId>/members        # MCP: project_member_list
# → [{ userId, email, name, orgRole, explicitLevel, effectiveLevel }, ...]

# 明示権限を設定（upsert。管理者限定）
curl -s -X PUT "${H[@]}" $BASE/projects/<projectId>/members/<userId> \
  -d '{"accessLevel":"VIEW"}'                                # MCP: project_member_set
# → 編集可に戻すなら {"accessLevel":"EDIT"}

# 明示権限を削除して既定に戻す（管理者限定）
curl -s -X DELETE "${H[@]}" $BASE/projects/<projectId>/members/<userId>   # MCP: project_member_remove

# 操作履歴（監査ログ。body 含む。管理者限定。一般メンバーは 403）
curl -s "${H[@]}" "$BASE/projects/<projectId>/change-logs?limit=100"      # MCP: change_log_list
```

---

## 10. 非同期AIジョブ（enqueue → poll）

時間のかかる AI 生成（図の取り込み・KPI 生成・イシュー候補生成など）は同期で待たず、ジョブとして起票してポーリングする。
本番は Upstash QStash 経由で非同期実行、ローカルは enqueue 内で inline 実行。

```bash
# 1) ジョブ起票（type 必須。payload は種別ごとの入力。秘匿情報は入れない）
#    AI_MERMAID_OBJECTMAP / AI_MERMAID_FLOW は payload.mermaid（既存の Mermaid）か
#    payload.description（説明文）のどちらかが必須。両方無いと FAILED になる。
curl -s -X POST "${H[@]}" $BASE/projects/<projectId>/ai-jobs \
  -d '{"type":"AI_MERMAID_OBJECTMAP","payload":{"mermaid":"erDiagram\n  CUSTOMER ||--o{ ORDER : places"}}'
# MCP: ai_job_enqueue { "projectId":"<projectId>", "type":"AI_MERMAID_OBJECTMAP", "payload":{ "mermaid":"erDiagram\n ..." } }
# → { "jobId":"<jobId>", "status":"QUEUED" }
#   type と payload:
#     AI_MERMAID_OBJECTMAP { mermaid | description } → 関係性マップに取り込み（保存される）。result {kind:"OBJECT_GRAPH", graph}
#     AI_MERMAID_FLOW      { mermaid | description, flowKind? } → 業務フロー構造に変換（保存せず result {kind:"MERMAID_FLOW", flow}）
#     AI_KPI               { category, ... }
#     AI_ISSUE_SUGGEST     { context: {...} }

# 2) 完了までポーリング（status が SUCCEEDED / FAILED になるまで数秒間隔）
curl -s "${H[@]}" $BASE/jobs/<jobId>                         # MCP: ai_job_get { "id":"<jobId>" }
# → { "id", "type", "status":"SUCCEEDED", "result": { ... } }   失敗なら status FAILED と error（理由）。payload は返らない

# 3) 直近ジョブ一覧
curl -s "${H[@]}" "$BASE/projects/<projectId>/jobs?limit=20" # MCP: ai_jobs_list

# 4) AI_MERMAID_OBJECTMAP はジョブ内で取り込みまで完了している（result {kind:"OBJECT_GRAPH", graph}）。
#    result を改めて import-mermaid に渡すと二重取り込みになるので渡さない。取り込み結果は data_object_list で確認:
curl -s "${H[@]}" $BASE/projects/<projectId>/data-objects    # MCP: data_object_list
```

---

## 11. 会議・議事録・会議の資料（Google）

Google のドキュメント・スプレッドシート・スライドの中身を読むには、ファイルを読めるアカウントが要る。
次のコマンドで返るアカウントの**どれか1つ**を、ファイルの共有設定で**閲覧者**に招待する。

```bash
# 1) 招待するアカウントを調べる
curl -s "${H[@]}" $BASE/projects/<projectId>/google-share-accounts    # MCP: google_share_accounts_get
# → { "accounts":[{ "kind":"SERVICE_ACCOUNT" | "CONNECTED_ACCOUNT", "email":"..." }] }
#   SERVICE_ACCOUNT   = システム用のアカウント（全プロジェクト共通）
#   CONNECTED_ACCOUNT = このプロジェクトに接続した Google アカウント
#   空なら、サーバーに GOOGLE_SA_KEY_B64 を設定するか、画面でプロジェクトに Google を接続する

# 2) 定例などの会議体
curl -s "${H[@]}" $BASE/projects/<projectId>/meetings                 # MCP: meeting_list

# 3) 資料を登録
curl -s -X POST "${H[@]}" $BASE/projects/<projectId>/meeting-documents \
  -d '{"meetingId":"<meetingId>","kind":"GOOGLE_DOC","title":"週次定例の資料","googleDocUrl":"https://docs.google.com/presentation/d/<fileId>/edit"}'
# MCP: meeting_document_create

# 4) 本文を読み込む → 読む
curl -s -X POST "${H[@]}" $BASE/meeting-documents/<docId>/fetch       # MCP: meeting_document_fetch { "id":"<docId>" }
curl -s "${H[@]}" $BASE/meeting-documents/<docId>                     # MCP: meeting_document_get → fetchedContent

# 5) 開催した会議の議事録
curl -s -X POST "${H[@]}" $BASE/projects/<projectId>/meeting-occurrences \
  -d '{"meetingId":"<meetingId>","title":"第3回 週次定例","heldAt":"2026-07-13","minutes":"...","decisions":"...","nextActions":"..."}'
# MCP: meeting_occurrence_create
```

---

## 12. エラーが返ったとき

| 状態 | 意味 | どうするか |
|---|---|---|
| 400 | 項目名・値の誤り | `message` の理由を読む。項目は `list_capabilities` か `api-cheatsheet.md` で確認 |
| 403 | 権限不足 | `project_my_access` で確認。画面ログイン専用の操作は画面で行う |
| 404 | 無い、または別プロジェクトの ID | 一覧から ID を取り直す |
| 409 | 同じものがすでにある（ロール名・ロードマップのフェーズ名・同じ日の日次ダイジェスト） | 既存のものを更新する |
| 422 | AI の失敗（APIキーが無効・モデルが使えない・入力が受け付けられない） | 設定か入力を直す |
| 503 | AI の失敗（混雑・上限・時間切れ） | 時間をおいて再実行する |
