# Brain Pro REST API 早見表（タグ別）

`GET /api/docs-json`（OpenAPI 3, **524操作 / 353パス**）の全ルートをタグ別にまとめたもの。
機械で読むなら `/api/docs-json`、画面で見るなら `/api/docs`。食い違うときは `/api/docs-json` が正しい。
長いので、タグの見出しかパスの一部で検索して、必要な所だけ読む。

凡例:
- パスは `/api` 付き（REST を直接叩くとき用）。**MCP の `api_request` では先頭の `/api` を外す**。
- `body:{...}` は本文の項目。**`*` は必須**。`項目=A|B|C` は選べる値、`:number` / `:boolean` / `:[...]` は型（書いていなければ文字列）、`|null` は null で空に戻せる項目。
- `?...` はクエリ。パスの値は `{...}`。書いていない項目を送ると 400 になる。
- 認証は `x-api-key: sk_...`（または `Authorization: Bearer <sk_ か JWT>`）。

ベースURL: 本番 `https://brain-pro-api.vercel.app/api` ／ ローカル `http://localhost:5021/api`

---

## 入口・権限

### Health (1)
- GET /api/health  — ヘルスチェック

### 認証 (7)
- POST /api/auth/change-password  — 自分のパスワードを変更【画面ログイン専用。APIキー/トークンは 403】 body:{currentPassword, *newPassword}
- POST /api/auth/file-ticket  — 画像・リンクでファイルを開くための短命の券（URL に ?t= で付ける）【画面ログイン専用】
- POST /api/auth/google  — Googleログイン/サインアップ body:{*idToken, inviteToken}
- POST /api/auth/login  — ログイン（返り値 accessToken） body:{*email, *password}
- GET /api/auth/me  — 現在のユーザー情報取得
- PATCH /api/auth/me  — プロフィール（表示名・アイコン）を更新【画面ログイン専用。APIキー/トークンは 403】 body:{name|null, avatarUrl|null}
- POST /api/auth/register  — ユーザー登録 body:{*email, *password, name}

### 招待 (5)
- GET /api/invites/{token}  — 招待リンクのプレビュー
- POST /api/invites/{token}/accept  — 招待リンクを受理して会社に参加【画面ログイン専用。APIキー/トークンは 403】
- GET /api/organizations/{id}/invites  — 会社の招待リンク一覧【画面ログイン専用。APIキー/トークンは 403】
- POST /api/organizations/{id}/invites  — 招待リンクを発行【画面ログイン専用。APIキー/トークンは 403】 body:{role, expiresInDays:number, maxUses:number}
- DELETE /api/organizations/{id}/invites/{inviteId}  — 招待リンクを無効化【画面ログイン専用。APIキー/トークンは 403】

### APIキー (3)
- GET /api/api-keys  — APIキー一覧（平文は含まない）【画面ログイン専用。APIキー/トークンは 403】
- POST /api/api-keys  — APIキーを発行（平文 key は一度だけ返却）。GENERAL_USER のキーは projectId か projectIds が必須【画面ログイン専用。APIキー/トークンは 403】 body:{*role=COMPANY_ADMIN|GENERAL_USER, *name, *organizationId, projectId, projectIds:[string]}
- DELETE /api/api-keys/{id}  — APIキーを失効【画面ログイン専用。APIキー/トークンは 403】

### APIトークン (3)
- GET /api/user/api-tokens  — APIトークン一覧（平文は含まない）【画面ログイン専用。APIキー/トークンは 403】
- POST /api/user/api-tokens  — ユーザー追従APIトークンを発行（平文JWTは一度だけ返却）【画面ログイン専用。APIキー/トークンは 403】 body:{*name}
- DELETE /api/user/api-tokens/{id}  — APIトークンを失効【画面ログイン専用。APIキー/トークンは 403】

### 組織 (11)
- GET /api/organizations  — 組織一覧取得
- POST /api/organizations  — 組織作成【全体管理者のみ】 body:{*name, *slug, description}
- GET /api/organizations/{id}/members  — 会社メンバー一覧取得【画面ログイン専用。APIキー/トークンは 403】
- POST /api/organizations/{id}/members  — 会社メンバー追加【画面ログイン専用。APIキー/トークンは 403】 body:{*email, name, password, role}
- PUT /api/organizations/{id}/members/{userId}  — メンバーのロール/氏名/パスワード変更【画面ログイン専用。APIキー/トークンは 403】 body:{role, name, password}
- DELETE /api/organizations/{id}/members/{userId}  — 会社メンバー削除【画面ログイン専用。APIキー/トークンは 403】
- GET /api/organizations/{id}/members/{userId}/api-tokens  — メンバーの会社スコープAPIトークン一覧（平文は含まない）【画面ログイン専用。APIキー/トークンは 403】
- POST /api/organizations/{id}/members/{userId}/api-tokens  — メンバー用APIトークン(会社スコープ)を発行（平文JWTは一度だけ返却）【画面ログイン専用。APIキー/トークンは 403】 body:{*name}
- DELETE /api/organizations/{id}/members/{userId}/api-tokens/{tokenId}  — メンバーの会社スコープAPIトークンを失効【画面ログイン専用。APIキー/トークンは 403】
- GET /api/organizations/{id}/settings  — 会社設定取得【画面ログイン専用。APIキー/トークンは 403】
- PUT /api/organizations/{id}/settings  — 会社設定更新【画面ログイン専用。APIキー/トークンは 403】 body:{settings:object}

### プロジェクト (5)
- GET /api/organizations/{organizationId}/projects  — プロジェクト一覧取得
- POST /api/organizations/{organizationId}/projects  — プロジェクト作成 body:{*name, *slug, description}
- GET /api/projects/{id}  — プロジェクト詳細取得
- PUT /api/projects/{id}  — プロジェクト更新（渡した項目だけ）【編集権限】 body:{name, slug, description|null}
- DELETE /api/projects/{id}  — プロジェクトを中身ごと削除（取り消せない）【会社の管理者だけ】【画面ログイン専用。APIキー/トークンは 403】

### プロジェクトメンバー (4)
- GET /api/projects/{projectId}/members  — メンバー一覧＋実効権限（その org の全ユーザー。userId/email/name/orgRole/explicitLevel/effectiveLevel）【管理者限定】
- PUT /api/projects/{projectId}/members/{userId}  — 明示アクセスレベルを upsert【管理者限定】 body:{*accessLevel=VIEW|EDIT}
- DELETE /api/projects/{projectId}/members/{userId}  — 明示権限を削除して既定（org ロール由来）に戻す【管理者限定】
- GET /api/projects/{projectId}/my-access  — 使っているユーザー・キーの実効権限（{accessLevel: EDIT|VIEW}）。アクセス権の無いプロジェクトでは 403

### プロジェクトフェーズ (7)
- GET /api/phases/{id}  — フェーズ詳細取得
- PUT /api/phases/{id}  — フェーズ更新 body:{status=NOT_STARTED|IN_PROGRESS|BLOCKED|APPROVED|DONE, order:number, summary, detail}
- DELETE /api/phases/{id}  — フェーズ削除
- POST /api/phases/{id}/transition  — フェーズ状態遷移 body:{*status=NOT_STARTED|IN_PROGRESS|BLOCKED|APPROVED|DONE}
- GET /api/projects/{projectId}/phases  — フェーズ一覧取得
- POST /api/projects/{projectId}/phases  — フェーズ作成 body:{*kind=BACKGROUND|ASIS_DATA|HEARING|ISSUE_ANALYSIS|TOBE|PROPOSAL|REQUIREMENTS|EXECUTION, order:number, status=NOT_STARTED|IN_PROGRESS|BLOCKED|APPROVED|DONE, summary, metadata:object}
- POST /api/projects/{projectId}/phases/initialize  — 全8フェーズ（Ph.0〜7）を冪等初期化

### ProjectReadiness (2)
- GET /api/projects/{projectId}/readiness  — プロジェクト充実度（定量）を集計
- POST /api/projects/{projectId}/readiness/analyze  — プロジェクト充実度をLLM(Haiku)で分析

### プロジェクト憲章 (3)
- GET /api/projects/{projectId}/charter  — 憲章取得（未作成なら null）
- PUT /api/projects/{projectId}/charter  — 憲章 upsert body:{background|null, purpose|null, successCriteria|null, scopeIn|null, scopeOut|null, budgetNote|null, approverStakeholderId|null, sponsorStakeholderId|null, details|null}（渡した項目だけ変わる）
  - details: {background:{trigger, environment, problem, whyNow}, purpose:{strategy, outcome, goals:[{id?, goal, metric, current, target, due}]}, success:{criteria:[{id?, criterion, method, judge, timing}]}, resources:{people|assets|money:{asis, tobe, gap}}}（値はすべて文字列。表の行は id で突き合わせ、id 省略で追加、deleted:true で削除）
- GET /api/projects/{projectId}/charter/related  — ほかの画面で管理している関連項目（要求・GAP・前提・制約・マイルストーン・リスク・KPI）の件数

### プロジェクトバンドル (4)
- GET /api/export-schema  — プロジェクトバンドルの機械可読 JSON Schema（draft-07）
- POST /api/organizations/{organizationId}/projects/import  — 新規プロジェクトを作成してバンドルを取り込み body:{*bundle:object, name, mode=replace|merge}
- GET /api/projects/{projectId}/export  — プロジェクト全体エクスポート（独自JSONバンドル）
- POST /api/projects/{projectId}/import  — このプロジェクトへバンドルを取り込み（mode: replace=ファイルに含まれる機能をその内容に合わせる / merge=追加） body:{*bundle:object, mode=replace|merge}

### 機能単位I/O (4)
- GET /api/feature-sections/schema  — 全機能(section)の rows ペイロード機械可読 JSON Schema（draft-07）
- GET /api/projects/{projectId}/feature-sections  — 利用可能な機能(section)一覧（models / dependsOnKeys / graph系の住み分け note）
- GET /api/projects/{projectId}/feature-sections/{key}/export  — 1機能(section)だけをエクスポート（{ formatVersion, section, rows }）
- POST /api/projects/{projectId}/feature-sections/{key}/import  — このプロジェクトへ1機能(section)だけを取り込み（mode: replace=rows に含まれるモデルをその内容に合わせる / merge=追加） body:{*rows:object, mode=replace|merge}

### 変更履歴 (1)
- GET /api/projects/{projectId}/change-logs  — 変更履歴一覧（新しい順。body 含む。?limit=）【管理者限定：org OWNER/ADMIN・全体管理者。一般メンバーは 403】

### User Settings (4)
- GET /api/user-settings  — ユーザー設定取得
- GET /api/user-settings/api-key/test  — APIキー有効性テスト
- PUT /api/user-settings/api-keys  — 外部LLM APIキー更新【画面ログイン専用。APIキー/トークンは 403】 body:{anthropicApiKey, openaiApiKey}
- PUT /api/user-settings/preferences  — その他設定更新 body:{settings:object}

## マスタ

### サブプロジェクト (4)
- GET /api/projects/{projectId}/sub-projects  — 一覧取得
- POST /api/projects/{projectId}/sub-projects  — 作成 body:{*name, description, order:number, parentId|null}
- PUT /api/sub-projects/{id}  — 更新 body:{name, description, order:number, parentId|null}
- DELETE /api/sub-projects/{id}  — 削除

### ロール (6)
- POST /api/roles  — ロール作成（同じ名前があると 409） body:{*projectId, *name, *type=HUMAN|SYSTEM|OTHER, description, color, responsibility, decisionScope, kpi, systemId|null, subProjectId|null}
- GET /api/roles/project/{projectId}  — 一覧取得（スイムレーンのレーン）
- PUT /api/roles/project/{projectId}/order  — 並び順更新 body:{*roleIds:[string]}
- PATCH /api/roles/{id}  — ロール更新（同じ名前があると 409） body:{name, type=HUMAN|SYSTEM|OTHER, description|null, color|null, responsibility|null, decisionScope|null, kpi|null, systemId|null, subProjectId|null}
- DELETE /api/roles/{id}  — 削除
- PUT /api/roles/{id}/lane-height  — レーン高さ更新 body:{*laneHeight:number}

### システム (4)
- GET /api/projects/{projectId}/systems  — 一覧取得
- POST /api/projects/{projectId}/systems  — 作成 body:{*name, kind=PERIPHERAL|TARGET, description|null, order:number, subProjectId|null}
- PATCH /api/systems/{id}  — 更新 body:{name, kind=PERIPHERAL|TARGET, description|null, order:number, subProjectId|null}
- DELETE /api/systems/{id}  — 削除

### 制約条件 (4)
- PATCH /api/constraints/{id}  — 更新 body:{title, description|null, category|null, kind=CONSTRAINT|ASSUMPTION, order:number, subProjectId|null}
- DELETE /api/constraints/{id}  — 削除
- GET /api/projects/{projectId}/constraints  — 一覧取得
- POST /api/projects/{projectId}/constraints  — 作成 body:{*title, description|null, category|null, kind=CONSTRAINT|ASSUMPTION, order:number, subProjectId|null}

### 情報種別 (4)
- PATCH /api/information-types/{id}  — 更新 body:{name, category=INFORMATION|OBJECT|DOCUMENT, description|null, order:number, subProjectId|null}
- DELETE /api/information-types/{id}  — 削除（具体帳票はカスケード）
- GET /api/projects/{projectId}/information-types  — 一覧取得（添付件数付き）
- POST /api/projects/{projectId}/information-types  — 作成 body:{*name, category=INFORMATION|OBJECT|DOCUMENT, description|null, order:number, subProjectId|null}

### 一次データ所在 (5)
- PATCH /api/data-source-locations/{id}  — 一次データ所在の更新 body:{name, category|null, path|null, description|null, visibility|null, freshnessNote|null, sourceLinks:[string], order:number, subProjectId|null}
- DELETE /api/data-source-locations/{id}  — 一次データ所在の削除
- POST /api/data-source-locations/{id}/approve  — 一次データ所在を承認する（人が内容を確認した記録を残す）
- GET /api/projects/{projectId}/data-source-locations  — プロジェクトの一次データ所在一覧取得
- POST /api/projects/{projectId}/data-source-locations  — 一次データ所在の登録 body:{*name, category|null, path|null, description|null, visibility|null, freshnessNote|null, sourceLinks:[string], order:number, subProjectId|null}

### 用語集 (7)
- PATCH /api/glossary-term-mappings/{id}  — 用語対応の更新 body:{context=ALIAS|ENGLISH|DB|SCREEN|INTERFACE|CODE|FORBIDDEN|OTHER, systemName|null, value, note|null, order:number}
- DELETE /api/glossary-term-mappings/{id}  — 用語対応の削除
- PATCH /api/glossary-terms/{id}  — 更新 body:{termCode|null, name, definition|null, sourceOfTruth|null, sourceOfTruthNote|null, category|null, status=APPROVED|DRAFT|DEPRECATED, notes|null, order:number, subProjectId|null}
- DELETE /api/glossary-terms/{id}  — 削除（用語対応も連鎖削除）
- POST /api/glossary-terms/{id}/mappings  — 用語対応の追加 body:{context=ALIAS|ENGLISH|DB|SCREEN|INTERFACE|CODE|FORBIDDEN|OTHER, systemName|null, *value, note|null, order:number}
- GET /api/projects/{projectId}/glossary-terms  — 一覧取得（mappings 付き）
- POST /api/projects/{projectId}/glossary-terms  — 作成 body:{termCode|null, *name, definition|null, sourceOfTruth|null, sourceOfTruthNote|null, category|null, status=APPROVED|DRAFT|DEPRECATED, notes|null, order:number, subProjectId|null, mappings:[{context=ALIAS|ENGLISH|DB|SCREEN|INTERFACE|CODE|FORBIDDEN|OTHER, systemName|null, *value, note|null, order:number}]}

### 仕入先マスタ (4)
- GET /api/projects/{projectId}/suppliers  — 仕入先一覧取得（プロジェクト内）
- POST /api/projects/{projectId}/suppliers  — 仕入先作成 body:{code|null, name|null, salesRep|null, tel|null, email|null, leadTimeDays:number|null, note|null, order:number}
- PATCH /api/suppliers/{id}  — 仕入先更新 body:{code|null, name|null, salesRep|null, tel|null, email|null, leadTimeDays:number|null, note|null, order:number}
- DELETE /api/suppliers/{id}  — 仕入先削除

### 商品マスタ (4)
- PATCH /api/products/{id}  — 商品更新 body:{code|null, name|null, supplierId|null, supplierName|null, minLot:number|null, unitPrice:number|null, note|null, order:number}
- DELETE /api/products/{id}  — 商品削除
- GET /api/projects/{projectId}/products  — 商品一覧取得（プロジェクト内）
- POST /api/projects/{projectId}/products  — 商品作成 body:{code|null, name|null, supplierId|null, supplierName|null, minLot:number|null, unitPrice:number|null, note|null, order:number}

### 過去需要データ (4)
- PATCH /api/demand-data/{id}  — 需要データ更新 body:{productName|null, period|null, quantity:number|null, note|null, order:number}
- DELETE /api/demand-data/{id}  — 需要データ削除
- GET /api/projects/{projectId}/demand-data  — 需要データ一覧取得（プロジェクト内）
- POST /api/projects/{projectId}/demand-data  — 需要データ作成 body:{productName|null, period|null, quantity:number|null, note|null, order:number}

## 現状把握・業務フロー

### ASISメモ (4)
- PATCH /api/asis-memos/{id}  — 更新 body:{topic|null, currentState|null, pain|null, restriction|null, note|null, order:number}
- DELETE /api/asis-memos/{id}  — 削除
- GET /api/projects/{projectId}/asis-memos  — 一覧
- POST /api/projects/{projectId}/asis-memos  — 作成 body:{topic|null, currentState|null, pain|null, restriction|null, note|null, order:number}

### Business Flows (40)
- POST /api/business-flows  — フロー作成。asisFlowId は同じプロジェクトの ASIS フローに限る（違うと 400、別プロジェクトの ID は 404） body:{asisFlowId|null, folderId|null, *projectId, *name, description, parentId, kind=ASIS|TOBE, confidence=HYPOTHESIS|CONFIRMED, subProjectId|null}
- DELETE /api/business-flows/node-links/{linkId}  — 入出力リンク削除
- POST /api/business-flows/nodes/{nodeId}/child-flow  — 子フロー（ドリルダウン）作成/取得（冪等。作れるのは PROCESS・DECISION のみ、区分は親を引き継ぐ） body:{name}
- GET /api/business-flows/nodes/{nodeId}/links  — ノード入出力リンク一覧（双方向）
- POST /api/business-flows/nodes/{nodeId}/links  — 入出力リンク作成 body:{*direction=INPUT|OUTPUT, *targetFlowId, targetNodeId|null, label|null}
- GET /api/business-flows/project/{projectId}  — ルートフロー一覧
- GET /api/business-flows/project/{projectId}/all  — 全フロー一覧（階層含む）
- GET /api/business-flows/project/{projectId}/tree  — フローツリー（親子フラット配列）
- GET /api/business-flows/shared/{token}  — 共有リンクから業務フローを閲覧
- GET /api/business-flows/{flowId}/annotations  — 注釈（付箋・コメント）一覧
- POST /api/business-flows/{flowId}/annotations  — 注釈作成 body:{kind=STICKY|COMMENT|ICON|SCOPE, width:number|null, height:number|null, color|null, icon|null, borderStyle=dashed|solid|null, fillOpacity:number|null, text, positionX:number, positionY:number}
- PATCH /api/business-flows/{flowId}/annotations/{id}  — 注釈部分更新 body:{kind=STICKY|COMMENT|ICON|SCOPE, width:number|null, height:number|null, color|null, icon|null, borderStyle=dashed|solid|null, fillOpacity:number|null, text, positionX:number, positionY:number}
- DELETE /api/business-flows/{flowId}/annotations/{id}  — 注釈削除
- POST /api/business-flows/{flowId}/auto-layout  — 自動整列に戻す（位置と、固定した矢印の辺をリセット）
- GET /api/business-flows/{flowId}/check  — 構造の検査（向きの誤り・行き止まり・孤立・分岐条件の抜けなど）
- GET /api/business-flows/{flowId}/crud-mappings  — フロー紐付けCRUD一覧
- POST /api/business-flows/{flowId}/edges  — エッジ作成（source=先に行う工程 → target=次に行う工程。handle は省略＝自動） body:{sourceHandle=top|right|bottom|left|null, targetHandle=top|right|bottom|left|null, informationTypeId|null, pathStyle|null, labelT:number|null, infoT:number|null, *sourceNodeId, *targetNodeId, label, condition}
- PUT /api/business-flows/{flowId}/edges/{edgeId}  — エッジ更新 body:{sourceNodeId, targetNodeId, sourceHandle=top|right|bottom|left|null, targetHandle=top|right|bottom|left|null, label|null, condition|null, informationTypeId|null, pathStyle|null, labelT:number|null, infoT:number|null}
- PATCH /api/business-flows/{flowId}/edges/{edgeId}  — エッジ再接続・更新 body:{sourceNodeId, targetNodeId, sourceHandle=top|right|bottom|left|null, targetHandle=top|right|bottom|left|null, label|null, condition|null, informationTypeId|null, pathStyle|null, labelT:number|null, infoT:number|null}
- DELETE /api/business-flows/{flowId}/edges/{edgeId}  — エッジ削除
- POST /api/business-flows/{flowId}/graph  — ロール・ノード・矢印の一括作成（途中で失敗したら何も作らない） body:{roles:[{*name, type=HUMAN|SYSTEM|OTHER}], *nodes:[{*key, type=START|END|PROCESS|DECISION|SYSTEM_INTEGRATION|MANUAL_OPERATION|DATA_STORE, roleName|null, screens:[{*slug, label|null}], *label, roleId|null, description|null, processingTime|null, handledCount|null, supplement|null}], *edges:[{*from, *to, label|null, condition|null, informationTypeId|null}]}
- POST /api/business-flows/{flowId}/nodes  — ノード作成（座標は省略＝自動配置） body:{type=START|END|PROCESS|DECISION|SYSTEM_INTEGRATION|MANUAL_OPERATION|DATA_STORE, positionX:number, positionY:number, processingTime|null, handledCount|null, supplement|null, *label, description, roleId}
- PUT /api/business-flows/{flowId}/nodes/positions  — ノード位置一括更新 body:{*positions:[{roleId|null, *id, *positionX:number, *positionY:number, order:number}], edges:[{sourceHandle|null, targetHandle|null, *id}]}
- PUT /api/business-flows/{flowId}/nodes/{nodeId}  — ノード更新 body:{type=START|END|PROCESS|DECISION|SYSTEM_INTEGRATION|MANUAL_OPERATION|DATA_STORE, width:number|null, height:number|null, roleId|null, processingTime|null, handledCount|null, supplement|null, label, description, positionX:number, positionY:number, order:number, metadata:object}
- DELETE /api/business-flows/{flowId}/nodes/{nodeId}  — ノード削除
- POST /api/business-flows/{flowId}/nodes/{nodeId}/child-flow  — 工程に子フローを作って紐付け（PROCESS・DECISION の工程だけ。区分は親を引き継ぐ） body:{name, description}
- DELETE /api/business-flows/{flowId}/nodes/{nodeId}/child-flow  — 子フロー紐付け解除
- GET /api/business-flows/{flowId}/nodes/{nodeId}/crud-mappings  — ノード紐付けCRUD一覧
- GET /api/business-flows/{flowId}/nodes/{nodeId}/information-links  — ノードの情報種別リンク一覧
- PUT /api/business-flows/{flowId}/nodes/{nodeId}/information-links  — 情報種別リンク一括置換（DFDの素） body:{*links:[{*informationTypeId, *direction=INPUT|OUTPUT, order:number}]}
- PUT /api/business-flows/{flowId}/nodes/{nodeId}/screens  — 工程で使う画面の一括置換 body:{*screens:[{*slug, label|null}]}
- PUT /api/business-flows/{flowId}/restore  — 保存しておいた状態に戻す（差分だけ置換。Undo/Redo）。nodes には GET で得た restoreRefs も渡す body:{*nodes:[{width:number|null, height:number|null, informationLinks:[{*informationTypeId, *direction=INPUT|OUTPUT, order:number}], screens:[{*slug, label|null}], description|null, links:[{*direction=INPUT|OUTPUT, *targetFlowId, targetNodeId|null, label|null, order:number}], restoreRefs:{attachments:[{*attachmentId, order:number, caption|null}], knowledgeNodeIds:[string], crudMappingIds:[string], inboundLinkIds:[string]}, *id, type, *label, positionX:number, positionY:number, order:number, roleId|null, processingTime|null, handledCount|null, supplement|null, metadata:object, childFlowId|null}], *edges:[{apiLinks:[{*apiEndpointId}], *id, *sourceNodeId, *targetNodeId, sourceHandle|null, targetHandle|null, label|null, condition|null, informationTypeId|null, pathStyle|null, labelT:number|null, infoT:number|null}]}
- GET /api/business-flows/{flowId}/snapshots  — スナップショット履歴取得 ?limit
- POST /api/business-flows/{flowId}/snapshots  — スナップショット作成 body:{label, *data:object}
- PUT /api/business-flows/{flowId}/stakeholders  — 業務フローの担当者(ステークホルダー)を設定（置き替え） body:{*stakeholderIds:[string]}
- GET /api/business-flows/{id}  — フロー詳細（ノード・矢印を含む）。nodes[].restoreRefs は削除したノードを元に戻すときに使う参照（PUT …/restore にそのまま渡す）
- PUT /api/business-flows/{id}  — フロー更新 body:{asisFlowId|null, folderId|null, laneHeights:object, name, description, kind=ASIS|TOBE, confidence=HYPOTHESIS|CONFIRMED, subProjectId|null}
- DELETE /api/business-flows/{id}  — フロー削除
- POST /api/business-flows/{id}/import-mermaid  — Mermaid flowchart（mermaid）か業務の説明文（description）から取り込み。どちらか一方が必須。Mermaid の矢印は書いた向きのまま、subgraph がレーン。説明文からの生成は AI を使う body:{mermaid, description, flowKind=ASIS|TOBE}
- GET /api/business-flows/{id}/mermaid  — Mermaidエクスポート（ロールは subgraph。import-mermaid でそのまま読み戻せる）

### フローフォルダ (4)
- PATCH /api/flow-folders/{id}  — 更新（リネーム/移動） body:{name, parentId|null, order:number}
- DELETE /api/flow-folders/{id}  — 削除（子はカスケード）
- GET /api/projects/{projectId}/flow-folders  — 一覧（parentId付きフラット）
- POST /api/projects/{projectId}/flow-folders  — 作成 body:{*name, parentId|null, order:number}

### 業務定義 (3)
- GET /api/business-flows/{flowId}/definition  — 個別定義シート③（1フロー取得）
- PUT /api/business-flows/{flowId}/definition  — 個別定義シート③ upsert body:{purpose, owner, stakeholders, input, inputDetail, trigger, doSteps:[string], output, nextProcess, exceptionHandling, frequency, system, tacitNotes}
- GET /api/projects/{projectId}/flow-definitions  — 業務定義シート①（全フロー）

### CRUOA情報の地図 (2)
- GET /api/business-flows/{flowId}/cruoa  — CRUOA情報の地図（列/行/セル）取得
- PUT /api/business-flows/{flowId}/cruoa  — CRUOA 情報の地図をまるごと置換。行と列の id は呼び出し側で決め、cells から参照する body:{*cols:[{*id, label|null, roleId|null, order:number}], *rows:[{*id, info|null, order:number}], *cells:[{*rowId, *colId, value|null}]}

### ページ別スクリーンショット (7)
- PATCH /api/page-screenshots/{id}  — スクリーンショットを更新（slug/caption/linkUrl/order） body:{slug, caption, linkUrl, order:number}
- DELETE /api/page-screenshots/{id}  — スクリーンショットを削除
- GET /api/page-screenshots/{id}/file  — 画像の中身（一覧の blobUrl はこの場所）
- GET /api/projects/{projectId}/page-screenshots  — ページ別スクリーンショット一覧（GitHub連携の有無も返す）
- POST /api/projects/{projectId}/page-screenshots/import  — GitHub連携の docs/screenshots/ から取り込み
- POST /api/projects/{projectId}/page-screenshots/link  — 画像URL / Figma リンクをページに追加 body:{*source=IMAGE_URL|FIGMA, *slug, *linkUrl, caption}
- POST /api/projects/{projectId}/page-screenshots/upload  — 画像を直接アップロードしてページに追加

### 画面一覧 (10)
- GET /api/projects/{projectId}/screens  — 画面の一覧（仕様と画像を含む）
- POST /api/projects/{projectId}/screens  — 画面を追加（code を省くと次の番号） body:{code, *name, path|null, purpose|null, status=PLANNED|DESIGNED|BUILT, roleNames:[string], items:[{*name, type, required:boolean, description}], actions:[{*name, description}], rules:[string], openQuestions:[string], requirementCodes:[string], flowNames:[string], tableNames:[string], externalRef|null, source:{title, date, place}|null, confidence=CONFIRMED|HYPOTHESIS|UNCONFIRMED|null, order:number}
- GET /api/projects/{projectId}/screens/link-options  — 画面から名前で結べるロール・要求・業務フロー・表
- GET /api/screens/{id}  — 画面1件
- PATCH /api/screens/{id}  — 画面を更新（送った項目だけ。配列は全置換） body:{追加と同じ}
- DELETE /api/screens/{id}  — 画面を削除（画像も消える）
- POST /api/projects/{projectId}/screen-images  — 画像を1枚登録（multipart: file, screenId, caption。4MB まで）
- GET /api/screen-images/{id}/file  — 画像の中身
- PATCH /api/screen-images/{id}  — 画像の説明・並び順・入れる画面を更新 body:{caption|null, order:number, screenId}
- DELETE /api/screen-images/{id}  — 画像を削除

### エンティティJSON I/O (11)
（本文は各エンティティの JSON そのもの。GET で得た形をそのまま使う）
- GET /api/business-flows/{flowId}/dfd/json  — 第2レベルDFDを DfdBundle で取得（get-or-create）
- PUT /api/business-flows/{flowId}/dfd/json  — 第2レベルDFDを DfdBundle で丸ごと置換
- GET /api/business-flows/{id}/json  — 業務フローを自己完結 JSON（FlowBundle）で取得
- PUT /api/business-flows/{id}/json  — 業務フローの中身を FlowBundle で丸ごと置換（nodes/edges/定義/注釈/infoリンク）
- GET /api/entity-json/schema  — 3エンティティ（flow/dfd/issueTree）の機械可読 JSON Schema（draft-07）
- GET /api/issue-trees/{id}/json  — イシューツリーを自己完結 JSON（IssueTreeBundle）で取得
- PUT /api/issue-trees/{id}/json  — イシューツリーのノードを IssueTreeBundle で丸ごと置換
- GET /api/projects/{projectId}/dfd/json  — 第1レベルDFDを DfdBundle で取得（get-or-create）
- PUT /api/projects/{projectId}/dfd/json  — 第1レベルDFDを DfdBundle で丸ごと置換
- POST /api/projects/{projectId}/flows/json  — 業務フローを FlowBundle から新規作成
- POST /api/projects/{projectId}/issue-trees/json  — イシューツリーを IssueTreeBundle から新規作成

### 図要素 (6)
- PATCH /api/diagram-elements/{id}  — 図の要素を更新 body:{positionX:number, positionY:number, width:number, height:number, z:number, rotation:number, color, text}
- DELETE /api/diagram-elements/{id}  — 図の要素を削除
- GET /api/projects/{projectId}/diagram-elements  — 図に置いた画像・アイコン・テキスト・図形の一覧 ?*diagramId
- POST /api/projects/{projectId}/diagram-elements  — 図に画像・アイコン・テキスト・図形を置く body:{*diagramKind=FLOW|DFD|OBJECT_MAP, *diagramId, type=IMAGE|ICON|TEXT|SHAPE|ARROW, positionX:number, positionY:number, width:number, height:number, z:number, attachmentId, text, color}
- POST /api/projects/{projectId}/diagram-elements/ops  — 図の要素をまとめて追加・更新・削除 body:{*diagramKind=FLOW|DFD|OBJECT_MAP, *diagramId, *ops:[{*type=upsert|delete, elements:[{*id, type=IMAGE|ICON|TEXT|SHAPE|ARROW, positionX:number, positionY:number, width:number|null, height:number|null, z:number, rotation:number, attachmentId|null, text, color|null}], ids:[string]}]}
- PUT /api/projects/{projectId}/diagram-elements/restore  — 図の要素をまるごと元に戻す（Undo/Redo 用） body:{*diagramKind=FLOW|DFD|OBJECT_MAP, *diagramId, *elements:[{*id, type=IMAGE|ICON|TEXT|SHAPE|ARROW, positionX:number, positionY:number, width:number|null, height:number|null, z:number, rotation:number, attachmentId|null, text, color|null}]}

### ノード添付 (4)
- PATCH /api/node-attachments/{id}  — ノード添付のメモ・並び順を更新 body:{order:number, caption}
- DELETE /api/node-attachments/{id}  — 図のノードから添付を外す
- GET /api/projects/{projectId}/node-attachments  — 図のノード・矢印に付けた添付の一覧 ?*nodeKind&*nodeId
- POST /api/projects/{projectId}/node-attachments  — 登録済みの添付を図のノード・矢印に付ける body:{*nodeKind=FLOW_NODE|DFD_NODE|DATA_OBJECT|FLOW_EDGE, *nodeId, *attachmentId, caption}

### 業務イメージボード (5)
- GET /api/image-boards/{boardId}  — ボード取得（scene 含む）
- PATCH /api/image-boards/{boardId}  — ボード更新（title/kind/order/scene） body:{title, kind=ASIS|TOBE, subProjectId|null, order:number, scene:object}
- DELETE /api/image-boards/{boardId}  — ボード削除
- GET /api/projects/{projectId}/image-boards  — プロジェクトの業務イメージボード一覧（全件・領域別・scene除く軽量）
- POST /api/projects/{projectId}/image-boards  — 業務イメージボードを新規作成 body:{kind=ASIS|TOBE, subProjectId|null, title, order:number}

### 共有リンク (3)
- GET /api/projects/{projectId}/share-links  — 共有リンクの現在の発行状態を取得 ?*kind&*targetId
- POST /api/projects/{projectId}/share-links  — 共有リンクを発行（既にあれば scope のみ更新・トークンは維持） body:{*kind=FLOW|DFD|OBJECT_MAP|ISSUE_TREE, *targetId, *scope=PUBLIC|ORG}
- DELETE /api/projects/{projectId}/share-links  — 共有リンクを無効化（URLを知っていても開けなくなる） ?*kind&*targetId

### 共有リンク閲覧 (3)
- GET /api/shared/dfd/{token}  — 共有リンクからDFDを閲覧
- GET /api/shared/issue-tree/{token}  — 共有リンクからイシューツリーを閲覧
- GET /api/shared/object-map/{token}  — 共有リンクからオブジェクト関係性マップを閲覧

## 課題・GAP・TOBE・要求

### イシューツリー (12)
- GET /api/issue-trees/{id}  — ツリー詳細（ノード含む）
- PUT /api/issue-trees/{id}  — ツリー更新 body:{name, rootQuestion|null, type=WHY|SOLUTION, pattern=ISSUE_POINT|WHY|WHAT|HOW|MECE_ACTION|KPI}
- DELETE /api/issue-trees/{id}  — ツリー削除
- POST /api/issue-trees/{treeId}/import  — ノードの一括追加。親を先に書き、parentIndex で nodes の位置を指す。1〜1000件、全件成功か全件取り消し。戻り値 {count} body:{*nodes:[{parentIndex:number|null, *label, kind=ISSUE|CAUSE|COUNTERMEASURE|POINT|HYPOTHESIS|VERIFICATION|RESULT|ELEMENT|OPTION|ACTION|METRIC, verification=CONFIRMED|REJECTED|UNKNOWN|NEEDS_HEARING|NA, recommendation=ADOPT|HOLD|REJECT|NA, evidence|null, metadata:object}], rootQuestion}
- POST /api/issue-trees/{treeId}/nodes  — ノード追加 body:{parentId|null, order:number, *label, kind=ISSUE|CAUSE|COUNTERMEASURE|POINT|HYPOTHESIS|VERIFICATION|RESULT|ELEMENT|OPTION|ACTION|METRIC, verification=CONFIRMED|REJECTED|UNKNOWN|NEEDS_HEARING|NA, recommendation=ADOPT|HOLD|REJECT|NA, evidence|null, rootCauseNodeId|null, metadata:object}
- PUT /api/issue-trees/{treeId}/nodes/{nodeId}  — ノード更新 body:{label, kind=ISSUE|CAUSE|COUNTERMEASURE|POINT|HYPOTHESIS|VERIFICATION|RESULT|ELEMENT|OPTION|ACTION|METRIC, evidence|null, verification=CONFIRMED|REJECTED|UNKNOWN|NEEDS_HEARING|NA, recommendation=ADOPT|HOLD|REJECT|NA, parentId|null, order:number, rootCauseNodeId|null, metadata:object}
- DELETE /api/issue-trees/{treeId}/nodes/{nodeId}  — ノード削除
- POST /api/issue-trees/{treeId}/nodes/{nodeId}/ai-suggest  — 生成AIで子ノード候補提案（永続化なし） body:{context, ideationMethodName, ideationLenses:[string]}
- PUT /api/issue-trees/{treeId}/nodes/{nodeId}/verification  — 検証状態設定 body:{*verification=CONFIRMED|REJECTED|UNKNOWN|NEEDS_HEARING|NA, evidence|null}
- GET /api/projects/{projectId}/issue-nodes  — プロジェクト横断ノード一覧（タスク紐付けセレクタ用） ?kind=ISSUE|CAUSE|COUNTERMEASURE|POINT|HYPOTHESIS|VERIFICATION|RESULT|ELEMENT|OPTION|ACTION|METRIC
- GET /api/projects/{projectId}/issue-trees  — 一覧（任意で型フィルタ） ?type=WHY|SOLUTION
- POST /api/projects/{projectId}/issue-trees  — 作成。type と pattern は片方だけ渡せば、もう片方が決まる body:{type=WHY|SOLUTION, pattern=ISSUE_POINT|WHY|WHAT|HOW|MECE_ACTION|KPI, *name, rootQuestion, gapItemId}

### GAP (7)
- GET /api/gap-items/{id}  — GAP詳細
- PUT /api/gap-items/{id}  — GAP更新（渡した項目だけ）。ノードだけ送ってもフローの紐付けは残る。フローを変えると前のノードは外れる。別プロジェクトの ID は 404 body:{businessArea, phaseId|null, asisDescription|null, tobeDescription|null, gapDescription|null, priority=HIGH|MEDIUM|LOW, ownerName|null, order:number, outOfScope:boolean, asisFlowId|null, asisNodeId|null, tobeFlowId|null, tobeNodeId|null, issueTreeId|null}
- DELETE /api/gap-items/{id}  — GAP削除
- POST /api/gap-items/{id}/reopen  — GAP再オープン（status→OPEN）
- POST /api/gap-items/{id}/resolve  — GAP解決（status→RESOLVED）
- GET /api/projects/{projectId}/gap-items  — GAP一覧（フィルタ可: status, priority, phaseId） ?phaseId&priority=HIGH|MEDIUM|LOW&status=OPEN|RESOLVED
- POST /api/projects/{projectId}/gap-items  — GAP作成 body:{*businessArea, phaseId, asisDescription, tobeDescription, gapDescription, priority=HIGH|MEDIUM|LOW, ownerName, order:number, asisFlowId, asisNodeId, tobeFlowId, tobeNodeId, issueTreeId}

### GAP分析 (8)
- GET /api/projects/{projectId}/analysis-gap  — ギャップ分析の行一覧を取得
- PUT /api/projects/{projectId}/analysis-gap  — ギャップ分析の行を一括置換（全削除→再作成） body:{*rows:[{metric|null, self|null, benchmark|null, factor|null, contribution|null, hasAction|null, order:number}]}
- GET /api/projects/{projectId}/analysis-leak  — 漏れ分析の行一覧を取得
- PUT /api/projects/{projectId}/analysis-leak  — 漏れ分析の行を一括置換（全削除→再作成） body:{*rows:[{stage|null, passCount|null, hypothesis|null, order:number}]}
- GET /api/projects/{projectId}/analysis-pareto  — パレート分析の行一覧を取得
- PUT /api/projects/{projectId}/analysis-pareto  — パレート分析の行を一括置換（全削除→再作成） body:{*rows:[{code|null, count|null, amount|null, order:number}]}
- GET /api/projects/{projectId}/analysis-sensitivity  — 感度分析の行一覧を取得
- PUT /api/projects/{projectId}/analysis-sensitivity  — 感度分析の行を一括置換（全削除→再作成） body:{*rows:[{measure|null, stars|null, difficulty|null, order:number}]}

### GAP台帳 (2)
- GET /api/projects/{projectId}/gap-ledgers  — GAP台帳オーバーレイ一覧
- PUT /api/projects/{projectId}/gap-ledgers  — GAP台帳の追記を行ごとに保存（渡した行の、渡した項目だけ変わる。ほかの行は残る） body:{*rows:[{*gapId, impact|null, difficulty|null, phase|null, toComplete|null, target|null, note|null, order:number}]}

### 俯瞰思考 (6)
- GET /api/overview-matrices/{matrixId}  — 俯瞰マトリクスのスナップショット取得
- PUT /api/overview-matrices/{matrixId}  — 軸・項目・セルをまるごと置換。項目の id は呼び出し側で決め、cells から参照する。cellMode=TEXT|TAGS|SYMBOL、side=ROW|COL、sourceType=FREE|ROLE|DATA_OBJECT|TABLE|SYSTEM|STATUS body:{name, purpose|null, cellMode, tagOptions:object|null, *axes:[{*axisIndex:number, *name, side, *items:[{id, *label, order:number, sourceType, sourceId|null}]}], *cells:[{*rowItemId, *colItemId, layerItemId|null, value|null, note|null, isApplicable:boolean, reason|null}]}
- PATCH /api/overview-matrices/{matrixId}  — 俯瞰マトリクスのメタ更新（name/purpose/cellMode/tagOptions） body:{name, purpose|null, cellMode, tagOptions:object|null}
- DELETE /api/overview-matrices/{matrixId}  — 俯瞰マトリクスを削除（cascade）
- GET /api/projects/{projectId}/overview-matrices  — プロジェクトの俯瞰マトリクス一覧
- POST /api/projects/{projectId}/overview-matrices  — 俯瞰マトリクスを新規作成（2軸の空ひな形を生成） body:{*name, purpose|null}

### TOBEビジョン (4)
- GET /api/projects/{projectId}/tobe-visions  — 一覧
- POST /api/projects/{projectId}/tobe-visions  — 作成 body:{area|null, vision|null, countermeasure|null, effect|null, order:number, subProjectId|null, asisFlowId|null}
- PATCH /api/tobe-visions/{id}  — 更新 body:{area|null, vision|null, countermeasure|null, effect|null, order:number, subProjectId|null, asisFlowId|null}
- DELETE /api/tobe-visions/{id}  — 削除

### TOBEロードマップ (4)
- GET /api/projects/{projectId}/tobe-roadmaps  — 一覧
- POST /api/projects/{projectId}/tobe-roadmaps  — 作成 body:{phase|null, measure|null, roi|null, cost|null, payback|null, scope|null, order:number, subProjectId|null, tobeVisionId|null}
- PATCH /api/tobe-roadmaps/{id}  — 更新 body:{phase|null, measure|null, roi|null, cost|null, payback|null, scope|null, order:number, subProjectId|null, tobeVisionId|null}
- DELETE /api/tobe-roadmaps/{id}  — 削除

### ロードマップフェーズ (4)
- GET /api/projects/{projectId}/roadmap-phases  — 一覧（0件なら初期3フェーズをシード）
- POST /api/projects/{projectId}/roadmap-phases  — 作成（同じ名前があると 409） body:{*name, order:number}
- PATCH /api/roadmap-phases/{id}  — 更新（改名・並べ替え。同じ名前があると 409） body:{name, order:number}
- DELETE /api/roadmap-phases/{id}  — 削除

### Requirements (11)
- POST /api/requirements  — 要求作成（type / priority / status が候補に無い値だと 400） body:{type=FUNCTIONAL|NON_FUNCTIONAL|BUSINESS_RULE|CONSTRAINT|INTERFACE|DATA, priority=HIGH|MEDIUM|LOW, status=DRAFT|REVIEW|APPROVED|IMPLEMENTED|VERIFIED, *projectId, parentId, *title, description, originalText}
- POST /api/requirements/parse  — 自然言語から要求生成（AI） body:{*projectId, *text, parentId}
- GET /api/requirements/project/{projectId}  — 要求一覧 ?parentId
- GET /api/requirements/{id}  — 要求詳細
- PUT /api/requirements/{id}  — 要求更新（type / priority / status が候補に無い値だと 400） body:{type=FUNCTIONAL|NON_FUNCTIONAL|BUSINESS_RULE|CONSTRAINT|INTERFACE|DATA, priority=HIGH|MEDIUM|LOW, status=DRAFT|REVIEW|APPROVED|IMPLEMENTED|VERIFIED, title, description, order:number}
- DELETE /api/requirements/{id}  — 要求削除
- POST /api/requirements/{id}/link-crud  — CRUDマッピング紐付け body:{*crudMappingId, description}
- DELETE /api/requirements/{id}/link-crud/{mappingId}  — CRUD紐付け解除
- POST /api/requirements/{id}/link-flow  — 業務フロー紐付け body:{*flowId, flowNodeId, description}
- DELETE /api/requirements/{id}/link-flow/{mappingId}  — フロー紐付け解除
- POST /api/requirements/{id}/refine  — 要求詳細化（AI）

## 推進

### タスク (13)
- GET /api/projects/{projectId}/tasks  — タスク一覧（フラット tasks[] + dependencies[]） ?issueNodeId
- POST /api/projects/{projectId}/tasks  — タスク作成 body:{*title, description|null, parentId|null, status=OPEN|IN_PROGRESS|RESOLVED|CLOSED, priority=HIGH|MEDIUM|LOW, issueType=EPIC|STORY|TASK|SUBTASK|BUG|OTHER, epicId|null, storyPoints:number|null, sprint|null, assigneeName|null, assigneeRoleId|null, issueNodeId|null, acceptanceCriteria|null, subProjectId|null, riskId|null, gapItemId|null, startDate|null, dueDate|null, progress:number, estimatedHours:number|null, actualHours:number|null, milestone|null, category|null, order:number}
- POST /api/projects/{projectId}/tasks/baseline  — 今の日程をベースラインとして記録 body:{taskIds:[string], clear:boolean}
- PUT /api/projects/{projectId}/tasks/bulk  — 一括更新（1 件でも不正なら全件取り消し） body:{*updates:[{parentId|null, status=OPEN|IN_PROGRESS|RESOLVED|CLOSED, priority=HIGH|MEDIUM|LOW, issueType=EPIC|STORY|TASK|SUBTASK|BUG|OTHER, epicId|null, storyPoints:number|null, sprint|null, assigneeName|null, assigneeRoleId|null, subProjectId|null, startDate|null, dueDate|null, progress:number, milestone|null, category|null, order:number, *id}]}
- POST /api/projects/{projectId}/tasks/generate-from-issue-tree  — イシューツリーから一旦のガントを自動生成（打ち手・行動ノードをタスク化／親子を引き継ぎ／論点を自動紐付け） body:{*issueTreeId}
- POST /api/projects/{projectId}/tasks/import-backlog  — Backlog の課題CSVを取り込み（課題キーで照合して作成か更新）。戻り値 {created, updated, skipped, errors} body:{*csv}
- POST /api/projects/{projectId}/tasks/import-excel-ai  — Excel(.xlsx)を生成AIで読み取り、大項目/中項目などの階層を推測してタスクを自動生成
- POST /api/projects/{projectId}/tasks/import-jira  — Jira の課題CSVを取り込み（課題キーで照合して作成か更新）。戻り値 {created, updated, skipped, errors} body:{*csv}
- POST /api/projects/{projectId}/tasks/suggest-from-meeting  — 会議から、開始日・期限つきのタスク案を生成AIで作る（登録はしない） body:{meetingOccurrenceId, meetingText, focus}（会議か文のどちらか）
- POST /api/projects/{projectId}/tasks/check-dates  — 日付を全体の日程と見比べる（保存しない・AI は使わない） body:{*tasks:[{taskId, title, startDate, dueDate, assigneeName, milestone}]}
- GET /api/projects/{projectId}/meeting-task-drafts  — CRM から届いた会議に、自動で作ってあるタスク候補の一覧（status=PENDING|READY|FAILED|DONE、count）
- GET /api/projects/{projectId}/meeting-task-drafts/{occurrenceId}  — その会議の候補の中身（AI は使わない）
- PATCH /api/projects/{projectId}/meeting-task-drafts/{occurrenceId}  — 確認済みにする・確認待ちに戻す body:{*done:boolean}
- DELETE /api/tasks/dependencies/{depId}  — 依存削除
- GET /api/tasks/{id}  — タスク取得
- PUT /api/tasks/{id}  — タスク更新 body:{title, description|null, parentId|null, status=OPEN|IN_PROGRESS|RESOLVED|CLOSED, priority=HIGH|MEDIUM|LOW, issueType=EPIC|STORY|TASK|SUBTASK|BUG|OTHER, epicId|null, storyPoints:number|null, sprint|null, assigneeName|null, assigneeRoleId|null, issueNodeId|null, acceptanceCriteria|null, subProjectId|null, riskId|null, gapItemId|null, startDate|null, dueDate|null, progress:number, estimatedHours:number|null, actualHours:number|null, milestone|null, category|null, order:number}
- DELETE /api/tasks/{id}  — タスク削除（子・依存はカスケード）
- POST /api/tasks/{id}/dependencies  — 依存追加・変更（:id を後続として predecessorId に依存。循環と親子間は拒否） body:{*predecessorId, type=FS|SS|FF|SF, lagDays:number}

### タスクコメント (4)
- PUT /api/task-comments/{id}  — コメント更新（投稿した本人だけ） body:{*body}
- DELETE /api/task-comments/{id}  — コメント削除（投稿した本人だけ）
- GET /api/tasks/{taskId}/comments  — コメント一覧（古い順）
- POST /api/tasks/{taskId}/comments  — コメント投稿 body:{*body}

### リスク・ボトルネック (4)
- GET /api/projects/{projectId}/risks  — 一覧
- POST /api/projects/{projectId}/risks  — 作成 body:{code|null, type|null, event|null, causeCategory|null, probability|null, impact|null, priority|null, countermeasure|null, needsMtg|null, mtgDate|null, deadline|null, owner|null, status|null, note|null, order:number, categoryId|null, subProjectId|null, ownerStakeholderId|null, reviewMeetingId|null, probabilityScore:number|null, impactScore:number|null, riskType|null, strategy|null, responsePlan|null, contingencyPlan|null, trigger|null, lifecycle|null}
- PATCH /api/risks/{id}  — 更新 body:{code|null, type|null, event|null, causeCategory|null, probability|null, impact|null, priority|null, countermeasure|null, needsMtg|null, mtgDate|null, deadline|null, owner|null, status|null, note|null, order:number, categoryId|null, subProjectId|null, ownerStakeholderId|null, reviewMeetingId|null, probabilityScore:number|null, impactScore:number|null, riskType|null, strategy|null, responsePlan|null, contingencyPlan|null, trigger|null, lifecycle|null}
- DELETE /api/risks/{id}  — 削除

### リスクカテゴリ（RBS） (4)
- GET /api/projects/{projectId}/risk-categories  — 一覧（0件なら PMBOK RBS をシード）
- POST /api/projects/{projectId}/risk-categories  — 作成 body:{*name, order:number}
- PATCH /api/risk-categories/{id}  — 更新（改名・並べ替え） body:{name, order:number}
- DELETE /api/risk-categories/{id}  — 削除（紐付くリスクは未分類化）

### ステークホルダー (6)
- GET /api/projects/{projectId}/stakeholder-assignments  — 全体の領域×RACI 割当一覧
- GET /api/projects/{projectId}/stakeholders  — 一覧
- POST /api/projects/{projectId}/stakeholders  — 作成 body:{*name, affiliation|null, role|null, interest|null, concern|null, influence|null, support|null, engagement|null, reportFrequency|null, contactMethod|null, owner|null, reportLine|null, asisHearing|null, tobeSparring|null, note|null, side=INTERNAL|EXTERNAL|null, order:number}
- PATCH /api/stakeholders/{id}  — 更新 body:{name, affiliation|null, role|null, interest|null, concern|null, influence|null, support|null, engagement|null, reportFrequency|null, contactMethod|null, owner|null, reportLine|null, asisHearing|null, tobeSparring|null, note|null, side=INTERNAL|EXTERNAL|null, order:number}
- DELETE /api/stakeholders/{id}  — 削除
- PUT /api/stakeholders/{id}/domain-assignments  — 担当領域（領域×RACI）全置換 body:{*items:[{*subProjectId, *raci=R|A|C|I}]}

### 会議体 (6)
- PATCH /api/meetings/{id}  — 更新 body:{name, purpose|null, frequency|null, dayTime|null, requiredAttendees|null, optionalAttendees|null, agendaTemplate|null, preMaterials|null, minutesOwner|null, decisionMaker|null, format|null, durationMinutes:number|null, locationUrl|null, ownerStakeholderId|null, status|null, goal|null, note|null, order:number}
- DELETE /api/meetings/{id}  — 削除
- PUT /api/meetings/{id}/stakeholders  — 対象ステークホルダー置換 body:{*stakeholderIds:[string]}
- PUT /api/meetings/{id}/sub-projects  — 対象サブ領域置換 body:{*subProjectIds:[string]}
- GET /api/projects/{projectId}/meetings  — 一覧（stakeholderIds含む）
- POST /api/projects/{projectId}/meetings  — 作成 body:{*name, purpose|null, frequency|null, dayTime|null, requiredAttendees|null, optionalAttendees|null, agendaTemplate|null, preMaterials|null, minutesOwner|null, format|null, durationMinutes:number|null, locationUrl|null, ownerStakeholderId|null, status|null, goal|null, decisionMaker|null, note|null, order:number}

### 実会議（議事録） (5)
- GET /api/meeting-occurrences/{id}  — 実会議（議事録）1件
- PATCH /api/meeting-occurrences/{id}  — 実会議（議事録）を更新 body:{title, meetingId|null, heldAt, attendees, agenda, minutes, decisions, nextActions, order:number}
- DELETE /api/meeting-occurrences/{id}  — 実会議（議事録）を削除
- GET /api/projects/{projectId}/meeting-occurrences  — 実会議（議事録）一覧・検索。会議帯ID / キーワード q / 開催日 from,to で絞り込み ?meetingId&q&from&to
- POST /api/projects/{projectId}/meeting-occurrences  — 実会議（議事録）を作成。meetingId 省略で単発/例外会議 body:{title, meetingId, heldAt, attendees, agenda, minutes, decisions, nextActions, source, sourceRef}

### 確認事項・ご意見 (5)
- GET /api/projects/{projectId}/inquiries  — 一覧。複数指定はカンマ区切り ?kind&status&priority&department&person&overdue&q
- POST /api/projects/{projectId}/inquiries  — 作成 body:{*title, kind:"QUESTION"|"DOCUMENT_REQUEST"|"DECISION_REQUEST"|"FEEDBACK", body|null, reason|null, assumption|null, category|null, department|null, person|null, stakeholderId|null, priority:"HIGH"|"MEDIUM"|"LOW", dueDate|null, status:"DRAFT"|"WAITING"|"ANSWERED"|"IN_PROGRESS"|"PARTIAL"|"DONE"|"DECLINED"|"NOT_NEEDED", answer|null, answeredAt|null, response|null, declineReason|null, meetingOccurrenceId|null, requirementCodes:[string], screenCodes:[string], externalRef|null, source:{title,date,place}|null, confidence:"CONFIRMED"|"HYPOTHESIS"|"UNCONFIRMED"|null, order:number}
- GET /api/inquiries/{id}  — 1件
- PATCH /api/inquiries/{id}  — 更新（送った項目だけ。未送付・回答待ちに answer を書くと「回答あり」になり回答日が入る）
- DELETE /api/inquiries/{id}  — 削除（決定の記録は残る）

### 決定の記録 (6)
- GET /api/projects/{projectId}/decisions  — 一覧（新しく決まった順） ?status&q
- POST /api/projects/{projectId}/decisions  — 作成 body:{*title（inquiryId があれば省略可）, detail|null, reason|null, rejected|null, decidedBy|null, decidedAt|null, meetingOccurrenceId|null, status:"ACTIVE"|"SUPERSEDED"|"TENTATIVE", supersedesId|null（前の決定。前の方は自動で SUPERSEDED）, inquiryId|null（回答から作る）, requirementCodes:[string], screenCodes:[string], externalRef|null, source|null, confidence|null, order:number}
- POST /api/projects/{projectId}/decisions/bulk  — まとめて作成（1件でもだめなら全部やめる） body:{*items:[作成と同じ項目]}
- GET /api/decisions/{id}  — 1件（前の決定 supersedes・次の決定 supersededBy つき）
- PATCH /api/decisions/{id}  — 更新（送った項目だけ）
- DELETE /api/decisions/{id}  — 削除（最新の決定を消すと、前の決定が「有効」に戻る）

### ミーティングドキュメント (7)
- GET /api/meeting-documents/{id}  — 1件取得（取得済みの本文は fetchedContent）
- PATCH /api/meeting-documents/{id}  — ドキュメント更新（title/googleDocUrl/meetingId/order） body:{title, googleDocUrl|null, meetingId, order:number}
- DELETE /api/meeting-documents/{id}  — ドキュメント削除
- POST /api/meeting-documents/{id}/fetch  — GOOGLE_DOC の本文を Google から読んで保存（プロジェクトに接続した Google アカウントか、閲覧者に招待したサービスアカウントで読む）
- POST /api/meeting-documents/{id}/google-tabs  — GOOGLE_DOC のタブ・シートの一覧を Google から取り直す（読む権限は fetch と同じ）
- GET /api/projects/{projectId}/meeting-documents  — ミーティングドキュメント一覧（会議別フィルタ可） ?meetingId
- POST /api/projects/{projectId}/meeting-documents  — ミーティングドキュメントを新規作成 body:{meetingId, kind=INTERNAL|GOOGLE_DOC, title, googleDocUrl|null}

### 報告・連絡カレンダー (4)
- GET /api/projects/{projectId}/report-calendars  — 一覧
- POST /api/projects/{projectId}/report-calendars  — 作成 body:{stakeholderId|null, reportTo|null, meetingId|null, reportContent|null, frequency|null, dayTime|null, format|null, medium|null, drafter|null, approver|null, templateRef|null, note|null, order:number}
- PATCH /api/report-calendars/{id}  — 更新 body:{stakeholderId|null, reportTo|null, meetingId|null, reportContent|null, frequency|null, dayTime|null, format|null, medium|null, drafter|null, approver|null, templateRef|null, note|null, order:number}
- DELETE /api/report-calendars/{id}  — 削除

### 関心ごとマトリクス (4)
- PATCH /api/interest-rows/{id}  — 更新 body:{phase|null, duration|null, mainMeetings|null, fieldStaff|null, clientPm|null, executive|null, order:number}
- DELETE /api/interest-rows/{id}  — 削除
- GET /api/projects/{projectId}/interest-rows  — 一覧
- POST /api/projects/{projectId}/interest-rows  — 作成 body:{phase|null, duration|null, mainMeetings|null, fieldStaff|null, clientPm|null, executive|null, order:number}

### 日次ダイジェスト (5)
- PATCH /api/daily-digests/{id}  — 日次ダイジェストの更新 body:{title|null, content, sources|null, sourceLinks:[string]}
- DELETE /api/daily-digests/{id}  — 日次ダイジェストの削除
- POST /api/daily-digests/{id}/approve  — 日次ダイジェストを承認する（人が内容を確認した記録を残す）
- GET /api/projects/{projectId}/daily-digests  — プロジェクトの日次ダイジェスト一覧取得（日付の新しい順） ?fromDate&toDate
- POST /api/projects/{projectId}/daily-digests  — 日次ダイジェストの作成 body:{*date, title|null, *content, sources|null, sourceLinks:[string]}

### KPI（業務KPI・AI精度KPI） (7)
- GET /api/business-flows/{flowId}/io-summary  — フロー入出力情報種別サマリ
- PATCH /api/kpis/{id}  — 更新 body:{name, category=BUSINESS|AI_QUALITY, flowId|null, asisFlowId|null, tobeFlowId|null, systemId|null, description|null, definition|null, unit|null, baselineValue:number|null, targetValue:number|null, currentValue:number|null, direction=INCREASE|DECREASE|MAINTAIN, frequency=DAILY|WEEKLY|MONTHLY|QUARTERLY, measurementMethod|null, ownerRoleId|null, smartSpecific:number|null, smartMeasurable:number|null, smartAchievable:number|null, smartRelevant:number|null, smartTimeBound:number|null, smartComment|null, status=DRAFT|ACTIVE|ARCHIVED, order:number}
- DELETE /api/kpis/{id}  — 削除
- PUT /api/kpis/{id}/information-types  — 測定対象情報種別を全置換 body:{*informationTypeIds:[string]}
- GET /api/projects/{projectId}/kpis  — 一覧（任意フィルタ category/flowId/systemId） ?category=BUSINESS|AI_QUALITY&flowId&systemId
- POST /api/projects/{projectId}/kpis  — 作成 body:{*name, category=BUSINESS|AI_QUALITY, flowId|null, asisFlowId|null, tobeFlowId|null, systemId|null, description|null, definition|null, unit|null, baselineValue:number|null, targetValue:number|null, currentValue:number|null, direction=INCREASE|DECREASE|MAINTAIN, frequency=DAILY|WEEKLY|MONTHLY|QUARTERLY, measurementMethod|null, ownerRoleId|null, smartSpecific:number|null, smartMeasurable:number|null, smartAchievable:number|null, smartRelevant:number|null, smartTimeBound:number|null, smartComment|null, status=DRAFT|ACTIVE|ARCHIVED, order:number}
- POST /api/projects/{projectId}/kpis/generate  — AIでKPI候補生成 body:{*category=BUSINESS|AI_QUALITY, flowId|null, systemId|null, *informationTypeIds:[string], instructions|null, count:number}

### 導入状況 (3)
- DELETE /api/adoption-statuses/{id}  — 削除
- GET /api/projects/{projectId}/adoption-statuses  — 一覧
- PUT /api/projects/{projectId}/adoption-statuses/upsert  — upsert（(projectId,stakeholderId,systemId)で一意） body:{*stakeholderId, systemId|null, stage=NOT_STARTED|INFORMED|TRAINED|TRIAL|LIVE|ESTABLISHED, blockers|null, nextAction|null, note|null, lastContactAt|null}

## データ

### Tables (14)
- POST /api/tables  — テーブル作成 body:{*projectId, *name, displayName, description, tags:[string], informationTypeId|null}
- POST /api/tables/crud-mappings  — CRUD作成 body:{*columnId, *operation=CREATE|READ|UPDATE|DELETE, *roleId, flowId, flowNodeId, how, condition, description}
- DELETE /api/tables/crud-mappings/{id}  — CRUD削除
- POST /api/tables/import/csv  — CSVからテーブル/カラムをインポート body:{*projectId, *csv}
- GET /api/tables/import/csv/template  — CSVテンプレート取得
- GET /api/tables/project/{projectId}  — テーブル一覧。include=columns でカラムと CRUD の登録も返す（CRUD表の元データ） ?include=columns
- GET /api/tables/{id}  — テーブル詳細（カラム含む）
- PUT /api/tables/{id}  — テーブル更新 body:{name, displayName, description, tags:[string], informationTypeId|null}
- DELETE /api/tables/{id}  — テーブル削除
- GET /api/tables/{tableId}/columns  — カラム一覧
- POST /api/tables/{tableId}/columns  — カラム作成 body:{*name, displayName, dataType, description, isPrimaryKey:boolean, isForeignKey:boolean, isNullable:boolean, isUnique:boolean, defaultValue, foreignKeyTable, foreignKeyColumn, order:number}
- PUT /api/tables/{tableId}/columns/{columnId}  — カラムを更新（渡した項目のみ） body:{name, displayName|null, dataType, description|null, isPrimaryKey:boolean, isForeignKey:boolean, isNullable:boolean, isUnique:boolean, defaultValue|null, foreignKeyTable|null, foreignKeyColumn|null, order:number}
- DELETE /api/tables/{tableId}/columns/{columnId}  — カラム削除
- GET /api/tables/{tableId}/columns/{columnId}/crud-mappings  — カラムのCRUD一覧

### コード抽出 (11)
- PUT /api/api-endpoints/{id}  — 編集 body:{method, path, summary}
- DELETE /api/api-endpoints/{id}  — 削除
- PUT /api/api-endpoints/{id}/roles/{roleId}  — API×ロール権限 upsert body:{*allowed:boolean, note}
- PUT /api/flow-edges/{id}/api-links  — 矢印に紐づくAPIを全置換 body:{*apiEndpointIds:[string]}
- GET /api/projects/{projectId}/api-endpoints  — 抽出APIエンドポイント一覧（ロール権限含む）
- POST /api/projects/{projectId}/catalog/analyze-schema  — スキーマテキストをAI解析してテーブル等生成 body:{*schemaText}
- GET /api/projects/{projectId}/table-statuses  — テーブル別ステータス一覧（マトリクス用）
- PUT /api/statuses/{id}  — ステータス編集 body:{value, label, color, order:number}
- DELETE /api/statuses/{id}  — ステータス削除
- PUT /api/statuses/{statusId}/roles/{roleId}  — ステータス×ロールの権限を設定（operations は C / R / U / D / 承認） body:{*operations:[string], note}
- POST /api/tables/{tableId}/statuses  — ステータス追加 body:{*value, label, color, order:number}

### DFD（データフロー図） (15)
- GET /api/business-flows/{flowId}/dfd  — 第2レベルDFD取得（get-or-create）
- POST /api/business-flows/{flowId}/dfd  — 第2レベルDFD生成（冪等同期）
- PATCH /api/dfd-annotations/{id}  — 注釈更新 body:{kind=STICKY|COMMENT|ICON|SCOPE, width:number|null, height:number|null, color|null, icon|null, borderStyle=dashed|solid|null, fillOpacity:number|null, text, positionX:number, positionY:number}
- DELETE /api/dfd-annotations/{id}  — 注釈削除
- GET /api/dfd-diagrams/{diagramId}/annotations  — 注釈一覧
- POST /api/dfd-diagrams/{diagramId}/annotations  — 注釈作成 body:{kind=STICKY|COMMENT|ICON|SCOPE, width:number|null, height:number|null, color|null, icon|null, borderStyle=dashed|solid|null, fillOpacity:number|null, text, positionX:number, positionY:number}
- POST /api/dfd-diagrams/{diagramId}/flows  — データフロー追加 body:{*sourceNodeId, *targetNodeId, sourceHandle|null, targetHandle|null, dataItem, informationTypeId|null, pathStyle|null, labelT:number|null, infoT:number|null, order:number}
- POST /api/dfd-diagrams/{diagramId}/nodes  — ノード追加 body:{*kind=FUNCTION|EXTERNAL_ENTITY|DATA_STORE, *label, number|null, refFlowId|null, refNodeId|null, dataObjectId|null, positionX:number, positionY:number}
- PUT /api/dfd-diagrams/{diagramId}/positions  — ノード位置一括保存 body:{*positions:[{*id, *positionX:number, *positionY:number}]}
- PATCH /api/dfd-flows/{id}  — データフロー更新 body:{dataItem, informationTypeId|null, pathStyle|null, labelT:number|null, infoT:number|null, sourceNodeId, targetNodeId, sourceHandle|null, targetHandle|null, order:number}
- DELETE /api/dfd-flows/{id}  — データフロー削除
- PATCH /api/dfd-nodes/{id}  — ノード更新 body:{label, number|null, kind=FUNCTION|EXTERNAL_ENTITY|DATA_STORE, dataObjectId|null, positionX:number, positionY:number}
- DELETE /api/dfd-nodes/{id}  — ノード削除
- GET /api/projects/{projectId}/dfd  — 第1レベルDFD取得（get-or-create）
- POST /api/projects/{projectId}/dfd  — 第1レベルDFD生成（冪等同期）

### データオブジェクト（オブジェクト関係性マップ・ER図） (19)
- PATCH /api/data-object-annotations/{id}  — 注釈更新 body:{text, positionX:number, positionY:number, width:number|null, height:number|null, color|null, borderStyle=dashed|solid, fillOpacity:number|null, subProjectId|null, visible:boolean, order:number}
- DELETE /api/data-object-annotations/{id}  — 注釈削除
- POST /api/data-object-annotations/{id}/apply-scope-links  — SCOPE 枠内のオブジェクトを枠の subProjectId に一括紐付け（ボディ不要）
- PATCH /api/data-object-relations/{id}  — 関係線更新 body:{sourceObjectId, targetObjectId, cardinality=ONE_TO_ONE|ONE_TO_MANY|MANY_TO_MANY, label|null, description|null, pathStyle=straight|bezier|null, sourceHandle=top|right|bottom|left|null, targetHandle=top|right|bottom|left|null}
- DELETE /api/data-object-relations/{id}  — 関係線削除
- PATCH /api/data-objects/{id}  — オブジェクト更新 body:{name, description|null, color|null, subProjectId|null, order:number}
- DELETE /api/data-objects/{id}  — オブジェクト削除
- PUT /api/data-objects/{id}/sub-project  — 領域（サブプロジェクト）紐付け（null で解除） body:{subProjectId|null}
- GET /api/projects/{projectId}/data-object-annotations  — 付箋/メモ/領域枠 一覧
- POST /api/projects/{projectId}/data-object-annotations  — 付箋/メモ/領域枠 追加（SCOPE=領域枠） body:{kind=STICKY|COMMENT|SCOPE, text, positionX:number, positionY:number, width:number|null, height:number|null, color|null, borderStyle=dashed|solid, fillOpacity:number|null, subProjectId|null, visible:boolean, order:number}
- POST /api/projects/{projectId}/data-object-relations  — 関係線作成（source=target拒否） body:{*sourceObjectId, *targetObjectId, cardinality=ONE_TO_ONE|ONE_TO_MANY|MANY_TO_MANY, label|null, description|null, pathStyle=straight|bezier|null, sourceHandle=top|right|bottom|left|null, targetHandle=top|right|bottom|left|null}
- GET /api/projects/{projectId}/data-objects  — 関係性マップ取得（objects＋relations）
- POST /api/projects/{projectId}/data-objects  — オブジェクト作成 body:{*name, description|null, color|null, subProjectId|null, positionX:number, positionY:number, order:number}
- POST /api/projects/{projectId}/data-objects/import-from-dfd  — 第1レベルDFDのデータストアから取り込み（冪等）
- POST /api/projects/{projectId}/data-objects/import-mermaid  — Mermaid 記法（erDiagram等）をAI解析して冪等インポート（**内部で Anthropic API を呼ぶため Anthropic APIキー必須。未設定は 400「Anthropic APIキーが未設定です」**） body:{*mermaid}
- PUT /api/projects/{projectId}/data-objects/positions  — オブジェクト位置一括保存 body:{*positions:[{*id, *positionX:number, *positionY:number}]}
- GET /api/projects/{projectId}/er-graph  — ER図グラフ（objects＋tables＋fkEdges＋relations）
- PUT /api/projects/{projectId}/er-positions  — ER図テーブル位置一括保存 body:{*positions:[{*id, *positionX:number, *positionY:number}]}
- PUT /api/tables/{tableId}/data-object  — テーブルをオブジェクトに紐づけ/解除（null で解除） body:{dataObjectId|null}

## AI・ナレッジ

### ジョブ (6)
- GET /api/jobs/{id}  — ジョブ取得（ポーリング用。status QUEUED/RUNNING/SUCCEEDED/FAILED、result、error=失敗理由。payload は返らない）
- POST /api/jobs/{id}/retry  — ジョブの手動リトライ（管理者）
- POST /api/projects/{projectId}/ai-jobs  — AIジョブ起票。戻り値 {jobId, status}。AI_MERMAID_OBJECTMAP / AI_MERMAID_FLOW は payload に mermaid か description のどちらか（両方無いと FAILED）。OBJECTMAP は保存まで行い、FLOW は result に返すだけ。AI_KPI は payload.category、AI_ISSUE_SUGGEST は payload.context。RAG の索引は POST …/rag/generate を使う body:{*type=AI_MERMAID_OBJECTMAP|AI_MERMAID_FLOW|AI_KPI|AI_ISSUE_SUGGEST|AI_RAG_SUMMARIZE, payload:object}
- GET /api/projects/{projectId}/batch-jobs  — 【管理者】バッチジョブ一覧（試行記録つき） ?status&limit
- GET /api/projects/{projectId}/jobs  — 直近ジョブ一覧（新しい順。?limit=）
- POST /api/projects/{projectId}/jobs/{id}/resume  — ページ資料の親ジョブを未完了ページから再開

### プロンプト設定 (4)
- GET /api/projects/{projectId}/prompts  — システム全体のプロンプト定義と有効設定のサマリを一覧
- GET /api/projects/{projectId}/prompts/{key}  — 指定プロンプトの有効設定・変更履歴・既定値を取得
- PUT /api/projects/{projectId}/prompts/{key}  — モデルと本文を新しい版として保存（片方だけでもよい。本文は 20,000 文字まで） body:{model=claude-haiku-5-5|claude-haiku-4-5|claude-sonnet-5-6|claude-sonnet-4-6|claude-opus-5-6|claude-opus-4-8|claude-fable-5-2|claude-fable-5, systemPrompt}
- POST /api/projects/{projectId}/prompts/{key}/reset  — 指定プロンプトを既定値の新しい版として復元

### AI使用量 (1)
- GET /api/projects/{projectId}/llm-usage  — AI使用量（モデル別・機能別・概算コスト）。period の既定は month ?period=month|all

### RAG索引 (7)
- GET /api/projects/{projectId}/rag/documents  — RAG索引文書を一覧 ?featureType=BUSINESS_FLOW|REQUIREMENT|ISSUE_TREE|TASK|STAKEHOLDER|RISK|KPI|SYSTEM|DATA_CATALOG|MEETING&scopeLevel=OVERVIEW|COMPONENT&limit
- POST /api/projects/{projectId}/rag/generate  — 機能データをClaudeで圧縮するRAG索引ジョブを起票 body:{*featureType=BUSINESS_FLOW|REQUIREMENT|ISSUE_TREE|TASK|STAKEHOLDER|RISK|KPI|SYSTEM|DATA_CATALOG|MEETING, targetId}
- GET /api/projects/{projectId}/rag/search  — RAG索引を日本語キーワードで検索 ?q&featureType=BUSINESS_FLOW|REQUIREMENT|ISSUE_TREE|TASK|STAKEHOLDER|RISK|KPI|SYSTEM|DATA_CATALOG|MEETING&scopeLevel=OVERVIEW|COMPONENT&limit
- GET /api/projects/{projectId}/rag/settings  — RAGモデル・プロンプトの有効設定と変更履歴を取得（非推奨: projects/:projectId/prompts/rag へ移行）
- PUT /api/projects/{projectId}/rag/settings  — RAGモデル・プロンプトを新しい版として保存（非推奨: projects/:projectId/prompts/rag へ移行） body:{*model=claude-haiku-5-5|claude-haiku-4-5|claude-sonnet-5-6|claude-sonnet-4-6|claude-opus-5-6|claude-opus-4-8|claude-fable-5-2|claude-fable-5, *systemPrompt}
- POST /api/projects/{projectId}/rag/settings/reset  — RAG設定を既定値の新しい版として復元（非推奨: projects/:projectId/prompts/rag へ移行）
- GET /api/projects/{projectId}/rag/status  — RAG索引の生成状態・鮮度を取得 ?*featureType=BUSINESS_FLOW|REQUIREMENT|ISSUE_TREE|TASK|STAKEHOLDER|RISK|KPI|SYSTEM|DATA_CATALOG|MEETING&targetId

### ナレッジグラフ (17)
- POST /api/knowledge-document-pages/{id}/retry  — 失敗したページ／スライドだけを再実行
- GET /api/projects/{projectId}/knowledge/documents  — ナレッジ文書の一覧（全文は含まない。hasContent で有無が分かる）
- GET /api/knowledge-documents/{id}  — ナレッジ文書1件（全文 contentText と contentHash を含む）
- PATCH /api/knowledge-documents/{id}  — ナレッジ文書更新（送った項目だけ。contentText を直すときは、読んだときの contentHash を baseContentHash に入れると、先に直されていた場合に 409 になる） body:{title, summary|null, contentText|null, baseContentHash, docDate|null, version|null, isLatest:boolean|null, externalRef|null, source:{title, date, place}|null, confidence=CONFIRMED|HYPOTHESIS|UNCONFIRMED|null}
- DELETE /api/knowledge-documents/{id}  — ナレッジ文書削除（mentions も削除・mentionCount 再計算）
- POST /api/knowledge-documents/{id}/extract  — オンデマンドで添付文書を Claude 抽出し、実体をナレッジグラフへマージ
- GET /api/knowledge-documents/{id}/pages  — 文書のページ／スライド抽出結果をページ順で取得
- GET /api/knowledge-documents/{id}/file  — 元のファイルの中身（一覧の blobUrl はこの場所）
- PATCH /api/knowledge-documents/{id}/position  — 文書ノードの位置更新（キャンバスのドラッグ位置永続化） body:{positionX:number|null, positionY:number|null}
- GET /api/knowledge-nodes/{id}  — ナレッジノード詳細取得（mentions 込み）
- PATCH /api/knowledge-nodes/{id}  — ナレッジノード更新（label/description/color/position/entityKind/type） body:{label, description|null, color|null, positionX:number|null, positionY:number|null, entityKind|null, type=TAG|ENTITY}
- DELETE /api/knowledge-nodes/{id}  — ナレッジノード削除
- POST /api/knowledge-nodes/{id}/merge  — ナレッジノードマージ（:id を targetNodeId に統合して削除） body:{*targetNodeId}
- PATCH /api/knowledge-relations/{id}  — ナレッジ関係（エッジ）更新（label / type） body:{label|null, type|null}
- DELETE /api/knowledge-relations/{id}  — ナレッジ関係（エッジ）削除
- GET /api/projects/{projectId}/knowledge/graph  — ナレッジグラフ取得（nodes + edges + documents）
- GET /api/projects/{projectId}/knowledge/search  — ナレッジ検索（ラベル/タイトル部分一致） ?q

### ナレッジ設定 (2)
- GET /api/projects/{projectId}/knowledge/settings  — ナレッジ設定取得（get-or-create 既定）
- PUT /api/projects/{projectId}/knowledge/settings  — ナレッジ設定更新（課金ガード） body:{aiExtractionEnabled:boolean, ocrEnabled:boolean, defaultModel|null, imagingMode=auto|always|never, maxFilesPerBatch:number}

### ナレッジライブラリ (13)
- GET /api/projects/{projectId}/knowledge-folder-templates  — フォルダ構成のテンプレート一覧
- POST /api/projects/{projectId}/knowledge-folder-templates  — いまのフォルダ構成をテンプレートとして保存 body:{*name}
- PATCH /api/projects/{projectId}/knowledge-folder-templates/{templateId}  — フォルダ構成のテンプレートの改名 body:{*name}
- DELETE /api/projects/{projectId}/knowledge-folder-templates/{templateId}  — フォルダ構成のテンプレート削除
- POST /api/projects/{projectId}/knowledge-folder-templates/{templateId}/apply  — テンプレートのフォルダ構成を追加
- GET /api/projects/{projectId}/knowledge-folders  — ナレッジライブラリのフォルダ一覧
- POST /api/projects/{projectId}/knowledge-folders  — ナレッジライブラリのフォルダ作成 body:{*name, parentId|null, order:number}
- PATCH /api/projects/{projectId}/knowledge-folders/{folderId}  — ナレッジライブラリのフォルダ更新（リネーム / 移動） body:{name, parentId|null, order:number}
- DELETE /api/projects/{projectId}/knowledge-folders/{folderId}  — ナレッジライブラリのフォルダ削除
- GET /api/projects/{projectId}/knowledge-folders/{folderId}/delete-preview  — フォルダを削除したときに影響するサブフォルダと項目の件数
- POST /api/projects/{projectId}/knowledge-folders/{folderId}/items  — フォルダに複数の項目を追加 body:{*items:[{*itemType=RAG|KNOWLEDGE_DOCUMENT|KNOWLEDGE_NODE|CHAT|RESOURCE, *itemId}]}
- PUT /api/projects/{projectId}/knowledge-library/items/{itemType}/{itemId}/folders  — 項目を入れるフォルダを一括置換（空配列で未分類） body:{*folderIds:[string]}
- GET /api/projects/{projectId}/knowledge-library/search  — RAG・ナレッジ・チャット・リソースを横断検索 ?itemTypes:[RAG|KNOWLEDGE_DOCUMENT|KNOWLEDGE_NODE|CHAT|RESOURCE]&ragFeatureType=BUSINESS_FLOW|REQUIREMENT|ISSUE_TREE|TASK|STAKEHOLDER|RISK|KPI|SYSTEM|DATA_CATALOG|MEETING&ragScopeLevel=OVERVIEW|COMPONENT&q&folderId&unclassified:boolean&limit

### 取り込みバッチ (7)
- GET /api/ingestion-batches/{id}  — 取り込みバッチ詳細取得（files 込み）
- DELETE /api/ingestion-batches/{id}  — バッチキャンセル（DELETE エイリアス）
- POST /api/ingestion-batches/{id}/cancel  — バッチキャンセル（未実行ファイルを SKIPPED）
- POST /api/ingestion-batches/{id}/resume  — バッチ再開（PENDING/FAILED/stale を再投入）
- GET /api/my/ingestion-batches  — 取り込みバッチ横断一覧（自分が閲覧可能な全プロジェクト）
- GET /api/projects/{projectId}/ingestion-batches  — 取り込みバッチ一覧取得（プロジェクト内）
- POST /api/projects/{projectId}/ingestion-batches  — 取り込みバッチ作成（ソース指定 → ジョブ投入） body:{name, *files:[{*sourceType=UPLOAD|ATTACHMENT|DRIVE, sourceRef|null, *filename, displayName|null, mimeType|null, size:number|null, blobUrl|null}], options:object|null}

### 取り込みファイル (3)
- POST /api/ingestion-files/{id}/retry  — 個別ファイルの手動リトライ（ジョブ再投入）
- POST /api/ingestion-files/{id}/skip  — 個別ファイルの手動スキップ（SKIPPED） body:{reason|null}
- GET /api/ingestion-files/{id}/file  — 取り込んだ原本の中身

### 取り込みアップロード (1)
- POST /api/projects/{projectId}/ingestion-uploads  — バッチ取り込み用ファイルの複数アップロード（→ Blob 保存）

### 取り込みソース (1)
- GET /api/projects/{projectId}/ingestion-sources/attachments  — 取り込みソースとして選択可能な既存添付一覧（プロジェクトの全添付）

### 外部資料 (5)
- POST /api/projects/{projectId}/external-materials  — 【非推奨】4MB以下の資料をサーバ経由で登録する body:{*idempotencyKey, *sourcePlatform=line|slack, *sourceChannelId, *sourceMessageId, *sourceFileId} (multipart/form-data)
- POST /api/projects/{projectId}/external-materials/prepare  — 資料メタデータを固定しprivate Blob直送URLを発行する body:{*idempotencyKey, *sourcePlatform=line|slack, *sourceChannelId, *sourceMessageId, *sourceFileId, *filename, *mimeType=application/pdf|application/vnd.openxmlformats-officedocument.presentationml.presentation, *size:number, *contentSha256}
- GET /api/projects/{projectId}/external-materials/{importId}  — 資料登録・検証・バッチ化の状態を取得する
- GET /api/projects/{projectId}/external-materials/{importId}/download-url  — private資料の短期署名付きダウンロードURLを発行する
- POST /api/projects/{projectId}/external-materials/{importId}/finalize  — private Blobを確認し、検証ジョブを冪等に開始する

## ファイル・外部連携

### 添付 (14)
（ファイルのアップロードは multipart/form-data。MCP からは行えない）
- PUT /api/attachments/{id}  — メタ更新 body:{caption, pageRange, order:number, displayName|null, folder|null}
- DELETE /api/attachments/{id}  — 添付削除
- GET /api/attachments/{id}/file  — 添付の中身（プロジェクトの閲覧権限が要る。API キーで読める） ?download=1
- GET /api/business-flows/{flowId}/attachments  — 業務フローの添付ファイル一覧を取得
- POST /api/business-flows/{flowId}/attachments  — 業務フローに添付ファイルをアップロード
- GET /api/information-types/{informationTypeId}/attachments  — 情報種別の具体帳票ファイル一覧を取得
- POST /api/information-types/{informationTypeId}/attachments  — 情報種別に具体帳票ファイルをアップロード
- POST /api/information-types/{informationTypeId}/attachments/link  — 情報種別にDrive等の外部リンク（ファイル/フォルダ）を紐付け body:{*url, displayName|null, folder|null}
- GET /api/projects/{projectId}/attachments  — プロジェクト直下の汎用資料ファイル一覧を取得
- POST /api/projects/{projectId}/attachments  — プロジェクト直下に汎用資料ファイルをアップロード
- GET /api/projects/{projectId}/phases/{phaseId}/attachments  — フェーズの添付ファイル一覧を取得
- POST /api/projects/{projectId}/phases/{phaseId}/attachments  — フェーズに添付ファイルをアップロード
- GET /api/tasks/{taskId}/attachments  — タスクの添付ファイル一覧を取得
- POST /api/tasks/{taskId}/attachments  — タスクに添付ファイルをアップロード

### アップロード(Blob) (2)
- POST /api/projects/{projectId}/attachments/register-blob  — Blob直アップロード済みファイルを Attachment として登録（冪等。このプロジェクトのファイルだけ。スクリーンショットは一覧の blobUrl をそのまま渡す） body:{*blobUrl, *filename, *mimeType, *size:number, displayName|null, folder|null, phaseId|null, taskId|null, flowId|null, informationTypeId|null}
- POST /api/projects/{projectId}/blob/upload-token  — client直アップロードのトークン発行（Blob。置き場所は attachments/{projectId}/ の下。返事の access に合わせて送る）

### Google Drive 連携 (5)
- GET /api/drive/callback  — Google の認可画面からの戻り先【内部】 ?error:any&state:any&code:any
- GET /api/projects/{projectId}/drive/auth-url  — Google Drive OAuth 同意画面 URL（state=projectId）
- DELETE /api/projects/{projectId}/drive/connection  — Google Drive 接続を切断（refresh token を削除）
- GET /api/projects/{projectId}/drive/files  — Drive ファイル/フォルダ一覧（バッチ作成の選択肢） ?folderId&q
- GET /api/projects/{projectId}/google-share-accounts  — Google のファイルを読めるように、閲覧者として招待するアカウント。戻り値 {accounts:[{kind=SERVICE_ACCOUNT|CONNECTED_ACCOUNT, email}]}。どれか1つを招待すればよい

### GitHub連携 (6)
- PUT /api/github-connections/{id}  — 更新 body:{repoFullName, branch, token, autoSync:boolean, syncIntervalMinutes:number}
- DELETE /api/github-connections/{id}  — 削除
- GET /api/github-connections/{id}/runs  — 同期実行履歴（最新20）
- POST /api/github-connections/{id}/sync  — 手動同期（取得→AI抽出→カタログ反映）
- GET /api/projects/{projectId}/github-connections  — 一覧（token非返却）
- POST /api/projects/{projectId}/github-connections  — 作成（PAT暗号化保存） body:{*repoFullName, branch, *token, autoSync:boolean, syncIntervalMinutes:number}

### DB接続 (5)
- PUT /api/database-connections/{id}  — 更新 body:{name, dialect, connString}
- DELETE /api/database-connections/{id}  — 削除
- POST /api/database-connections/{id}/introspect  — スキーマ取得→カタログ upsert（postgres/mysql）
- GET /api/projects/{projectId}/database-connections  — 一覧（接続文字列非返却）
- POST /api/projects/{projectId}/database-connections  — 作成（暗号化保存） body:{*name, dialect, *connString}

### 外部トラッカー連携 (11)
- GET /api/projects/{projectId}/tracker-connections  — プロジェクトのトラッカー接続一覧（credentialは返さない）
- POST /api/projects/{projectId}/tracker-connections  — トラッカー接続を作成（credentialを暗号化して保存） body:{*provider=BACKLOG|JIRA, *host, email, *credential, projectKey, autoSync:boolean, syncIntervalMinutes:number}
- PATCH /api/tracker-connections/{id}  — トラッカー接続を更新（credentialが渡された場合のみ再暗号化） body:{host, email, credential, projectKey, autoSync:boolean, syncIntervalMinutes:number}
- DELETE /api/tracker-connections/{id}  — トラッカー接続を削除
- POST /api/tracker-connections/{id}/import  — フル移行 or 差分同期を起票（TRACKER_IMPORT ジョブ。jobId を返す） body:{mode=full|incremental}
- POST /api/tracker-connections/{id}/test  — 接続確認（プロジェクト/自分の取得を試す）
- POST /api/tracker-connections/{id}/webhook/disable  — Webhook を無効化（秘密を破棄）
- POST /api/tracker-connections/{id}/webhook/enable  — Webhook を有効化（秘密を生成し、秘密入り URL を返す）
- POST /api/tracker-connections/{id}/webhook/regenerate  — Webhook URL を再生成（旧 URL は無効化）
- GET /api/tracker-connections/{id}/webhook/url  — 現在の Webhook URL を取得（無効なら url=null）
- POST /api/trackers/webhook/{provider}/{connectionId}/{token}  — 外部トラッカーからの Webhook を受信【内部: 外部システムからの受け口】

### タスクWebhook (5)
- GET /api/projects/{projectId}/webhooks  — プロジェクトのWebhook一覧（secretは返さない）
- POST /api/projects/{projectId}/webhooks  — Webhookを作成（secretは暗号化して保存） body:{*targetUrl, secret, *events=task.created|task.updated|task.status_changed|task.deleted, label, active:boolean}
- PATCH /api/webhooks/{id}  — Webhookを更新（secret空文字は変更なし・明示nullで解除） body:{targetUrl, secret|null, events=task.created|task.updated|task.status_changed|task.deleted, label|null, active:boolean}
- DELETE /api/webhooks/{id}  — Webhookを削除
- POST /api/webhooks/{id}/test  — テスト配信を1件起票（動作確認用）

### ipro-bot連携 (3)
- GET /api/organizations/{organizationId}/ipro-bot  — ipro-bot 接続設定を取得（秘密は返さない）
- PUT /api/organizations/{organizationId}/ipro-bot  — ipro-bot 接続設定を作成/更新（apiToken は空なら変更しない） body:{baseUrl, apiToken, enabled:boolean, strict:boolean}
- POST /api/organizations/{organizationId}/ipro-bot/test  — 接続テスト（ipro-bot の /api/ai/health を叩く）

### ipro-db受信設定 (5)
- GET /api/projects/{projectId}/ipro-webhook-sources  — ipro-db Webhook受信元を一覧（秘密は返さない）
- POST /api/projects/{projectId}/ipro-webhook-sources  — 受信元を作成し、URLとHMAC秘密鍵を一度だけ返す body:{*name}
- PATCH /api/projects/{projectId}/ipro-webhook-sources/{sourceId}  — 受信元の名称または有効状態を更新 body:{name, active:boolean}
- DELETE /api/projects/{projectId}/ipro-webhook-sources/{sourceId}  — 受信元を削除
- POST /api/projects/{projectId}/ipro-webhook-sources/{sourceId}/rotate  — URL tokenとHMAC秘密鍵を再発行し一度だけ返す

### ipro-db Webhook受信 (1)
- POST /api/webhooks/ipro-db/{sourceToken}  — ipro-db の活動イベントを受信【内部: 外部システムからの受け口】

### ipro-dbチャット履歴 (3)
- GET /api/projects/{projectId}/chat-history  — 活動ログを検索・カーソルページング ?q&sources:[string]&platforms:[string]&roomIds:[string]&authors:[string]&from&to&hasMedia:boolean&sort=asc|desc&cursor&limit
- GET /api/projects/{projectId}/chat-history/facets  — 現在の検索条件に対するfacet件数を取得 ?q&sources:[string]&platforms:[string]&roomIds:[string]&authors:[string]&from&to&hasMedia:boolean&sort=asc|desc&cursor&limit
- GET /api/projects/{projectId}/chat-history/messages/{id}/context  — 選択メッセージの前後10件を取得

### CRM受信箱 (14)
会社の管理者だけ。CRM から届いたチャットと議事録を、案件ごとにプロジェクトへ割り当てる。届け先は 個別に選んだもの → 案件 → お客様の既定 の順。
- GET /api/organizations/{organizationId}/crm-inbox/tree  — お客様 → 案件ごとの件数と、プロジェクトごとに入ってくるもの ?state=unassigned|all|ignored&q
- GET /api/organizations/{organizationId}/crm-inbox  — 部屋と会議の一覧（お客様ごとにまとまった順） ?state=unassigned|all|ignored&q(名前か案件ID)&companyId&dealId(none=案件なし)&limit&offset
- GET /api/organizations/{organizationId}/crm-inbox/threads/{threadId}  — 中身の確認（チャットは新しい50件、会議は議事録）
- POST /api/organizations/{organizationId}/crm-inbox/assign  — 割り当てる・変える・外す（それまでの中身も移る。元に残した会議は kept で返る） body:{*threadIds:[string](200件まで), *projectId|null, attention(元に戻すとき: CUSTOMER_CHANGED|DEAL_CHANGED)}
- PUT /api/organizations/{organizationId}/crm-inbox/deals/{dealId}  — 案件のプロジェクト（お客様の既定より優先） body:{*projectId|null}
- PUT /api/organizations/{organizationId}/crm-inbox/companies/{companyId}  — お客様の既定のプロジェクト body:{*projectId|null}
- POST /api/organizations/{organizationId}/crm-inbox/ignore  — 取り込まない・戻す body:{*threadIds:[string], *ignored:boolean}
- POST /api/organizations/{organizationId}/crm-inbox/resume  — 応答の unfinished が 1 以上のとき、写し終えていない分を続ける
- GET /api/organizations/{organizationId}/crm-connection  — 受け口の状態（鍵は返さない）
- PATCH /api/organizations/{organizationId}/crm-connection  — 受け取りを止める・再開する body:{*active:boolean}
- POST /api/organizations/{organizationId}/crm-connection  — 受け口を作り、URL と署名の鍵を一度だけ返す【画面ログイン専用】
- POST /api/organizations/{organizationId}/crm-connection/rotate  — URL と署名の鍵を作り直す【画面ログイン専用】
- DELETE /api/organizations/{organizationId}/crm-connection  — 受け口と受信箱を消す（プロジェクトへ入れた分は残る）【画面ログイン専用】
- POST /api/webhooks/crm/{token}  — CRM からの受信【内部: 外部システムからの受け口】

### リアルタイム・プレゼンス (1)
- POST /api/liveblocks/token  — Liveblocks トークン発行（要 project アクセス権） body:{projectId, room}

---

## 共通の決まり

**エラー**
- 400: 項目名・値の誤り。`message` に日本語で理由が入る。
- 403: 権限が足りない。閲覧専用（VIEW）での書き込み、管理者専用の操作、APIキーで画面ログイン専用の操作を呼んだときなど。
- 404: 見つからない。別のプロジェクトの ID を渡したときも 404 になる。
- 409: 同じものがすでにある（ロール名、ロードマップのフェーズ名、同じ日の日次ダイジェストなど）。
- 422 / 503: AI を呼ぶ操作の失敗。`message` に理由が入る（422=入力や設定を直せば通る、503=AI 側が混雑・停止しているので時間をおく）。AI を呼ぶ操作には Anthropic APIキーの設定が必要で、無いと 400。

**権限**
- 閲覧専用（VIEW）は書き込みが 403。`my-access` で確認できる（アクセス権の無いプロジェクトでは `my-access` も 403）。
- `members` 系は会社の管理者だけ。APIキーなら `COMPANY_ADMIN` ロールのキーが必要。`change-logs` も管理者だけ。
- 【画面ログイン専用】の操作は、ログインで得た JWT でだけ使える。APIキーとトークンでは 403。

**値**
- タスクの日付は日本時間の日付として扱う。`YYYY-MM-DD` で渡す（日時を渡すと日本時間の日付になる）。読めない日付は 400。
- まるごと置換するもの: `analysis-*`・`cruoa`・`overview-matrices`・`information-links`・`screens`・`domain-assignments`・`stakeholders`・`sub-projects`・`information-types` の PUT。渡さなかった行は消えるので、先に GET で読む。`gap-ledgers` の PUT は置換ではなく、渡した行だけを更新する。
- 何度呼んでも重複しないもの: DFD の同期（`POST …/dfd`）、`import-from-dfd`、`phases/initialize`、`import-mermaid`（オブジェクトマップ）、課題CSVの取り込み。
- 時間のかかる AI 生成は `POST /projects/{id}/ai-jobs` で起票し、`GET /jobs/{id}` を数秒おきに見る。
