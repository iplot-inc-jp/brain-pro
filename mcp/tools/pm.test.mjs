import assert from 'node:assert/strict';
import test from 'node:test';
import { z } from 'zod';
import { registerTools } from './pm.mjs';

function setup() {
  const tools = new Map();
  const calls = [];
  const server = {
    tool: (name, _description, schema, handler) => tools.set(name, { schema: z.object(schema), handler }),
  };
  registerTools(server, async (...args) => calls.push(args));
  // 実際の MCP サーバと同じく、スキーマを通してからハンドラへ渡す。
  const run = (name, args) => tools.get(name).handler(tools.get(name).schema.parse(args));
  return { calls, run };
}

test('背景・目的のまとめと小項目は、リストの行で書ける', async () => {
  const { calls, run } = setup();
  const body = {
    background: null,
    details: {
      lists: {
        backgroundSummary: [{ topic: '業務', item: '注文を手で写している' }],
        trigger: [{ timing: '2026/04', item: '調査を始めた' }],
        problem: [{ id: 'p1', note: '直すのに月20時間' }, { id: 'p2', deleted: true }],
      },
    },
  };
  await run('charter_upsert', { projectId: 'p1', ...body });
  assert.deepEqual(calls, [['PUT', '/projects/p1/charter', { body }]]);
  assert.throws(() => setup().run('charter_upsert', { projectId: 'p1', details: { lists: { memo: [{ item: 'x' }] } } }));
});

test('背景・目的の表の候補は、候補を返す API を呼ぶだけで保存しない', async () => {
  const { calls, run } = setup();
  await run('charter_suggest', { projectId: 'p1', target: 'resources', focus: '人を中心に' });
  assert.deepEqual(calls, [['POST', '/projects/p1/charter/suggest', { body: { target: 'resources', focus: '人を中心に' } }]]);
  assert.throws(() => setup().run('charter_suggest', { projectId: 'p1', target: 'memo' }));
});
