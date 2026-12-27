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
