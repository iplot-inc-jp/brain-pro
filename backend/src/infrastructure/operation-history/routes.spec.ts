import { readdirSync, readFileSync } from 'fs';
import { join } from 'path';
import { modelFields } from './schema';
import { matchRoute, NOT_RECORDED } from './routes';

const P = '11111111-1111-4111-8111-111111111111';
const X = '22222222-2222-4222-8222-222222222222';
const Y = '33333333-3333-4333-8333-333333333333';

describe('matchRoute 図', () => {
  it.each([
    ['POST', `/api/dfd-diagrams/${X}/nodes`, { kind: 'DFD', find: 'self', id: X }],
    ['PATCH', `/api/dfd-nodes/${X}`, { kind: 'DFD', find: 'dfdNode', id: X }],
    ['POST', `/api/projects/${P}/dfd`, { kind: 'DFD', find: 'projectDfd', id: P }],
    ['POST', `/api/business-flows/${X}/dfd`, { kind: 'DFD', find: 'flowDfd', id: X }],
    ['PATCH', `/api/data-objects/${X}`, { kind: 'DATA_MODEL', find: 'dataObject', id: X }],
    ['PUT', `/api/projects/${P}/er-positions`, { kind: 'DATA_MODEL', find: 'self', id: P }],
    ['PUT', `/api/issue-trees/${X}/nodes/${Y}`, { kind: 'ISSUE_TREE', find: 'self', id: X }],
    ['PATCH', `/api/knowledge-nodes/${X}`, { kind: 'KNOWLEDGE_GRAPH', find: 'knowledgeNode', id: X }],
    ['PUT', `/api/business-flows/${X}/nodes/${Y}`, { kind: 'FLOW', find: 'self', id: X }],
    ['PUT', `/api/business-flows/${X}/definition`, { kind: 'FLOW', find: 'self', id: X }],
    ['PUT', `/api/business-flows/${X}/cruoa`, { kind: 'FLOW', find: 'self', id: X }],
    ['PUT', `/api/flow-edges/${X}/api-links`, { kind: 'FLOW', find: 'flowEdge', id: X }],
    ['DELETE', `/api/business-flows/node-links/${X}`, { kind: 'FLOW', find: 'flowNodeLink', id: X }],
    ['PATCH', `/api/diagram-elements/${X}`, { kind: 'ELEMENT', find: 'diagramElement', id: X }],
    ['POST', `/api/projects/${P}/diagram-elements`, { kind: 'ELEMENT', find: 'body', id: P }],
    ['DELETE', `/api/node-attachments/${X}`, { kind: 'NODE_FILE', find: 'nodeAttachment', id: X }],
  ])('%s %s', (method, path, expected) => {
    expect(matchRoute(method, path)).toMatchObject(expected);
  });
});

describe('matchRoute 図のほかの画面', () => {
  it('作るときはプロジェクトから、直すときと消すときはその行から探す', () => {
    expect(matchRoute('POST', `/api/projects/${P}/tasks`)).toMatchObject({ kind: 'TASK', find: 'project', id: P, removes: false });
    expect(matchRoute('PUT', `/api/tasks/${X}`)).toMatchObject({ kind: 'TASK', find: 'task', id: X, removes: false });
    expect(matchRoute('DELETE', `/api/tasks/${X}`)).toMatchObject({ kind: 'TASK', find: 'task', id: X, removes: true });
    expect(matchRoute('POST', `/api/tasks/${X}/comments`)).toMatchObject({ find: 'task', models: ['taskComment'] });
  });
  it('プロジェクトが URL に無いときは、送られた内容から探す', () => {
    expect(matchRoute('POST', '/api/roles')).toMatchObject({ kind: 'ROLE', find: 'body' });
    expect(matchRoute('POST', '/api/tables/crud-mappings')).toMatchObject({ kind: 'TABLE', find: 'body', models: ['crudMapping'] });
  });
  it('入れ子の URL では、変えるものの id を取る', () => {
    expect(matchRoute('DELETE', `/api/tables/${X}/columns/${Y}`)).toMatchObject({ find: 'column', id: Y, removes: true });
    expect(matchRoute('DELETE', `/api/projects/${P}/knowledge-folders/${Y}`)).toMatchObject({ find: 'knowledgeFolder', id: Y });
  });
  it('機能ごとの取り込みは、その機能の画面の操作にする', () => {
    expect(matchRoute('POST', `/api/projects/${P}/feature-sections/tasks/import`)).toMatchObject({ kind: 'TASK', find: 'project', id: P, section: 'tasks' });
  });
});

/** コントローラに書いてある、書き込みの URL をすべて集める */
function writeRoutes(): { method: string; path: string }[] {
  const dir = join(__dirname, '../../presentation/controllers');
  return readdirSync(dir)
    .filter((file) => file.endsWith('.controller.ts'))
    .flatMap((file) => {
      let base = '';
      return readFileSync(join(dir, file), 'utf8').split('\n').flatMap((line) => {
        const controller = /@Controller\(\s*(?:'([^']*)')?/.exec(line);
        if (controller) base = controller[1] ?? '';
        const route = /@(Post|Put|Patch|Delete)\(\s*(?:'([^']*)')?/.exec(line);
        if (!route) return [];
        const full = [base, route[2] ?? ''].filter(Boolean).join('/').replace(/^\//, '');
        return [{ method: route[1].toUpperCase(), path: full }];
      });
    });
}

describe('戻せない画面を残さない', () => {
  const real = (path: string) =>
    `/api/${path.replace(/:kind\b/, 'FLOW').replace(/:key\b/, 'tasks').replace(/:itemType\b/, 'KNOWLEDGE_DOCUMENT').replace(/:[A-Za-z]+/g, X)}`;

  it.each(writeRoutes().map(({ method, path }) => [method, path]))('%s %s は、記録するか、しない理由がある', (method, path) => {
    const recorded = matchRoute(method, real(path)) !== null;
    const reason = NOT_RECORDED.find(([pattern]) => pattern.test(path));
    expect({ recorded, reason: recorded ? undefined : reason?.[1] }).toEqual(
      recorded ? { recorded: true, reason: undefined } : { recorded: false, reason: expect.any(String) },
    );
  });

  it('記録する表は、どれも実際にある', () => {
    const models = writeRoutes().flatMap(({ method, path }) => {
      const route = matchRoute(method, real(path));
      return route ? [...(route.models ?? []), ...(route.models && !['project', 'body', 'self'].includes(route.find) ? [route.find] : [])] : [];
    });
    for (const model of new Set(models)) expect([model, modelFields(model).length > 0]).toEqual([model, true]);
  });
});
