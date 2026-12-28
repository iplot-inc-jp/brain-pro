import { SyncService } from './sync.service';

type Row = Record<string, any>;
const marks = { isDeleted: true, deletedAt: new Date('2026-12-20T01:00:00Z'), deletedById: 'u9' };

function setup(deleted: Record<string, Row[]>, live: Record<string, Row[]> = {}) {
  const made: string[] = [];
  const model = (name: string, label: (create: Row) => string) => ({
    findMany: async ({ where }: Row) => (where.isDeleted ? deleted[name] : live[name]) ?? [],
    upsert: async ({ create }: Row) => {
      made.push(`${name}:${label(create)}`);
      return { id: `${name}-${label(create)}` };
    },
  });
  const prisma = {
    apiEndpoint: model('apiEndpoint', (row) => `${row.method} ${row.path}`),
    table: model('table', (row) => row.name),
    column: model('column', (row) => row.name),
    role: model('role', (row) => row.name),
    tableStatus: model('tableStatus', (row) => String(row.value)),
    githubConnection: { findUnique: async () => ({ id: 'c', projectId: 'p', repoFullName: 'o/r', branch: 'main' }), update: async () => ({}) },
    syncRun: { create: async () => ({ id: 'run' }), update: async () => ({}) },
  };
  const extracted = {
    apis: [{ method: 'GET', path: '/orders' }, { method: 'GET', path: '/old' }],
    tables: [{ name: 'orders', columns: [{ name: 'id' }, { name: 'memo' }], statuses: [] }, { name: 'legacy', columns: [{ name: 'id' }] }],
    roles: [{ name: '営業' }, { name: '監査' }],
  };
  const service = new SyncService(
    prisma as never,
    { decrypt: () => 't' } as never,
    { getLatestCommitSha: async () => 'sha', fetchRelevantFiles: async () => [] } as never,
    { extractFromCode: async () => extracted, extractFromSchemaText: async () => extracted } as never,
    { importForConnection: async () => ({ imported: 0, updated: 0, removed: 0 }) } as never,
  );
  return { service, made };
}

describe('SyncService（コードから読んだものの保存）', () => {
  const deleted = {
    apiEndpoint: [{ id: 'a1~deleted', method: 'GET', path: '/old~deleted:a1', ...marks }],
    table: [{ id: 't1~deleted', name: 'legacy~deleted:t1', ...marks }],
    column: [{ id: 'c1~deleted', name: 'memo~deleted:c1', tableId: 'table-orders', ...marks }],
    role: [{ id: 'r1~deleted', name: '監査~deleted:r1', ...marks }],
  };

  it('人が削除したテーブル・API・ロール・カラムは作り直さず、外したものを返す', async () => {
    const { service, made } = setup(deleted);
    const { status, summary } = await service.runSync('c', 'MANUAL', 'key');
    expect(status).toBe('SUCCESS');
    expect(made).toEqual(['apiEndpoint:GET /orders', 'table:orders', 'column:id', 'role:営業']);
    expect(summary).toMatchObject({ apis: 1, tables: 1, columns: 1, roles: 1 });
    expect(summary.known.map((item: Row) => [item.model, item.name, item.status])).toEqual([
      ['apiEndpoint', 'GET /old', '2026-12-20に人が削除'],
      ['table', 'legacy', '2026-12-20に人が削除'],
      ['role', '監査', '2026-12-20に人が削除'],
    ]);
  });

  it('削除したあとに同じ名前で作り直してあれば、ふつうに更新する', async () => {
    const { service, made } = setup({ table: deleted.table }, { table: [{ id: 't9', name: 'legacy' }] });
    const { tables, known } = await service.analyzeSchema('p', 'text', 'key');
    expect(tables).toBe(2);
    expect(known).toEqual([]);
    expect(made).toContain('table:legacy');
  });
});
