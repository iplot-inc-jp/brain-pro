// meeting-occurrence.controller.spec.ts
// list() の検索条件（会議帯 / キーワード横断 / 開催日レンジ）が Prisma の where に正しく落ちるかと、
// by-id ルートの認可が「principal（＝APIキーのスコープを含む）」で判定されるかを検証。
import { MeetingOccurrenceController, MeetingOccurrenceByIdController } from './meeting-occurrence.controller';

function makePrisma() {
  return {
    meetingOccurrence: { findMany: jest.fn(async () => []) },
    meeting: { findFirst: jest.fn(async () => ({ id: 'm1' })) },
  } as any;
}

/** 直近の findMany に渡った where を取り出す。 */
function lastWhere(prisma: any) {
  return prisma.meetingOccurrence.findMany.mock.calls.at(-1)[0].where;
}

describe('MeetingOccurrenceController.list（検索）', () => {
  it('フィルタ無しなら projectId だけで絞る（OR・heldAt は付けない）', async () => {
    const prisma = makePrisma();
    const c = new MeetingOccurrenceController(prisma);
    await c.list('p1');
    const where = lastWhere(prisma);
    expect(where).toEqual({ projectId: 'p1' });
  });

  it('会議帯IDでフィルタする', async () => {
    const prisma = makePrisma();
    const c = new MeetingOccurrenceController(prisma);
    await c.list('p1', 'series-1');
    expect(lastWhere(prisma)).toMatchObject({ projectId: 'p1', meetingId: 'series-1' });
  });

  it('キーワードは題名・議事録・決定・ネクストアクション・出席者・アジェンダ・全文を横断（大小無視）', async () => {
    const prisma = makePrisma();
    const c = new MeetingOccurrenceController(prisma);
    await c.list('p1', undefined, '  仕様変更  ');
    const where = lastWhere(prisma);
    // 前後空白はトリムされ、7フィールドの OR になる。
    expect(where.OR).toEqual([
      { title: { contains: '仕様変更', mode: 'insensitive' } },
      { minutes: { contains: '仕様変更', mode: 'insensitive' } },
      { decisions: { contains: '仕様変更', mode: 'insensitive' } },
      { nextActions: { contains: '仕様変更', mode: 'insensitive' } },
      { attendees: { contains: '仕様変更', mode: 'insensitive' } },
      { agenda: { contains: '仕様変更', mode: 'insensitive' } },
      { transcript: { contains: '仕様変更', mode: 'insensitive' } },
    ]);
  });

  it('空白のみのキーワードは無視（OR を付けない）', async () => {
    const prisma = makePrisma();
    const c = new MeetingOccurrenceController(prisma);
    await c.list('p1', undefined, '   ');
    expect(lastWhere(prisma).OR).toBeUndefined();
  });

  it('日付だけの from/to は日本時間の 1 日として絞る（終了日も丸ごと含む）', async () => {
    const prisma = makePrisma();
    const c = new MeetingOccurrenceController(prisma);
    await c.list('p1', undefined, undefined, '2026-07-01', '2026-07-31');
    expect(lastWhere(prisma).heldAt).toEqual({
      gte: new Date('2026-07-01T00:00:00+09:00'),
      lt: new Date('2026-08-01T00:00:00+09:00'),
    });
  });

  it('日時の from/to はその瞬間で絞る', async () => {
    const prisma = makePrisma();
    const c = new MeetingOccurrenceController(prisma);
    await c.list('p1', undefined, undefined, '2026-07-01T10:00:00+09:00', '2026-07-01T12:00:00+09:00');
    expect(lastWhere(prisma).heldAt).toEqual({
      gte: new Date('2026-07-01T10:00:00+09:00'),
      lte: new Date('2026-07-01T12:00:00+09:00'),
    });
  });

  it('不正な日付は無視して壊さない（heldAt を付けない）', async () => {
    const prisma = makePrisma();
    const c = new MeetingOccurrenceController(prisma);
    await c.list('p1', undefined, undefined, 'not-a-date', '');
    expect(lastWhere(prisma).heldAt).toBeUndefined();
  });

  it('新しい開催順で並べる。同じ日の会議の並びは、直しても変わらない', async () => {
    const prisma = makePrisma();
    const c = new MeetingOccurrenceController(prisma);
    await c.list('p1');
    const arg = prisma.meetingOccurrence.findMany.mock.calls.at(-1)[0];
    expect(arg.orderBy).toEqual([{ heldAt: { sort: 'desc', nulls: 'last' } }, { createdAt: 'desc' }, { id: 'asc' }]);
  });
});

describe('MeetingOccurrenceByIdController の認可（APIキーのプロジェクトスコープを効かせる）', () => {
  const occRow = { id: 'occ2', projectId: 'P2', title: 't', heldAt: null, attendees: null, agenda: null, minutes: null, decisions: null, nextActions: null, source: null, sourceRef: null, order: 0, createdAt: new Date(), updatedAt: new Date() };
  function makePrismaById() {
    return {
      meetingOccurrence: {
        findUnique: jest.fn(async ({ select }: any) => (select?.projectId ? { projectId: 'P2' } : occRow)),
        update: jest.fn(async () => occRow),
        delete: jest.fn(async () => occRow),
      },
      meeting: { findFirst: jest.fn(async () => ({ id: 'm1' })) },
    } as any;
  }
  // 実 ProjectAccessService は使わず、assertPrincipalAccess の呼ばれ方だけを検証する。
  function makeAccess() {
    return { assertPrincipalAccess: jest.fn(async () => undefined) } as any;
  }
  const generalKeyPrincipal = { id: 'issuer', email: '', apiKeyRole: 'GENERAL_USER', organizationId: 'orgA', projectId: 'P1' };

  it('GET :id は assertProjectAccess(userIdのみ)ではなく principal 全体で assertPrincipalAccess する', async () => {
    const prisma = makePrismaById();
    const access = makeAccess();
    const c = new MeetingOccurrenceByIdController(prisma, access);
    await c.get(generalKeyPrincipal as any, 'occ2');
    // occ2 は P2 所属。principal（P1 スコープのキー）と対象 projectId=P2 を渡していること。
    expect(access.assertPrincipalAccess).toHaveBeenCalledWith(generalKeyPrincipal, 'P2', 'view');
  });

  it('DELETE :id は edit レベルで principal 判定してから削除する', async () => {
    const prisma = makePrismaById();
    const access = makeAccess();
    const c = new MeetingOccurrenceByIdController(prisma, access);
    await c.remove(generalKeyPrincipal as any, 'occ2');
    expect(access.assertPrincipalAccess).toHaveBeenCalledWith(generalKeyPrincipal, 'P2', 'edit');
    expect(prisma.meetingOccurrence.delete).toHaveBeenCalledWith({ where: { id: 'occ2' } });
  });

  it('assertPrincipalAccess が拒否(throw)すると更新まで到達しない', async () => {
    const prisma = makePrismaById();
    const access = { assertPrincipalAccess: jest.fn(async () => { throw new Error('You do not have access to this project'); }) } as any;
    const c = new MeetingOccurrenceByIdController(prisma, access);
    await expect(c.patch(generalKeyPrincipal as any, 'occ2', { title: 'x' } as any)).rejects.toThrow();
    expect(prisma.meetingOccurrence.update).not.toHaveBeenCalled();
  });
});

describe('全文（文字起こし）', () => {
  const row = {
    id: 'occ1', projectId: 'P1', meetingId: null, title: '定例', heldAt: null, attendees: null, agenda: null, minutes: '要約',
    decisions: null, nextActions: null, transcript: '[00:01] はじめます', source: null, sourceRef: null, order: 0,
    createdAt: new Date(), updatedAt: new Date(),
  };
  const user = { id: 'u1' } as any;
  const setup = () => {
    const prisma = {
      meetingOccurrence: {
        findMany: jest.fn(async ({ select }: any) => {
          if (Object.keys(select).length === 1) return [{ id: 'occ1' }];
          const { transcript: _, ...rest } = row;
          return [rest, { ...rest, id: 'occ2' }];
        }),
        findUnique: jest.fn(async () => row),
        create: jest.fn(async ({ data }: any) => ({ ...row, ...data })),
        update: jest.fn(async ({ data }: any) => ({ ...row, ...data })),
      },
    } as any;
    const access = { assertPrincipalAccess: jest.fn(async () => undefined) } as any;
    return { prisma, project: new MeetingOccurrenceController(prisma), byId: new MeetingOccurrenceByIdController(prisma, access) };
  };

  it('一覧は全文を読まず、あるかどうかだけを返す（長いので）', async () => {
    const { prisma, project } = setup();
    const list = await project.list('P1');
    expect(list.map((o) => [o.id, o.hasTranscript])).toEqual([['occ1', true], ['occ2', false]]);
    expect(list[0]).not.toHaveProperty('transcript');
    expect(prisma.meetingOccurrence.findMany.mock.calls.at(-1)[0].select).not.toHaveProperty('transcript');
  });

  it('1件を開くと全文も返す', async () => {
    expect(await setup().byId.get(user, 'occ1')).toMatchObject({ transcript: '[00:01] はじめます', hasTranscript: true });
  });

  it('作るときも直すときも全文を入れられる。空にすると消える', async () => {
    const { prisma, project, byId } = setup();
    await project.create('P1', { title: '定例', transcript: '全部の話' });
    expect(prisma.meetingOccurrence.create.mock.calls[0][0].data.transcript).toBe('全部の話');
    const saved = await byId.patch(user, 'occ1', { transcript: '直した全文' });
    expect(prisma.meetingOccurrence.update.mock.calls[0][0].data).toEqual({ transcript: '直した全文' });
    expect(saved).toMatchObject({ hasTranscript: true });
    expect(saved).not.toHaveProperty('transcript');
    expect(await byId.patch(user, 'occ1', { transcript: ' ' })).toMatchObject({ hasTranscript: false });
    expect(prisma.meetingOccurrence.update.mock.calls[1][0].data).toEqual({ transcript: null });
  });

  it('ほかの項目だけ直したときは、全文に触らない', async () => {
    const { prisma, byId } = setup();
    await byId.patch(user, 'occ1', { minutes: '直した要約' });
    expect(prisma.meetingOccurrence.update.mock.calls[0][0].data).toEqual({ minutes: '直した要約' });
  });
});
