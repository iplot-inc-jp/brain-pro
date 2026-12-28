import { ExcelTaskImportService } from './excel-task-import.service';

type Row = Record<string, any>;
const gone = (id: string, title: string, parentId: string | null = null) => ({
  id: `${id}~deleted`, title, parentId, status: 'OPEN', order: 0, isDeleted: true, deletedAt: new Date('2026-12-20T01:00:00Z'), deletedById: 'u9',
});

function setup(rows: Row[], nodes: Row[]) {
  const made: Row[] = [];
  const prisma = {
    task: {
      findMany: async ({ where }: Row) => rows.filter((row) => !!row.isDeleted === !!where.isDeleted),
      create: async ({ data }: Row) => {
        const row = { id: `new${made.length + 1}`, ...data };
        made.push(row);
        return row;
      },
    },
  };
  const service = new ExcelTaskImportService(
    prisma as never, { extractTasksFromSpreadsheet: async () => nodes } as never, { extractText: async () => ({ text: '| 表 |' }) } as never,
  );
  const run = () => service.importFromXlsx({ projectId: 'p', bytes: Buffer.from(''), apiKey: 'k', userId: 'u' });
  return { run, made };
}

describe('ExcelTaskImportService', () => {
  it('同じ場所に同じ名前のタスクがあれば作らず、その下に新しいものだけを足す', async () => {
    const { run, made } = setup(
      [{ id: 't1', title: '設計', parentId: null, status: 'IN_PROGRESS', order: 4 }, { id: 't2', title: '画面設計', parentId: 't1', status: 'RESOLVED', order: 2 }],
      [{ title: '設計', children: [{ title: '画面設計' }, { title: 'DB設計' }] }, { title: '試験', children: [{ title: '画面設計' }] }],
    );
    const result = await run();
    expect(made.map((row) => [row.title, row.parentId, row.order])).toEqual([['DB設計', 't1', 3], ['試験', null, 5], ['画面設計', 'new2', 0]]);
    expect(result).toMatchObject({ created: 3, rootCount: 2 });
    expect(result.known.map((item) => [item.id, item.status])).toEqual([['t1', '進行中'], ['t2', '完了']]);
  });

  it('人が削除したタスクは、その下も含めて作らず、削除済みとして返す', async () => {
    const { run, made } = setup([gone('t1', '移行'), gone('t2', '旧データの抽出', 't1~deleted')], [{ title: '移 行', children: [{ title: '旧データの抽出' }] }, { title: '教育' }]);
    const { created, known } = await run();
    expect(made.map((row) => row.title)).toEqual(['教育']);
    expect(created).toBe(1);
    expect(known).toEqual([{ model: 'task', id: 't1', name: '移行', state: 'DELETED', status: '2026-12-20に人が削除', reason: null }]);
  });

  it('Excel の中の同じ名前の行は、これまでどおり両方作る', async () => {
    const { run, made } = setup([], [{ title: '打合せ' }, { title: '打合せ' }, { title: ' ' }]);
    expect(await run()).toMatchObject({ created: 2, known: [] });
    expect(made.map((row) => row.order)).toEqual([0, 1]);
  });
});
