#!/usr/bin/env node
/**
 * brain-pro MCP server
 *
 * brain-pro バックエンド（NestJS, /api 以下の全ルート）を APIキー認証で叩く MCP サーバ。
 * IPLoT 方法論パイプライン（Ph.0〜7 / ASIS・TOBEフロー / イシューツリー / GAP / DFD /
 * データカタログ / タスク / リスク / KPI / 導入状況）を curated ツールとして公開し、
 * 単純な一覧・作成・更新・削除は record_* で行える。道具にしないルートとその理由は excluded_routes.mjs。
 *
 * 環境変数:
 *   AIDATAFLOW_API_URL  バックエンドのベースURL（既定 http://localhost:5021）
 *   AIDATAFLOW_API_KEY  発行したAPIキー（sk_...）。必須。
 *
 * 起動: AIDATAFLOW_API_KEY=sk_... node index.mjs
 */

import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';

import { createApiClient } from './lib/api.mjs';
import { initOpenApi } from './lib/openapi.mjs';

import * as generic from './tools/generic.mjs';
import * as records from './tools/records.mjs';
import * as projects from './tools/projects.mjs';
import * as projectBundle from './tools/project_bundle.mjs';
import * as featureIo from './tools/feature_io.mjs';
import * as flows from './tools/flows.mjs';
import * as flowSnapshots from './tools/flow_snapshots.mjs';
import * as operationHistory from './tools/operation_history.mjs';
import * as diagrams from './tools/diagrams.mjs';
import * as issuesGaps from './tools/issues_gaps.mjs';
import * as tobeRequirements from './tools/tobe_requirements.mjs';
import * as tasks from './tools/tasks.mjs';
import * as risksStakeholders from './tools/risks_stakeholders.mjs';
import * as masters from './tools/masters.mjs';
import * as dataObjectsDfd from './tools/data_objects_dfd.mjs';
import * as catalog from './tools/catalog.mjs';
import * as pm from './tools/pm.mjs';
import * as rbac from './tools/rbac.mjs';
import * as jobs from './tools/jobs.mjs';
import * as entityJson from './tools/entity_json.mjs';
import * as knowledge from './tools/knowledge.mjs';
import * as rag from './tools/rag.mjs';
import * as meetingDocuments from './tools/meeting_documents.mjs';
import * as shareLinks from './tools/share_links.mjs';
import * as dailyDigest from './tools/daily_digest.mjs';
import * as aiSettings from './tools/ai_settings.mjs';
import * as inquiries from './tools/inquiries.mjs';
import * as chatHistory from './tools/chat_history.mjs';
import * as connections from './tools/connections.mjs';
import * as crmInbox from './tools/crm_inbox.mjs';
import * as files from './tools/files.mjs';

const API_URL = (process.env.AIDATAFLOW_API_URL || 'http://localhost:5021').replace(/\/$/, '');
const API_KEY = process.env.AIDATAFLOW_API_KEY;

if (!API_KEY) {
  console.error(
    '[brain-pro-mcp] AIDATAFLOW_API_KEY is required (issue one via POST /api/api-keys).',
  );
  process.exit(1);
}

const call = createApiClient({ apiUrl: API_URL, apiKey: API_KEY });

const server = new McpServer({ name: 'brain-pro', version: '1.0.0' });

const modules = [
  generic,
  records,
  projects,
  projectBundle,
  featureIo,
  flows,
  flowSnapshots,
  operationHistory,
  diagrams,
  issuesGaps,
  tobeRequirements,
  tasks,
  risksStakeholders,
  masters,
  dataObjectsDfd,
  catalog,
  pm,
  rbac,
  jobs,
  entityJson,
  knowledge,
  rag,
  meetingDocuments,
  shareLinks,
  dailyDigest,
  aiSettings,
  inquiries,
  chatHistory,
  connections,
  crmInbox,
  files,
];

for (const mod of modules) {
  mod.registerTools(server, call);
}

// OpenAPI スペックを起動時に取得してキャッシュ（失敗してもサーバは起動する。
// その場合 list_capabilities がエラーメッセージを返すだけ）。
initOpenApi(API_URL);

const transport = new StdioServerTransport();
await server.connect(transport);
console.error('[brain-pro-mcp] connected via stdio. API:', API_URL);
