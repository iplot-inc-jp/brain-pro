import { firstValueFrom, of } from 'rxjs';
import { ChangeLogInterceptor, resolveEntity } from './change-log.interceptor';

const id = '551e1e80-15b2-4fa5-a536-1f11a1051c55';

describe('resolveEntity（変更履歴の対象）', () => {
  it.each([
    [['tasks', id, 'comments'], 'comments'],
    [['projects', id, 'page-screenshots', 'link'], 'page-screenshots'],
    [['gap-items', id, 'resolve'], 'gap-items'],
    [['roles', 'project', id, 'order'], 'roles'],
    [['tables', 'import', 'csv'], 'tables'],
    [['projects', id, 'import'], 'projects'],
    [['business-flows', id, 'restore'], 'restore'],
    // ナレッジ系の id は cuid
    [['knowledge-nodes', 'cmjk3x9ab0001qwertyuiop12', 'merge'], 'knowledge-nodes'],
    [['knowledge-documents', 'cmjk3x9ab0001qwertyuiop12'], 'knowledge-documents'],
  ])('%j → %s', (segments, expected) => {
    expect(resolveEntity(segments)).toBe(expected);
  });
});

describe('ChangeLogInterceptor が残す内容', () => {
  /** 1回の書き込みで変更履歴に残る行（残さないときは null）。 */
  async function logged(method: string, path: string, body: object, answer: object = {}): Promise<any> {
    const create = jest.fn(async (_args: { data: Record<string, unknown> }) => ({}));
    const context = {
      getType: () => 'http',
      switchToHttp: () => ({
        getRequest: () => ({ method, originalUrl: path, body, user: { id: 'u1' } }),
        getResponse: () => null,
      }),
    };
    await firstValueFrom(
      new ChangeLogInterceptor({ changeLog: { create } } as never).intercept(context as never, { handle: () => of(answer) }),
    );
    await new Promise((resolve) => setImmediate(resolve));
    return create.mock.calls[0]?.[0].data ?? null;
  }
  const SECRET = '-----BEGIN PRIVATE KEY-----\nMIIsecret\n-----END PRIVATE KEY-----\n';
  const keyJson = JSON.stringify({ type: 'service_account', private_key: SECRET });
  const route = `/api/organizations/${id}/google-service-account`;

  it('Google のサービスアカウントの鍵は残さない（登録した事実だけ残す）', async () => {
    const row = await logged('PUT', route, { keyJson });
    expect(row).toMatchObject({ method: 'PUT', entity: 'google-service-account' });
    expect(JSON.stringify(row)).not.toContain('MIIsecret');
    expect(row.body).toBe('{"keyJson":"[REDACTED]"}');
  });

  it('項目名を間違えて送られた鍵も残さない（400 になる要求も履歴には残るため）', async () => {
    for (const body of [{ json: keyJson }, { title: keyJson }, { a: [{ b: SECRET }] }]) {
      expect(JSON.stringify(await logged('PUT', route, body))).not.toContain('MIIsecret');
    }
  });

  it('操作を戻したこと・やり直したことを、何を戻したか分かる形で残す', async () => {
    const at = `/api/projects/${id}/operation-history`;
    const answer = (direction: string, count = 1) => ({ operations: [], restored: { direction, label: '「見積」を移動', count, kept: 0 } });
    expect(await logged('POST', `${at}/undo`, { on: 'DFD' }, answer('undo'))).toMatchObject({ entity: 'operation-history', action: 'UPDATE', summary: '「見積」を移動 を戻す' });
    expect(await logged('POST', `${at}/redo`, { on: 'DFD' }, answer('redo'))).toMatchObject({ summary: '「見積」を移動 をやり直す' });
    expect(await logged('POST', `${at}/go-to`, { on: 'DFD' }, answer('undo', 3))).toMatchObject({ entity: 'operation-history', summary: '3回分の操作を戻す' });
    expect(await logged('POST', `${at}/undo`, { on: 'DFD' }, { operations: [], restored: null })).toBeNull();
  });

  it('Google の URL を読めるか確かめるだけの操作は残さない', async () => {
    expect(await logged('POST', `/api/projects/${id}/google-check`, { url: 'https://docs.google.com/' })).toBeNull();
  });

  it('案を出すだけ・日付を見比べるだけの操作は残さない（何も変えない）', async () => {
    for (const path of ['charter/suggest', 'risks/suggest', 'tasks/suggest-from-meeting', 'tasks/suggest-from-gaps', 'tasks/check-dates']) {
      expect(await logged('POST', `/api/projects/${id}/${path}`, { focus: '年内' })).toBeNull();
    }
    expect(await logged('POST', `/api/projects/${id}/tasks`, { title: '調べる' })).not.toBeNull();
  });
});

describe('CRM受信箱の変更履歴', () => {
  it('公開の受け口は記録しない（URL の鍵と、届いた会話が履歴に残ってしまう）', async () => {
    const create = jest.fn();
    const context = {
      getType: () => 'http',
      switchToHttp: () => ({
        getRequest: () => ({ method: 'POST', originalUrl: '/api/webhooks/crm/secret-token', body: { data: { text: '会話' } } }),
        getResponse: () => null,
      }),
    };
    await firstValueFrom(
      new ChangeLogInterceptor({ changeLog: { create } } as never).intercept(context as never, { handle: () => of({}) }),
    );
    await new Promise((resolve) => setImmediate(resolve));
    expect(create).not.toHaveBeenCalled();
  });

  it.each([
    [['organizations', id, 'crm-inbox', 'assign'], 'crm-inbox'],
    [['organizations', id, 'crm-inbox', 'ignore'], 'crm-inbox'],
    [['organizations', id, 'crm-inbox', 'companies', id], 'crm-inbox'],
    [['organizations', id, 'crm-inbox', 'deals', id], 'crm-inbox'],
    [['organizations', id, 'crm-connection', 'rotate'], 'crm-connection'],
  ])('%j は %s として残す', (segments, expected) => {
    expect(resolveEntity(segments)).toBe(expected);
  });
});
