import { InformationType } from '../../../domain';
import { UpdateInformationTypeUseCase } from './update-information-type.use-case';

type TableRow = { id: string; projectId: string; informationTypeId: string | null };

function setup() {
  const tables: TableRow[] = [
    { id: 't1', projectId: 'p1', informationTypeId: 'i1' },
    { id: 't2', projectId: 'p1', informationTypeId: null },
    { id: 't3', projectId: 'p1', informationTypeId: 'i2' },
    { id: 'tx', projectId: 'p2', informationTypeId: null },
  ];
  const hit = (row: TableRow, where: any) =>
    (!where.id?.in || where.id.in.includes(row.id)) &&
    (!where.id?.notIn || !where.id.notIn.includes(row.id)) &&
    (!where.projectId || row.projectId === where.projectId) &&
    (where.informationTypeId === undefined || row.informationTypeId === where.informationTypeId);
  const table = {
    findMany: async ({ where }: any) => tables.filter((row) => hit(row, where)),
    updateMany: jest.fn(async ({ where, data }: any) => tables.filter((row) => hit(row, where)).forEach((row) => Object.assign(row, data))),
  };
  const prisma = { table, $transaction: async (list: Promise<unknown>[]) => Promise.all(list) } as any;
  const type = InformationType.create({ projectId: 'p1', name: '受注票' } as any, 'i1');
  const repo = { findById: async () => type, save: async () => {}, countAttachmentsByProjectId: async () => new Map() } as any;
  const useCase = new UpdateInformationTypeUseCase(
    repo,
    { findById: async () => ({ id: 'p1', organizationId: 'o1' }) } as any,
    { isMember: async () => true } as any,
    { assertPrincipalAccess: async () => {} } as any,
    prisma,
  );
  const update = (patch: object) => useCase.execute({ userId: 'u1', principal: { id: 'u1' } as any, informationTypeId: 'i1', ...patch });
  return { tables, table, update };
}
const linked = (tables: TableRow[]) => tables.filter((t) => t.informationTypeId === 'i1').map((t) => t.id);

describe('帳票に、カタログ表を結ぶ', () => {
  it('渡した表だけを結び、無いものは外す。ほかの帳票に結んだ表は、こちらに移る', async () => {
    const { tables, update } = setup();
    await update({ tableIds: ['t2', 't3'] });
    expect(linked(tables)).toEqual(['t2', 't3']);
    await update({ tableIds: [] });
    expect(linked(tables)).toEqual([]);
  });

  it('送らなければ、結び付きは変わらない', async () => {
    const { tables, table, update } = setup();
    await update({ name: '注文票' });
    expect(linked(tables)).toEqual(['t1']);
    expect(table.updateMany).not.toHaveBeenCalled();
  });

  it('ほかのプロジェクトの表は結べない', async () => {
    const { tables, update } = setup();
    await expect(update({ tableIds: ['tx'] })).rejects.toThrow();
    expect(linked(tables)).toEqual(['t1']);
  });
});
