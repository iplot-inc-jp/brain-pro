import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import {
  CreateRequirementDto,
  RequirementController,
  UpdateRequirementDto,
} from './requirement.controller';

type Row = Record<string, any>;

function make(initial: Row[] = [], parsed: Row[] = []) {
  const rows: Row[] = initial.map((r, i) => ({ projectId: 'p1', parentId: null, depth: 0, order: i, code: null, ...r }));
  const match = (r: Row, where: Row = {}) =>
    Object.entries(where).every(([k, v]) => r[k] === v);
  const requirement = {
    findMany: jest.fn(async ({ where }: any = {}) =>
      rows.filter((r) => !!r.isDeleted === !!where?.isDeleted && match(r, where)).map((r) => ({ ...r })),
    ),
    findUnique: jest.fn(async ({ where }: any) => rows.find((r) => r.id === where.id) ?? null),
    create: jest.fn(async ({ data }: any) => {
      rows.push(data);
      return { ...data };
    }),
  };
  const prisma: any = { requirement, $executeRawUnsafe: jest.fn(async () => 1) };
  prisma.$transaction = jest.fn(async (fn: any) => fn(prisma));
  const controller = new RequirementController(
    prisma,
    { parseRequirements: async () => ({ requirements: parsed }) } as any,
    { resolveForProject: async () => 'key' } as any,
    { assertPrincipalAccess: async () => {} } as any,
  );
  return { controller, rows, prisma };
}
const user = { id: 'u1' } as any;

describe('RequirementController', () => {
  const chain: Row[] = [
    { id: 'r1', code: 'REQ-001' },
    { id: 'r2', parentId: 'r1', depth: 1 },
    { id: 'r3', parentId: 'r2', depth: 2 },
    { id: 'r4', parentId: 'r3', depth: 3 },
    { id: 'r5', parentId: 'r4', depth: 4, flowMappings: [{ id: 'm1' }] },
  ];

  it('一覧は深さの制限なく入れ子で返す', async () => {
    const list = await make(chain).controller.getByProjectId('p1');
    expect(list.map((r) => r.id)).toEqual(['r1']);
    const deepest = list[0].children![0].children![0].children![0].children![0];
    expect(deepest).toMatchObject({ id: 'r5', flowMappings: [{ id: 'm1' }], children: [] });
  });

  it('parentId を指定した一覧と、詳細も同じ形で返す', async () => {
    const { controller } = make(chain);
    const list = await controller.getByProjectId('p1', 'r2');
    expect(list.map((r) => r.id)).toEqual(['r3']);
    const detail = await controller.getById(user, 'r2');
    expect(detail.parent.id).toBe('r1');
    expect(detail.children![0].children![0].children![0].id).toBe('r5');
  });

  it('削除で欠番があっても、要求番号は最大値の次になる', async () => {
    const { controller } = make([
      { id: 'a', code: 'REQ-002', order: 4 },
      { id: 'b', code: 'REQ-010', order: 6 },
      { id: 'c', code: 'SEC-900', order: 1 },
      { id: 'd', code: null, order: 0 },
    ]);
    const created = await controller.create(user, { projectId: 'p1', title: 'x' });
    expect(created).toMatchObject({ code: 'REQ-011', order: 7, depth: 0 });
  });

  it('同時に作っても番号が重ならないよう、プロジェクト単位のロックを取ってから採番する', async () => {
    const { controller, prisma } = make();
    await controller.create(user, { projectId: 'p1', title: 'x' });
    expect(prisma.$executeRawUnsafe).toHaveBeenCalledWith(
      expect.stringContaining('pg_advisory_xact_lock'),
      'requirement-code:p1',
    );
    expect(prisma.$executeRawUnsafe.mock.invocationCallOrder[0]).toBeLessThan(
      prisma.requirement.findMany.mock.invocationCallOrder[0],
    );
  });

  it.each(['missing', 'other'])('別プロジェクト・存在しない親（%s）は使えない', async (parentId) => {
    const { controller, prisma } = make([{ id: 'other', projectId: 'p2' }], [{ title: 'A' }]);
    await expect(
      controller.create(user, { projectId: 'p1', title: 'x', parentId }),
    ).rejects.toThrow();
    await expect(
      controller.parseRequirements(user, { projectId: 'p1', text: 't', parentId }),
    ).rejects.toThrow();
    expect(prisma.requirement.create).not.toHaveBeenCalled();
  });

  it('AI 変換の結果は、連番・親からの深さ・末尾の順で保存する', async () => {
    const { controller } = make(
      [
        { id: 'r1', code: 'REQ-005', depth: 1 },
        { id: 'r2', code: 'REQ-006', parentId: 'r1', depth: 2, order: 3 },
      ],
      [{ title: 'A', children: [{ title: 'A-1' }] }, { title: 'B' }],
    );
    const { saved } = await controller.parseRequirements(user, {
      projectId: 'p1',
      text: '原文',
      parentId: 'r1',
    });
    expect(saved).toMatchObject([
      {
        code: 'REQ-007', depth: 2, order: 4, parentId: 'r1', originalText: '原文',
        children: [{ code: 'REQ-008', depth: 3, order: 0, originalText: null }],
      },
      { code: 'REQ-009', depth: 2, order: 5, children: [] },
    ]);
  });

  it('AI 変換で、登録済み・削除済みと同じ要求は作らず、何と同じかを返す', async () => {
    const { controller, rows } = make(
      [
        { id: 'r1', code: 'REQ-001', title: '在庫を毎日見たい', status: 'APPROVED' },
        { id: 'r2~deleted', code: 'REQ-002', title: '紙で印刷したい', status: 'DRAFT', isDeleted: true, deletedAt: new Date('2026-12-20T01:00:00Z'), deletedById: 'u9' },
      ],
      [{ title: '在庫を毎日見たい。', children: [{ title: '拠点ごとに見たい' }] }, { sameAs: 'K2' }, { title: '新しい要求' }],
    );
    const { saved, known } = await controller.parseRequirements(user, { projectId: 'p1', text: '原文' });
    expect(saved.map((r: Row) => r.title)).toEqual(['新しい要求', '拠点ごとに見たい']);
    expect(rows.find((r) => r.title === '拠点ごとに見たい')).toMatchObject({ parentId: 'r1', depth: 1 });
    expect(known.map((k) => [k.id, k.status])).toEqual([['r1', '承認済'], ['r2', '2026-12-20に人が削除']]);
  });

  it.each([
    [CreateRequirementDto, { projectId: 'p1', title: 'x' }],
    [UpdateRequirementDto, {}],
  ])('type / priority / status は決められた値だけを受け付ける', (Dto: any, base) => {
    const errorsOf = (extra: Row) =>
      validateSync(plainToInstance(Dto, { ...base, ...extra }) as object).map((e) => e.property);
    expect(errorsOf({ type: 'DATA', priority: 'LOW', status: 'VERIFIED' })).toEqual([]);
    expect(errorsOf({ type: 'x', priority: '高', status: 'DONE' }).sort()).toEqual([
      'priority', 'status', 'type',
    ]);
  });
});
