import assert from 'node:assert/strict';
import test from 'node:test';
import { z } from 'zod';
import { registerTools as registerFlows } from './flows.mjs';
import { registerTools as registerTasks } from './tasks.mjs';

function setup(register) {
  const tools = new Map();
  const calls = [];
  const server = {
    tool(name, description, schema, handler) {
      assert.ok(!tools.has(name), `ツール名が重複: ${name}`);
      tools.set(name, { description, schema: z.object(schema), handler });
    },
  };
  register(server, async (...args) => {
    calls.push(args);
    return { ok: true };
  });
  // 実際の MCP サーバと同じく、スキーマを通してからハンドラへ渡す。
  const run = (name, args) => tools.get(name).handler(tools.get(name).schema.parse(args));
  return { tools, calls, run };
}

test('フローを座標なしで一括作成できる', async () => {
  const { calls, run } = setup(registerFlows);
  const body = {
    nodes: [
      { key: 's', label: '開始', type: 'START', roleName: '営業' },
      { key: 'a', label: '受注入力', roleName: '営業', screens: [{ slug: '/orders/new', label: '受注登録' }] },
    ],
    edges: [{ from: 's', to: 'a' }],
  };
  await run('flow_graph_create', { flowId: 'f1', ...body });
  assert.deepEqual(calls, [['POST', '/business-flows/f1/graph', { body }]]);
});

test('ノードは座標を省略でき、存在しない種別は送る前に弾く', async () => {
  const { calls, run, tools } = setup(registerFlows);
  await run('flow_node_create', { flowId: 'f1', label: '確認', type: 'DECISION' });
  assert.deepEqual(calls[0], [
    'POST',
    '/business-flows/f1/nodes',
    { body: { label: '確認', type: 'DECISION' } },
  ]);
  const parsed = tools.get('flow_node_create').schema.safeParse({ flowId: 'f1', label: 'x', type: 'task' });
  assert.equal(parsed.success, false);
});

test('矢印の反転・接続辺の自動化・画面の紐づけ・検査・整列', async () => {
  const { calls, run } = setup(registerFlows);
  await run('flow_edge_update', {
    flowId: 'f1', edgeId: 'e1', sourceNodeId: 'b', targetNodeId: 'a', sourceHandle: null,
  });
  await run('flow_node_screens_set', { flowId: 'f1', nodeId: 'n1', screens: [] });
  await run('flow_check', { flowId: 'f1' });
  await run('flow_auto_layout', { flowId: 'f1' });
  assert.deepEqual(calls, [
    ['PATCH', '/business-flows/f1/edges/e1', {
      body: { sourceNodeId: 'b', targetNodeId: 'a', sourceHandle: null },
    }],
    ['PUT', '/business-flows/f1/nodes/n1/screens', { body: { screens: [] } }],
    ['GET', '/business-flows/f1/check'],
    ['POST', '/business-flows/f1/auto-layout'],
  ]);
});

test('タスクにエピック・スプリント・ストーリーポイントを指定できる', async () => {
  const { calls, run } = setup(registerTasks);
  await run('task_create', {
    projectId: 'p1', title: '受注を登録できる', issueType: 'STORY', epicId: 'epic1', sprint: 'Sprint 1', storyPoints: 5,
  });
  await run('task_update', { id: 't1', epicId: null, sprint: null });
  await run('task_bulk_update', { projectId: 'p1', updates: [{ id: 't1', sprint: 'Sprint 2' }] });
  assert.deepEqual(calls, [
    ['POST', '/projects/p1/tasks', {
      body: { title: '受注を登録できる', issueType: 'STORY', epicId: 'epic1', sprint: 'Sprint 1', storyPoints: 5 },
    }],
    ['PUT', '/tasks/t1', { body: { epicId: null, sprint: null } }],
    ['PUT', '/projects/p1/tasks/bulk', { body: { updates: [{ id: 't1', sprint: 'Sprint 2' }] } }],
  ]);
});

test('会議から日程つきのタスクの案を出し、自分で決めた日付も確かめられる', async () => {
  const { calls, run } = setup(registerTasks);
  await run('task_suggest_from_meeting', { projectId: 'p1', meetingOccurrenceId: 'm1', focus: '年内は動けない' });
  await run('task_dates_check', { projectId: 'p1', tasks: [{ dueDate: '2027-01-11', milestone: '要件の確定' }] });
  assert.deepEqual(calls, [
    ['POST', '/projects/p1/tasks/suggest-from-meeting', { body: { meetingOccurrenceId: 'm1', focus: '年内は動けない' } }],
    ['POST', '/projects/p1/tasks/check-dates', { body: { tasks: [{ dueDate: '2027-01-11', milestone: '要件の確定' }] } }],
  ]);
});

test('GAP から、日程つきのタスクの案を出す', async () => {
  const { calls, run } = setup(registerTasks);
  const gaps = [{ gapItemId: 'g1' }, { businessArea: '体制', gapDescription: '3人足りない' }];
  await run('task_suggest_from_gaps', { projectId: 'p1', gaps, focus: '年内は動けない' });
  assert.deepEqual(calls, [['POST', '/projects/p1/tasks/suggest-from-gaps', { body: { gaps, focus: '年内は動けない' } }]]);
  assert.throws(() => setup(registerTasks).run('task_suggest_from_gaps', { projectId: 'p1', gaps: [] }));
});

test('届いた会議から自動で作られたタスク候補を、読んで、確認済みにできる', async () => {
  const { calls, run } = setup(registerTasks);
  await run('meeting_task_draft_list', { projectId: 'p1' });
  await run('meeting_task_draft_get', { projectId: 'p1', meetingOccurrenceId: 'm1' });
  await run('meeting_task_draft_finish', { projectId: 'p1', meetingOccurrenceId: 'm1' });
  await run('meeting_task_draft_finish', { projectId: 'p1', meetingOccurrenceId: 'm1', done: false });
  assert.deepEqual(calls, [
    ['GET', '/projects/p1/meeting-task-drafts'],
    ['GET', '/projects/p1/meeting-task-drafts/m1'],
    ['PATCH', '/projects/p1/meeting-task-drafts/m1', { body: { done: true } }],
    ['PATCH', '/projects/p1/meeting-task-drafts/m1', { body: { done: false } }],
  ]);
});

test('依存タイプ・ラグの指定と、依存の削除・ベースライン', async () => {
  const { calls, run } = setup(registerTasks);
  await run('task_dependency_add', { id: 'b', predecessorId: 'a', type: 'SS', lagDays: -1 });
  await run('task_dependency_remove', { dependencyId: 'd1' });
  await run('task_baseline_set', { projectId: 'p1' });
  assert.deepEqual(calls, [
    ['POST', '/tasks/b/dependencies', { body: { predecessorId: 'a', type: 'SS', lagDays: -1 } }],
    ['DELETE', '/tasks/dependencies/d1'],
    ['POST', '/projects/p1/tasks/baseline', { body: {} }],
  ]);
});
