import { CruoaController } from './cruoa.controller';

describe('情報の地図の保存', () => {
  const written = { cruoaRow: [] as unknown[] };
  const table = (count = 0) => ({ findMany: async () => [], deleteMany: async () => ({}), createMany: async () => ({}), count: async () => count });
  const controllerFor = (knownTypes: number) => {
    const prisma: Record<string, unknown> = {
      businessFlow: { findUnique: async () => ({ projectId: 'p1' }) },
      project: { findUnique: async () => ({ organizationId: 'o1' }) },
      informationType: table(knownTypes),
      cruoaCol: table(),
      cruoaCell: table(),
      cruoaRow: { ...table(), createMany: async ({ data }: { data: unknown[] }) => void written.cruoaRow.push(...data) },
    };
    prisma.$transaction = async (run: (tx: unknown) => unknown) => run(prisma);
    return new CruoaController(
      prisma as never,
      { assertPrincipalAccess: async () => undefined } as never,
      { isMember: async () => true } as never,
      { informationMap: async () => ({ cols: [], rows: [] }) } as never,
    );
  };
  const dto = { cols: [], rows: [{ id: 'r1', info: '日報', informationTypeId: 'i1' }], cells: [] };

  it('手で足した行を、マスタの項目とつないで残す', async () => {
    await controllerFor(1).replaceCruoa({ id: 'u1' } as never, 'f1', dto);
    expect(written.cruoaRow).toEqual([{ id: 'r1', flowId: 'f1', info: '日報', informationTypeId: 'i1', order: 0 }]);
  });

  it('ほかのプロジェクトのマスタの項目は、つながせない', async () => {
    await expect(controllerFor(0).replaceCruoa({ id: 'u1' } as never, 'f1', dto)).rejects.toThrow();
  });
});
