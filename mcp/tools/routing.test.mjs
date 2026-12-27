/** 引数によって送り先や本文の形が変わるツールの確認。 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { only, run } from '../lib/test-tools.mjs';
import * as aiSettings from './ai_settings.mjs';
import * as catalog from './catalog.mjs';
import * as dfd from './data_objects_dfd.mjs';
import * as entityJson from './entity_json.mjs';
import * as flows from './flows.mjs';
import * as issuesGaps from './issues_gaps.mjs';
import * as jobs from './jobs.mjs';
import * as knowledge from './knowledge.mjs';
import * as meetingDocuments from './meeting_documents.mjs';
import * as pm from './pm.mjs';
import * as tasks from './tasks.mjs';
import * as tobeRequirements from './tobe_requirements.mjs';

test('AI設定: キー省略で一覧、更新は渡した項目だけを送る', async () => {
  assert.deepEqual(await only(aiSettings, 'ai_prompt_get', { projectId: 'p1' }), [
    'GET', '/projects/p1/prompts', { query: { usage: 1 } },
  ]);
  assert.deepEqual(await only(aiSettings, 'ai_prompt_get', { projectId: 'p1', key: 'rag' }), [
    'GET', '/projects/p1/prompts/rag',
  ]);
  assert.deepEqual(await only(aiSettings, 'ai_prompt_update', { projectId: 'p1', key: 'rag', model: 'claude-haiku-5-5' }), [
    'PUT', '/projects/p1/prompts/rag', { body: { model: 'claude-haiku-5-5' } },
  ]);
});

test('AI設定: 会社の標準は会社IDで読み書きする', async () => {
  assert.deepEqual(await only(aiSettings, 'ai_standard_get', { organizationId: 'o1' }), ['GET', '/organizations/o1/prompts']);
  assert.deepEqual(await only(aiSettings, 'ai_standard_get', { organizationId: 'o1', key: 'rag' }), [
    'GET', '/organizations/o1/prompts/rag',
  ]);
  assert.deepEqual(
    await only(aiSettings, 'ai_standard_update', { organizationId: 'o1', key: 'rag', model: 'claude-opus-5-6', note: '品質' }),
    ['PUT', '/organizations/o1/prompts/rag', { body: { model: 'claude-opus-5-6', note: '品質' } }],
  );
  assert.deepEqual(await only(aiSettings, 'ai_standard_reset', { organizationId: 'o1', key: 'rag' }), [
    'POST', '/organizations/o1/prompts/rag/reset',
  ]);
});

test('会議: 本文の取得とタブの更新、議事録の作成', async () => {
  assert.deepEqual(await only(meetingDocuments, 'meeting_document_fetch', { id: 'd1' }), [
    'POST', '/meeting-documents/d1/fetch',
  ]);
  assert.deepEqual(
    await only(meetingDocuments, 'google_url_check', { projectId: 'p1', url: 'https://docs.google.com/document/d/x' }),
    ['POST', '/projects/p1/google-check', { body: { url: 'https://docs.google.com/document/d/x' } }],
  );
  assert.deepEqual(await only(meetingDocuments, 'meeting_document_fetch', { id: 'd1', target: 'TABS' }), [
    'POST', '/meeting-documents/d1/google-tabs',
  ]);
  assert.deepEqual(
    await only(meetingDocuments, 'meeting_occurrence_create', { projectId: 'p1', title: '第3回定例', meetingId: 'm1', transcript: '[00:01] 話' }),
    ['POST', '/projects/p1/meeting-occurrences', { body: { title: '第3回定例', meetingId: 'm1', transcript: '[00:01] 話' } }],
  );
});

test('ナレッジグラフ: まだつながっていない文書の一覧と、読み取った内容の書き込み', async () => {
  assert.deepEqual(await only(knowledge, 'knowledge_graph_pending', { projectId: 'p1' }), ['GET', '/projects/p1/knowledge/graph/pending']);
  const found = { tags: ['見積'], entities: [{ label: '基幹システム', kind: 'SYSTEM' }], relations: [{ from: '見積', to: '基幹システム', label: '値を渡す' }] };
  assert.deepEqual(await only(knowledge, 'knowledge_graph_write', { documentId: 'd1', ...found }), [
    'PUT', '/knowledge-documents/d1/graph', { body: found },
  ]);
});

test('会議の資料: ファイルと開催回', async () => {
  assert.deepEqual(
    await only(meetingDocuments, 'meeting_document_create', {
      projectId: 'p1', meetingId: 'm1', kind: 'FILE', attachmentId: 'a1', occurrenceId: 'o1',
    }),
    ['POST', '/projects/p1/meeting-documents', { body: { meetingId: 'm1', kind: 'FILE', attachmentId: 'a1', occurrenceId: 'o1' } }],
  );
  assert.deepEqual(await only(meetingDocuments, 'meeting_document_update', { id: 'd1', occurrenceId: null }), [
    'PATCH', '/meeting-documents/d1', { body: { occurrenceId: null } },
  ]);
});

test('DFD: 図の一覧・追加・取得・変更・削除', async () => {
  assert.deepEqual(await only(dfd, 'dfd_diagram_list', { projectId: 'p1' }), ['GET', '/projects/p1/dfd-diagrams']);
  assert.deepEqual(await only(dfd, 'dfd_diagram_create', { projectId: 'p1', title: '出荷まわり', copyFromId: 'd1' }), [
    'POST', '/projects/p1/dfd-diagrams', { body: { title: '出荷まわり', copyFromId: 'd1' } },
  ]);
  assert.deepEqual(await only(dfd, 'dfd_diagram_get', { diagramId: 'd1' }), ['GET', '/dfd-diagrams/d1']);
  assert.deepEqual(await only(dfd, 'dfd_diagram_update', { diagramId: 'd1', order: 2 }), [
    'PATCH', '/dfd-diagrams/d1', { body: { order: 2 } },
  ]);
  assert.deepEqual(await only(dfd, 'dfd_diagram_delete', { diagramId: 'd1' }), ['DELETE', '/dfd-diagrams/d1']);
});

test('DFD の JSON: 図のID・フロー・プロジェクトのどれか1つで選ぶ', async () => {
  assert.deepEqual(await only(entityJson, 'dfd_get_json', { diagramId: 'd1' }), ['GET', '/dfd-diagrams/d1/json']);
  assert.deepEqual(await only(entityJson, 'dfd_get_json', { flowId: 'f1' }), ['GET', '/business-flows/f1/dfd/json']);
  assert.deepEqual(await only(entityJson, 'dfd_replace_json', { diagramId: 'd1', bundle: { version: 1 } }), [
    'PUT', '/dfd-diagrams/d1/json', { body: { version: 1 } },
  ]);
  const { calls, text } = await run(entityJson, 'dfd_replace_json', { diagramId: 'd1', projectId: 'p1', bundle: {} });
  assert.deepEqual(calls, []);
  assert.match(text, /どれか1つ/);
});

test('GAP: 解決と再オープン、分析表の種類ごとの列', async () => {
  assert.deepEqual(await only(issuesGaps, 'gap_status_set', { id: 'g1', status: 'RESOLVED' }), [
    'POST', '/gap-items/g1/resolve',
  ]);
  assert.deepEqual(await only(issuesGaps, 'gap_status_set', { id: 'g1', status: 'OPEN' }), [
    'POST', '/gap-items/g1/reopen',
  ]);
  assert.deepEqual(await only(issuesGaps, 'gap_analysis_get', { projectId: 'p1', kind: 'PARETO' }), [
    'GET', '/projects/p1/analysis-pareto',
  ]);
  assert.deepEqual(
    await only(issuesGaps, 'gap_analysis_replace', { projectId: 'p1', kind: 'LEAK', rows: [{ stage: '受注', passCount: '10' }] }),
    ['PUT', '/projects/p1/analysis-leak', { body: { rows: [{ stage: '受注', passCount: '10' }] } }],
  );
});

test('イシューツリー: ノードをまとめて追加する', async () => {
  const nodes = [{ label: '在庫が合わない' }, { parentIndex: 0, label: '入力漏れ', kind: 'CAUSE' }];
  assert.deepEqual(await only(issuesGaps, 'issue_tree_import_nodes', { treeId: 't1', nodes }), [
    'POST', '/issue-trees/t1/import', { body: { nodes } },
  ]);
});

test('イシューツリー: 2本を1本にまとめる。原因のノードに打ち手の候補も頼める', async () => {
  assert.deepEqual(await only(issuesGaps, 'issue_tree_merge', { treeId: 't1', sourceTreeId: 't2', dryRun: true }), [
    'POST', '/issue-trees/t1/merge', { body: { sourceTreeId: 't2', dryRun: true } },
  ]);
  assert.deepEqual(await only(issuesGaps, 'issue_node_suggest', { treeId: 't1', nodeId: 'n1', kind: 'COUNTERMEASURE' }), [
    'POST', '/issue-trees/t1/nodes/n1/ai-suggest', { body: { kind: 'COUNTERMEASURE' } },
  ]);
});

test('要求: 紐付けの解除は種類で送り先が変わる', async () => {
  assert.deepEqual(await only(tobeRequirements, 'requirement_unlink', { id: 'r1', kind: 'CRUD', mappingId: 'm1' }), [
    'DELETE', '/requirements/r1/link-crud/m1',
  ]);
  assert.deepEqual(await only(tobeRequirements, 'requirement_unlink', { id: 'r1', kind: 'FLOW', mappingId: 'm1' }), [
    'DELETE', '/requirements/r1/link-flow/m1',
  ]);
});

test('タスク: CSVの取り込み元で送り先が変わる', async () => {
  assert.deepEqual(await only(tasks, 'task_import_csv', { projectId: 'p1', source: 'JIRA', csv: 'a,b' }), [
    'POST', '/projects/p1/tasks/import-jira', { body: { csv: 'a,b' } },
  ]);
});

test('フロー: 付随情報の取得、Mermaidまたは説明文からの取り込み', async () => {
  for (const [kind, path] of [
    ['DEFINITION', 'definition'], ['CRUOA', 'cruoa'], ['IO_SUMMARY', 'io-summary'],
    ['CRUD_MAPPINGS', 'crud-mappings'], ['MERMAID', 'mermaid'], ['SNAPSHOTS', 'snapshots'],
  ]) {
    const [method, called] = await only(flows, 'flow_info_get', { flowId: 'f1', kind });
    assert.deepEqual([method, called], ['GET', `/business-flows/f1/${path}`]);
  }
  assert.deepEqual(await only(flows, 'flow_mermaid_import', { id: 'f1', description: '受注を登録する', flowKind: 'ASIS' }), [
    'POST', '/business-flows/f1/import-mermaid', { body: { description: '受注を登録する', flowKind: 'ASIS' } },
  ]);
});

test('カタログ: CRUD込みの一覧と、対象ごとの権限', async () => {
  assert.deepEqual(await only(catalog, 'table_list', { projectId: 'p1' }), ['GET', '/tables/project/p1', { query: undefined }]);
  assert.deepEqual(await only(catalog, 'table_list', { projectId: 'p1', includeColumns: true }), [
    'GET', '/tables/project/p1', { query: { include: 'columns' } },
  ]);
  assert.deepEqual(await only(catalog, 'role_permission_set', { target: 'API', targetId: 'a1', roleId: 'r1', allowed: true }), [
    'PUT', '/api-endpoints/a1/roles/r1', { body: { allowed: true } },
  ]);
  assert.deepEqual(
    await only(catalog, 'role_permission_set', { target: 'STATUS', targetId: 's1', roleId: 'r1', operations: ['C', '承認'] }),
    ['PUT', '/statuses/s1/roles/r1', { body: { operations: ['C', '承認'] } }],
  );
  const { calls, result } = await run(catalog, 'role_permission_set', { target: 'STATUS', targetId: 's1', roleId: 'r1' });
  assert.deepEqual(calls, []);
  assert.match(result.content[0].text, /operations/);
});

test('ナレッジ: 取り込みの再開・中止、ライブラリの絞り込み', async () => {
  assert.deepEqual(await only(knowledge, 'knowledge_batch_control', { batchId: 'b1', action: 'RESUME' }), [
    'POST', '/ingestion-batches/b1/resume',
  ]);
  assert.deepEqual(await only(knowledge, 'knowledge_library_search', { projectId: 'p1', itemTypes: ['RAG', 'CHAT'], limit: 5 }), [
    'GET', '/projects/p1/knowledge-library/search', { query: { itemTypes: 'RAG,CHAT', limit: 5 } },
  ]);
});

test('フロー: 一覧の見方と、工程ごとの情報', async () => {
  assert.deepEqual(await only(flows, 'flow_list', { projectId: 'p1' }), ['GET', '/business-flows/project/p1/all']);
  assert.deepEqual(await only(flows, 'flow_list', { projectId: 'p1', view: 'ROOT' }), ['GET', '/business-flows/project/p1']);
  assert.deepEqual(await only(flows, 'flow_list', { projectId: 'p1', view: 'TREE' }), ['GET', '/business-flows/project/p1/tree']);
  assert.deepEqual(await only(flows, 'flow_info_get', { flowId: 'f1', kind: 'NODE_IO', nodeId: 'n1' }), [
    'GET', '/business-flows/f1/nodes/n1/information-links',
  ]);
  assert.deepEqual(await only(flows, 'flow_info_get', { flowId: 'f1', kind: 'CRUD_MAPPINGS', nodeId: 'n1' }), [
    'GET', '/business-flows/f1/nodes/n1/crud-mappings',
  ]);
  for (const args of [{ kind: 'NODE_IO' }, { kind: 'CRUOA', nodeId: 'n1' }]) {
    const { calls, result, text } = await run(flows, 'flow_info_get', { flowId: 'f1', ...args });
    assert.deepEqual(calls, []);
    assert.equal(result.isError, true);
    assert.match(text, /nodeId/);
  }
});

test('カタログ: カラムを指定すると、そのカラムの CRUD を返す', async () => {
  assert.deepEqual(await only(catalog, 'table_get', { id: 't1' }), ['GET', '/tables/t1']);
  assert.deepEqual(await only(catalog, 'table_get', { id: 't1', columnId: 'c1' }), ['GET', '/tables/t1/columns/c1/crud-mappings']);
});

test('AI の提案と自動作成', async () => {
  assert.deepEqual(
    await only(issuesGaps, 'issue_node_suggest', { treeId: 't1', nodeId: 'n1', context: '直近3か月', ideationLenses: ['代用できないか'] }),
    ['POST', '/issue-trees/t1/nodes/n1/ai-suggest', { body: { context: '直近3か月', ideationLenses: ['代用できないか'] } }],
  );
  assert.deepEqual(
    await only(pm, 'kpi_generate', { projectId: 'p1', category: 'BUSINESS', informationTypeIds: ['i1'], count: 3 }),
    ['POST', '/projects/p1/kpis/generate', { body: { category: 'BUSINESS', informationTypeIds: ['i1'], count: 3 } }],
  );
});

test('ジョブ: 試行の記録つきの一覧は、送った中身と内部の情報を返さない', async () => {
  assert.deepEqual(await only(jobs, 'ai_jobs_list', { projectId: 'p1', limit: 5 }), ['GET', '/projects/p1/jobs', { query: { limit: 5 } }]);
  const { calls, text } = await run(jobs, 'ai_jobs_list', { projectId: 'p1', status: 'FAILED', limit: 5 }, async () => [
    {
      id: 'j1',
      status: 'FAILED',
      payload: { url: 'https://secret.example/hook' },
      error: '送れませんでした\nError: 送れませんでした\n    at run (/app/x.ts:1)',
      attemptRecords: [{ attemptNo: 1, error: '時間切れ\n    at y (/app/y.ts:2)' }],
    },
  ]);
  assert.deepEqual(calls, [['GET', '/projects/p1/batch-jobs', { query: { status: 'FAILED', limit: 5 } }]]);
  assert.deepEqual(JSON.parse(text), [
    { id: 'j1', status: 'FAILED', error: '送れませんでした', attemptRecords: [{ attemptNo: 1, error: '時間切れ' }] },
  ]);
});
