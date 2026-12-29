import { ValidationPipe } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { ValidationError } from '../../domain';
import {
  ProjectCharterController,
  UpsertProjectCharterDto,
} from './project-charter.controller';

const user = { id: 'u1', email: '' } as any;

function setup(row: Record<string, unknown> | null = null) {
  let saved = row;
  const calls: string[] = [];
  const projectCharter = {
    findUnique: jest.fn(async () => {
      calls.push('read');
      return saved;
    }),
    upsert: jest.fn(async ({ create, update }: any) => {
      calls.push('write');
      saved = saved ? { ...saved, ...update } : { id: 'c1', ...create };
      return saved;
    }),
  };
  const prisma: any = {
    project: { findUnique: jest.fn(async () => ({ organizationId: 'o1' })) },
    user: { findUnique: jest.fn(async () => ({ isSuperAdmin: true })) },
    stakeholder: { findUnique: jest.fn(async () => ({ projectId: 'other' })) },
    projectCharter,
    requirement: { count: jest.fn(async () => 5) },
    gapItem: { count: jest.fn(async ({ where }: any) => (where.outOfScope ? 2 : 7)) },
    constraint: {
      count: jest.fn(async ({ where }: any) =>
        where.kind === 'ASSUMPTION' ? 3 : where.category ? 1 : 10,
      ),
    },
    task: { count: jest.fn(async () => 4) },
    risk: { count: jest.fn(async () => 6) },
    kpi: { count: jest.fn(async () => 8) },
    $queryRaw: jest.fn(async () => {
      calls.push('lock');
      return [];
    }),
    $transaction: jest.fn(async (fn: any) => fn(prisma)),
  };
  const suggest = { execute: jest.fn(async () => ({ suggestions: [], known: [], sources: [] })) };
  return { controller: new ProjectCharterController(prisma, suggest as any), prisma, calls, suggest };
}

describe('PUT charter', () => {
  it('昔からの文章だけの保存は details に触れない', async () => {
    const { controller, prisma } = setup({ id: 'c1', details: { background: { trigger: 'x' } } });
    await controller.upsert(user, 'p1', { background: '長い文章' });
    const arg = prisma.projectCharter.upsert.mock.calls[0][0];
    expect(arg.update).toEqual({ background: '長い文章' });
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('details は渡した項目だけを変え、文章の列には触れない', async () => {
    const { controller, prisma, calls } = setup({
      id: 'c1',
      background: '元の長い文章',
      details: { background: { trigger: '元' }, resources: { money: { asis: '100万円' } } },
    });
    const result = await controller.upsert(user, 'p1', {
      details: { resources: { money: { tobe: '80万円' } } },
    } as any);
    expect(prisma.projectCharter.upsert.mock.calls[0][0].update).toEqual({
      details: {
        background: { trigger: '元' },
        resources: { money: { rows: [{ id: 'money', topic: '', asis: '100万円', tobe: '80万円', gap: '' }] } },
      },
    });
    expect(result.background).toBe('元の長い文章');
    // 読んでから書くまでの間に、ほかの人の保存が割り込まないようにする
    expect(calls).toEqual(['lock', 'read', 'write']);
  });

  it('列が増える前のデータ（details が null）にも書き足せる', async () => {
    const { controller, prisma } = setup({ id: 'c1', details: null });
    await controller.upsert(user, 'p1', { details: { purpose: { goals: [{ goal: '早くする' }] } } } as any);
    const goals = prisma.projectCharter.upsert.mock.calls[0][0].update.details.purpose.goals;
    expect(goals).toEqual([
      { id: expect.any(String), goal: '早くする', metric: '', current: '', target: '', due: '' },
    ]);
    expect(goals[0].id).not.toBe('');
  });

  it('全部空になったら null を書く', async () => {
    const { controller, prisma } = setup({ id: 'c1', details: { background: { trigger: '元' } } });
    await controller.upsert(user, 'p1', { details: { background: { trigger: null } } } as any);
    expect(prisma.projectCharter.upsert.mock.calls[0][0].update.details).toBe(Prisma.DbNull);
  });

  it('判定する人は、この案件に登録された人だけを選べる', async () => {
    const { controller, prisma } = setup({ id: 'c1', details: null });
    prisma.stakeholder.count = jest.fn(async ({ where }: any) =>
      where.id.in.filter((id: string) => where.projectId === 'p1' && ['s1', 's2'].includes(id)).length,
    );
    const save = (judgeIds: string[]) =>
      controller.upsert(user, 'p1', { details: { success: { criteria: [{ id: 'c1', judgeIds }] } } } as any);
    await save(['s1', 's2', 's1']);
    expect(prisma.projectCharter.upsert.mock.calls[0][0].update.details.success.criteria[0].judgeIds).toEqual(['s1', 's2']);
    await expect(save(['s1', 'other'])).rejects.toBeInstanceOf(ValidationError);
    expect(prisma.projectCharter.upsert).toHaveBeenCalledTimes(1);
  });

  it('別の案件の人はスポンサーに選べない', async () => {
    const { controller } = setup();
    await expect(
      controller.upsert(user, 'p1', { sponsorStakeholderId: 's1' }),
    ).rejects.toBeInstanceOf(ValidationError);
  });
});

describe('details の形の検証', () => {
  const pipe = new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true });
  const validate = (body: unknown) =>
    pipe.transform(body, { type: 'body', metatype: UpsertProjectCharterDto });

  it('決めた形は通す（null は「空にする」）', async () => {
    const body = {
      details: {
        background: { trigger: 'a', whyNow: null },
        purpose: { strategy: 'b', goals: [{ id: 'g1', goal: 'c' }, { id: 'g2', deleted: true }] },
        success: { criteria: [{ criterion: 'd', timing: 'e', judgeIds: ['s1'] }, { id: 'c2', judgeIds: null }] },
        resources: {
          people: { rows: [{ topic: '体制', asis: 'f', gapItemIds: ['gap-1'] }, { id: 'r2', gapItemIds: null }, { id: 'r3', deleted: true }] },
          assets: { tobe: 'g' },
          money: { gap: null },
        },
        scope: { items: [{ kind: 'OUT', item: 'h', requirementIds: ['req-1'], gapItemIds: null }, { id: 's2', deleted: false }, { id: 's3', after: 's1' }] },
        lists: { trigger: [{ timing: '2026/04', item: 'i' }], problem: [{ id: 'p1', note: null }, { id: 'p2', deleted: true }], outcome: [{ item: 'j', after: 'o1' }] },
        // 読んだ形のまま送り返しても通る（保存には使わない）
        deleted: [{ table: 'goals', at: 0, deletedAt: '', row: { id: 'x' } }],
      },
    };
    await expect(validate(body)).resolves.toMatchObject(body);
    await expect(validate({ details: null })).resolves.toMatchObject({ details: null });
    await expect(validate({ background: '文章だけ' })).resolves.toMatchObject({ background: '文章だけ' });
  });

  it.each([
    ['文字列', '文章'],
    ['配列', []],
    ['知らない項目', { history: {} }],
    ['知らない小項目', { background: { reason: 'x' } }],
    ['文字でない値', { background: { trigger: { a: 1 } } }],
    ['表が配列でない', { purpose: { goals: {} } }],
    ['判定する人が文字の並びでない', { success: { criteria: [{ judgeIds: [1] }] } }],
    ['表の行が知らない列を持つ', { purpose: { goals: [{ owner: 'x' }] } }],
    ['つなぐ GAP が文字の並びでない', { resources: { people: { rows: [{ gapItemIds: 'gap-1' }] } } }],
    ['スコープの区分が知らない値', { scope: { items: [{ kind: 'MAYBE' }] } }],
    ['知らないリスト', { lists: { notes: [{ item: 'x' }] } }],
    ['人・もの・金 以外', { resources: { time: { asis: 'x' } } }],
  ])('%s は受け付けない', async (_name, details) => {
    await expect(validate({ details })).rejects.toThrow();
  });
});

describe('GET charter/related', () => {
  it('ほかの画面で管理している項目の件数だけを返す', async () => {
    const { controller } = setup();
    await expect(controller.related(user, 'p1')).resolves.toEqual({
      requirements: 5,
      gaps: 7,
      gapsOutOfScope: 2,
      constraints: 7,
      assumptions: 3,
      budgetConstraints: 1,
      milestones: 4,
      risks: 6,
      kpis: 8,
    });
  });
});

describe('POST charter/suggest', () => {
  it('会社の参加者だけが、候補を出せる', async () => {
    const { controller, prisma, suggest } = setup();
    await controller.suggest(user, 'p1', { target: 'goals', focus: '事務' });
    expect(suggest.execute).toHaveBeenCalledWith({ userId: 'u1', projectId: 'p1', target: 'goals', focus: '事務' });
    prisma.user.findUnique.mockResolvedValue({ isSuperAdmin: false });
    prisma.organizationMember = { findUnique: jest.fn(async () => null) };
    await expect(controller.suggest(user, 'p1', { target: 'goals' })).rejects.toThrow();
    expect(suggest.execute).toHaveBeenCalledTimes(1);
  });
});
