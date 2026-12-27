import { CallHandler, ExecutionContext } from '@nestjs/common';
import { firstValueFrom, of, throwError } from 'rxjs';
import { OperationHistoryService } from '../../infrastructure/operation-history/operation-history.service';
import { OperationHistoryInterceptor } from './operation-history.interceptor';

const X = '22222222-2222-4222-8222-222222222222';

function setup(over: Partial<Record<'begin' | 'finish', jest.Mock>> = {}) {
  const steps: string[] = [];
  const recording = { target: { kind: 'DFD', projectId: 'p', targetId: X } };
  const history = {
    begin: jest.fn(async () => (steps.push('begin'), recording)),
    finish: jest.fn(async () => void steps.push('finish')),
    ...over,
  };
  const interceptor = new OperationHistoryInterceptor(history as unknown as OperationHistoryService);
  const run = (request: object, handle: CallHandler['handle'] = () => (steps.push('handler'), of('ok'))) => {
    const context = {
      getType: () => 'http',
      switchToHttp: () => ({ getRequest: () => ({ body: {}, user: { id: 'me' }, ...request }) }),
    } as unknown as ExecutionContext;
    return firstValueFrom(interceptor.intercept(context, { handle }));
  };
  return { history, recording, run, steps };
}

const edit = { method: 'PATCH', originalUrl: `/api/dfd-nodes/${X}?a=1` };

describe('OperationHistoryInterceptor', () => {
  beforeEach(() => jest.spyOn(console, 'error').mockImplementation(() => undefined));
  afterEach(() => jest.restoreAllMocks());

  it('図の変更は、前の状態を読んでから実行し、終わってから記録して返す', async () => {
    const { run, steps, history, recording } = setup();
    await expect(run(edit)).resolves.toBe('ok');
    expect(steps).toEqual(['begin', 'handler', 'finish']);
    expect(history.finish).toHaveBeenCalledWith(recording, { id: 'me', viaApi: false });
  });

  it('API キーからの変更は、画面からの操作と分けて残す', async () => {
    const { run, history, recording } = setup();
    await run({ ...edit, user: { id: 'me', apiKeyId: 'k' } });
    expect(history.finish).toHaveBeenCalledWith(recording, { id: 'me', viaApi: true });
    await run({ ...edit, user: { id: 'me', scopeOrgId: null } });
    expect(history.finish).toHaveBeenLastCalledWith(recording, { id: 'me', viaApi: true });
  });

  it('画面の中身を変えない呼び出しや読み取りでは何もしない', async () => {
    const { run, history } = setup();
    await run({ method: 'GET', originalUrl: `/api/dfd-diagrams/${X}` });
    await run({ method: 'POST', originalUrl: `/api/projects/${X}/risks/suggest` });
    expect(history.begin).not.toHaveBeenCalled();
  });

  it('変更に失敗したときは記録しない', async () => {
    const { run, history } = setup();
    await expect(run(edit, () => throwError(() => new Error('だめ')))).rejects.toThrow('だめ');
    expect(history.finish).not.toHaveBeenCalled();
  });

  it('記録に失敗しても、変更そのものは成功として返す', async () => {
    const failing = jest.fn(async () => Promise.reject(new Error('DB')));
    await expect(setup({ begin: failing }).run(edit)).resolves.toBe('ok');
    await expect(setup({ finish: failing }).run(edit)).resolves.toBe('ok');
  });
});
