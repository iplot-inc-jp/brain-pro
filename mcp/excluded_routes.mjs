/**
 * MCP の道具にしないルートと、その理由。
 *
 * バックエンドのルートは、道具・record_* の表・この一覧のどれかに必ず入れる（routes.test.mjs で確かめている）。
 * ルートを足したときは、使う意味があるなら道具か表へ、そうでなければ理由をつけてここへ書く。
 * :xxx の名前は何でもよい（位置だけを見る）。
 */
export const EXCLUDED_ROUTES = [
  {
    reason: 'ログイン・登録・パスワード。本人が画面で行う',
    routes: [
      'POST /auth/register',
      'POST /auth/login',
      'POST /auth/google',
      'PATCH /auth/me',
      'POST /auth/change-password',
    ],
  },
  {
    reason: 'APIキーとトークンの発行・一覧・失効。範囲を絞った鍵から別の鍵を作れてしまう',
    routes: [
      'POST /api-keys',
      'GET /api-keys',
      'DELETE /api-keys/:id',
      'POST /user/api-tokens',
      'GET /user/api-tokens',
      'DELETE /user/api-tokens/:id',
      'POST /organizations/:id/members/:userId/api-tokens',
      'GET /organizations/:id/members/:userId/api-tokens',
      'DELETE /organizations/:id/members/:userId/api-tokens/:tokenId',
    ],
  },
  {
    reason: '会社・メンバー・招待の管理。権限そのものを変える操作なので画面で行う',
    routes: [
      'POST /organizations',
      'GET /organizations/:id/settings',
      'PUT /organizations/:id/settings',
      'GET /organizations/:id/members',
      'POST /organizations/:id/members',
      'PUT /organizations/:id/members/:userId',
      'DELETE /organizations/:id/members/:userId',
      'GET /organizations/:id/invites',
      'POST /organizations/:id/invites',
      'DELETE /organizations/:id/invites/:inviteId',
      'GET /invites/:token',
      'POST /invites/:token/accept',
      'GET /organizations/:id/ipro-bot',
      'PUT /organizations/:id/ipro-bot',
      'POST /organizations/:id/ipro-bot/test',
    ],
  },
  {
    reason:
      '会社の Google サービスアカウントの登録。鍵ファイルを渡すので画面で行う（招待するアドレスは google_share_accounts_get で分かる）',
    routes: [
      'GET /organizations/:organizationId/google-service-account',
      'PUT /organizations/:organizationId/google-service-account',
      'DELETE /organizations/:organizationId/google-service-account',
    ],
  },
  {
    reason: '個人の設定と AI の鍵の保存。本人が画面で行う',
    routes: [
      'GET /user-settings',
      'PUT /user-settings/api-keys',
      'PUT /user-settings/preferences',
      'GET /user-settings/api-key/test',
    ],
  },
  {
    reason: 'プロジェクトの削除。中身がすべて消えるので画面で行う',
    routes: ['DELETE /projects/:id'],
  },
  {
    reason: '人が内容を確かめた記録を残す承認。AI が代わりに承認すると記録の意味がなくなるので画面で行う',
    routes: ['POST /daily-digests/:id/approve', 'POST /data-source-locations/:id/approve'],
  },
  {
    reason: '連携の作成と更新。パスワードやトークンを渡すので画面で行う（一覧・同期・テスト・解除は connection_*）',
    routes: [
      'POST /projects/:projectId/github-connections',
      'PUT /github-connections/:id',
      'POST /projects/:projectId/database-connections',
      'PUT /database-connections/:id',
      'POST /projects/:projectId/tracker-connections',
      'PATCH /tracker-connections/:id',
      'POST /projects/:projectId/webhooks',
      'PATCH /webhooks/:id',
      'GET /projects/:projectId/drive/auth-url',
    ],
  },
  {
    reason: '応答に受信用の鍵そのものが入る',
    routes: [
      'POST /projects/:projectId/ipro-webhook-sources',
      'POST /projects/:projectId/ipro-webhook-sources/:id/rotate',
      'POST /organizations/:organizationId/crm-connection',
      'GET /organizations/:organizationId/crm-connection/keys',
      'POST /organizations/:organizationId/crm-connection/rotate',
      'PUT /organizations/:organizationId/crm-connection/api',
      'DELETE /organizations/:organizationId/crm-connection/api',
      'POST /tracker-connections/:id/webhook/enable',
      'POST /tracker-connections/:id/webhook/regenerate',
      'GET /tracker-connections/:id/webhook/url',
    ],
  },
  {
    reason: 'CRM受信箱を中身ごと消す。元に戻せないので画面で行う（止めるだけなら crm_connection）',
    routes: ['DELETE /organizations/:organizationId/crm-connection'],
  },
  {
    reason: '外部のサービスや定期実行から呼ばれる受け口',
    routes: [
      'POST /webhooks/ipro-db/:projectId',
      'POST /webhooks/crm/:token',
      'POST /trackers/webhook/:provider/:connectionId/:secret',
      'POST /jobs/run',
      'GET /cron/auto-sync',
      'POST /cron/auto-sync',
      'GET /drive/callback',
      'GET /health',
    ],
  },
  {
    reason: '画面だけが使う一時的なトークン',
    routes: [
      'POST /liveblocks/token',
      'POST /auth/file-ticket',
    ],
  },
  {
    reason: 'Google の資料を画面に表示するためのファイル。中身は meeting_document_fetch で読める',
    routes: [
      'GET /meeting-documents/:id/google-file',
    ],
  },
  {
    reason: 'ログイン不要の共有ページの表示用。中身は flow_get などで読める',
    routes: [
      'GET /business-flows/shared/:token',
      'GET /shared/dfd/:token',
      'GET /shared/object-map/:token',
      'GET /shared/issue-tree/:token',
    ],
  },
  {
    reason: 'APIキーでは使えない（403）。プロジェクトごとの一覧は record_list の type=ingestion_batch',
    routes: ['GET /my/ingestion-batches'],
  },
  {
    reason: '同じことをする別名（矢印の更新=flow_edge_update、子フロー=flow_child_create、RAGの設定=ai_prompt_* の key=rag、取り込みの中止=knowledge_batch_control、外部資料=external_material_import）',
    routes: [
      'PUT /business-flows/:flowId/edges/:edgeId',
      'POST /business-flows/nodes/:nodeId/child-flow',
      'GET /projects/:projectId/rag/settings',
      'PUT /projects/:projectId/rag/settings',
      'POST /projects/:projectId/rag/settings/reset',
      'DELETE /ingestion-batches/:id',
      'POST /projects/:projectId/external-materials',
    ],
  },
];
