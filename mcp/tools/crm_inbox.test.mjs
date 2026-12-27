import assert from 'node:assert/strict';
import test from 'node:test';
import { only, run } from '../lib/test-tools.mjs';
import * as crm from './crm_inbox.mjs';

const base = '/organizations/o1/crm-inbox';
const settled = (over) => ({ projectId: 'p1', changed: 1, unfinished: 0, failed: 0, kept: [], ...over });

test('一覧・中身・割り当て・既定・取り込まない・受け口の送り先', async () => {
  assert.deepEqual(await only(crm, 'crm_inbox_list', { organizationId: 'o1', state: 'all', q: '架空', limit: 20, offset: 40 }), [
    'GET', base, { query: { state: 'all', q: '架空', limit: 20, offset: 40 } },
  ]);
  assert.deepEqual(await only(crm, 'crm_inbox_list', { organizationId: 'o1', companyId: 'c1', dealId: 'none' }), [
    'GET', base, { query: { companyId: 'c1', dealId: 'none' } },
  ]);
  assert.deepEqual(await only(crm, 'crm_inbox_tree', { organizationId: 'o1', state: 'all', q: '#345' }), ['GET', `${base}/tree`, { query: { state: 'all', q: '#345' } }]);
  assert.deepEqual(await only(crm, 'crm_inbox_preview', { organizationId: 'o1', threadId: 't1' }), ['GET', `${base}/threads/t1`]);
  assert.deepEqual(await only(crm, 'crm_inbox_assign', { organizationId: 'o1', threadIds: ['t1', 't2'], projectId: 'p1' }), [
    'POST', `${base}/assign`, { body: { threadIds: ['t1', 't2'], projectId: 'p1' } },
  ]);
  assert.deepEqual(await only(crm, 'crm_inbox_assign', { organizationId: 'o1', threadIds: ['t1'], projectId: null }), [
    'POST', `${base}/assign`, { body: { threadIds: ['t1'], projectId: null } },
  ]);
  assert.deepEqual(await only(crm, 'crm_company_default_set', { organizationId: 'o1', companyId: 'c1', projectId: 'p1' }), [
    'PUT', `${base}/companies/c1`, { body: { projectId: 'p1' } },
  ]);
  assert.deepEqual(await only(crm, 'crm_deal_project_set', { organizationId: 'o1', dealId: 'd1', projectId: null }), [
    'PUT', `${base}/deals/d1`, { body: { projectId: null } },
  ]);
  assert.deepEqual(await only(crm, 'crm_inbox_ignore', { organizationId: 'o1', threadIds: ['t1'], ignored: true }), [
    'POST', `${base}/ignore`, { body: { threadIds: ['t1'], ignored: true } },
  ]);
  assert.deepEqual(await only(crm, 'crm_connection', { organizationId: 'o1' }), ['GET', '/organizations/o1/crm-connection']);
  for (const [action, active] of [['PAUSE', false], ['RESTART', true]]) {
    assert.deepEqual(await only(crm, 'crm_connection', { organizationId: 'o1', action }), [
      'PATCH', '/organizations/o1/crm-connection', { body: { active } },
    ]);
  }
});

test('プロジェクトの側から、お客様・案件を見る・探す・入れる・外す・過去の分を頼む', async () => {
  const project = '/projects/p1/crm';
  assert.deepEqual(await only(crm, 'project_crm', { projectId: 'p1' }), ['GET', project]);
  assert.deepEqual(await only(crm, 'project_crm_search', { projectId: 'p1', q: '架空' }), ['GET', `${project}/candidates`, { query: { q: '架空' } }]);
  const link = { kind: 'deal', externalId: '345', name: '新SFA' };
  const { calls, text } = await run(crm, 'project_crm_link', { projectId: 'p1', ...link }, async (method, path) =>
    path.endsWith('/past') ? { projectId: 'p1', queued: 7 } : { projectId: 'p1', id: 'd1', changed: 2, unfinished: path.endsWith('/resume') ? 0 : 1, kept: [] });
  assert.deepEqual(calls, [
    ['POST', `${project}/links`, { body: link }],
    ['POST', `${project}/resume`],
    ['POST', `${project}/links/deal/d1/past`],
  ]);
  assert.equal(JSON.parse(text).past.queued, 7);
  assert.deepEqual(await only(crm, 'project_crm_unlink', { projectId: 'p1', kind: 'customer', id: 'c1' }), ['DELETE', `${project}/links/customer/c1`]);
});

test('過去の分を頼めなくても、入れたことは返す', async () => {
  const { text } = await run(crm, 'project_crm_link', { projectId: 'p1', kind: 'deal', externalId: '345', name: '新SFA' }, async (method, path) => {
    if (path.endsWith('/past')) throw new Error('送る顧客に入っていません');
    return { projectId: 'p1', id: 'd1', changed: 2, unfinished: 0, kept: [] };
  });
  assert.deepEqual(JSON.parse(text).past, { error: '送る顧客に入っていません' });
  assert.equal(JSON.parse(text).changed, 2);
});

test('写し終わるまで続きを呼び、元に残した会議はまとめて返す', async () => {
  const answers = [
    settled({ changed: 3, unfinished: 2, kept: [{ threadId: 'a' }] }),
    settled({ projectId: null, unfinished: 1, kept: [{ threadId: 'b' }] }),
    settled({ projectId: null }),
  ];
  const { calls, text } = await run(crm, 'crm_inbox_assign', { organizationId: 'o1', threadIds: ['a', 'b', 'c'], projectId: 'p1' }, async () => answers.shift());
  assert.deepEqual(calls.map(([method, path]) => `${method} ${path}`), [`POST ${base}/assign`, `POST ${base}/resume`, `POST ${base}/resume`]);
  assert.deepEqual(JSON.parse(text), { projectId: 'p1', changed: 3, unfinished: 0, failed: 0, kept: [{ threadId: 'a' }, { threadId: 'b' }] });
});

test('続きを呼んでも減らないときは、残りの件数を返して止まる', async () => {
  const { calls, text } = await run(crm, 'crm_inbox_ignore', { organizationId: 'o1', threadIds: ['a'], ignored: false }, async () => settled({ unfinished: 1, failed: 1 }));
  assert.equal(calls.length, 2);
  assert.equal(JSON.parse(text).unfinished, 1);
});

test('鍵が返る操作は道具にせず、画面で行うと書いてある', () => {
  const tools = [];
  crm.registerTools({ tool: (name, description) => tools.push([name, description]) }, async () => {});
  assert.match(tools.find(([name]) => name === 'crm_connection')[1], /画面/);
});
