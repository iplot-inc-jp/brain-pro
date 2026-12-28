import assert from 'node:assert/strict';
import test from 'node:test';
import { run } from '../lib/test-tools.mjs';
import * as history from './operation_history.mjs';

const view = { operations: [{ id: 'o1', label: '「見積」を追加' }], undo: { id: 'o1', label: '「見積」を追加' }, redo: null };
const respond = async (method) => (method === 'GET' ? view : { restored: { direction: 'undo', label: 'x', count: 1, kept: 0 }, ...view });

test('画面の範囲を指定して、操作履歴を見る', async () => {
  const { calls, text } = await run(history, 'operation_history_list', { projectId: 'p1', on: 'FLOW:f1,TASK' }, respond);
  assert.deepEqual(calls, [['GET', '/projects/p1/operation-history', { query: { on: 'FLOW:f1,TASK' } }]]);
  assert.deepEqual(JSON.parse(text), view);
});

test('1つ戻す・やり直す・選んだ時点まで戻す', async () => {
  for (const [args, path, body] of [
    [{ action: 'UNDO' }, 'undo', { on: 'TASK' }],
    [{ action: 'REDO' }, 'redo', { on: 'TASK' }],
    [{ action: 'GO_TO', operationId: 'o1' }, 'go-to', { on: 'TASK', operationId: 'o1' }],
    [{ action: 'GO_TO', operationId: null }, 'go-to', { on: 'TASK', operationId: null }],
  ]) {
    const { calls } = await run(history, 'operation_history_restore', { projectId: 'p1', on: 'TASK', ...args }, respond);
    assert.deepEqual(calls, [['POST', `/projects/p1/operation-history/${path}`, { body }]]);
  }
});

test('GO_TO で戻す先が無いときは、何も変えない', async () => {
  const { calls, result } = await run(history, 'operation_history_restore', { projectId: 'p1', on: 'TASK', action: 'GO_TO' }, respond);
  assert.equal(result.isError, true);
  assert.deepEqual(calls, []);
});

test('削除済みの項目を、種類と課題ツリーで絞って見る', async () => {
  const items = { items: [{ model: 'risk', id: 'r1', name: '担当が辞める', status: '2026-12-20に人が削除', byPerson: true }] };
  const all = await run(history, 'deleted_item_list', { projectId: 'p1' }, async () => items);
  assert.deepEqual(all.calls, [['GET', '/projects/p1/deleted-items', { query: {} }]]);
  assert.deepEqual(JSON.parse(all.text), items);
  const some = await run(history, 'deleted_item_list', { projectId: 'p1', models: ['issueNode', 'task'], treeId: 't1' }, async () => items);
  assert.deepEqual(some.calls, [['GET', '/projects/p1/deleted-items', { query: { model: 'issueNode,task', treeId: 't1' } }]]);
});

test('削除済みの項目を復元する', async () => {
  const { calls } = await run(history, 'deleted_item_restore', { projectId: 'p1', model: 'risk', id: 'r1' }, async () => ({ restored: {} }));
  assert.deepEqual(calls, [['POST', '/projects/p1/deleted-items/restore', { body: { model: 'risk', id: 'r1' } }]]);
});
