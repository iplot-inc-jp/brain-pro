import { FakePrisma } from './fake-prisma.for-spec';
import { DecisionService } from './decision.service';

const PJ = 'p1';
const OTHER = 'p2';

function setup() {
  const db = new FakePrisma();
  db.seed('organization', { id: 'o1', name: '架空商事', slug: 'o1' });
  db.seed(
    'project',
    { id: PJ, organizationId: 'o1', name: 'P', slug: 'p' },
    { id: OTHER, organizationId: 'o1', name: 'Q', slug: 'q' },
  );
  db.seed('meetingOccurrence', { id: 'm1', projectId: PJ, title: '第3回 定例会議', heldAt: new Date('2026-07-08T01:00:00Z') });
  db.seed('inquiry', {
    id: 'i1', projectId: PJ, kind: 'DECISION_REQUEST', title: '締め時間後の注文はどう扱いますか',
    reason: '画面の作りが変わるため', answer: '翌営業日の扱いにする', answeredAt: new Date('2026-07-08T00:00:00Z'),
    person: '山田', meetingOccurrenceId: 'm1', requirementCodes: ['REQ-001'], screenCodes: ['SCR-010'],
    source: { title: '業務ヒアリング資料' },
  });
  db.seed('inquiry', { id: 'i2', projectId: OTHER, title: 'よその質問', answer: 'はい' });
  db.seed('inquiry', { id: 'i3', projectId: PJ, title: 'まだ答えのない質問' });
  return { db, svc: new DecisionService(db as any) };
}

describe('DecisionService.create', () => {
  it('回答のある確認事項を渡すだけで、決定の記録ができる', async () => {
    const { svc } = setup();
    const row = await svc.create(PJ, { inquiryId: 'i1' });
    expect(row).toMatchObject({
      title: '締め時間後の注文はどう扱いますか',
      detail: '翌営業日の扱いにする',
      reason: null,
      decidedBy: '山田',
      decidedAt: '2026-07-08',
      status: 'ACTIVE',
      meeting: { id: 'm1', title: '第3回 定例会議' },
      inquiry: { id: 'i1', title: '締め時間後の注文はどう扱いますか' },
      requirementCodes: ['REQ-001'],
      screenCodes: ['SCR-010'],
      source: { title: '業務ヒアリング資料' },
      confidence: 'CONFIRMED',
    });
  });

  it('渡した項目はそのまま使う。ご意見は対応の内容から作れる', async () => {
    const { db, svc } = setup();
    const row = await svc.create(PJ, { inquiryId: 'i1', title: '16時以降は翌営業日', decidedBy: '佐藤' });
    expect(row).toMatchObject({ title: '16時以降は翌営業日', detail: '翌営業日の扱いにする', decidedBy: '佐藤' });
    db.seed('inquiry', { id: 'i4', projectId: PJ, kind: 'FEEDBACK', title: '文字を大きく', response: '14px を 16px にする' });
    expect(await svc.create(PJ, { inquiryId: 'i4' })).toMatchObject({ title: '文字を大きく', detail: '14px を 16px にする' });
  });

  it('同じ確認事項から 2 回は作らない。回答がない・別のプロジェクトなら断る', async () => {
    const { db, svc } = setup();
    await svc.create(PJ, { inquiryId: 'i1' });
    await expect(svc.create(PJ, { inquiryId: 'i1' })).rejects.toThrow('already exists');
    await expect(svc.create(PJ, { inquiryId: 'i3' })).rejects.toThrow('回答');
    await expect(svc.create(PJ, { inquiryId: 'i2' })).rejects.toThrow('not found');
    expect(db.rows('decision')).toHaveLength(1);
  });

  it('題名が空なら断る', async () => {
    const { svc } = setup();
    await expect(svc.create(PJ, { title: ' ' })).rejects.toThrow('題名');
  });

  it('まとめて作るとき、1 件でもだめなら 1 件も作らない', async () => {
    const { db, svc } = setup();
    await expect(svc.createMany(PJ, [{ title: 'A' }, { title: '' }])).rejects.toThrow('題名');
    expect(db.rows('decision')).toHaveLength(0);
    const rows = await svc.createMany(PJ, [{ title: 'A' }, { title: 'B', meetingOccurrenceId: 'm1' }]);
    expect(rows.map((r) => [r.title, r.order])).toEqual([['A', 1], ['B', 2]]);
  });
});

describe('DecisionService: 置き換え', () => {
  const chain = async (svc: DecisionService) => {
    const a = await svc.create(PJ, { title: 'A' });
    const b = await svc.create(PJ, { title: 'B', supersedesId: a.id });
    return { a, b };
  };

  it('置き換えると、前の決定は自動で「置き換え済み」になり、たがいにたどれる', async () => {
    const { svc } = setup();
    const { a, b } = await chain(svc);
    expect(b.supersedes).toMatchObject({ id: a.id, title: 'A' });
    expect(await svc.get(a.id)).toMatchObject({ status: 'SUPERSEDED', supersededBy: [{ id: b.id, title: 'B', status: 'ACTIVE' }] });
  });

  it('あとからつないでも、つなぎ先を変えても、前の決定の状態がそろう', async () => {
    const { svc } = setup();
    const { a, b } = await chain(svc);
    const c = await svc.create(PJ, { title: 'C' });
    await svc.update(b.id, { supersedesId: c.id });
    expect((await svc.get(a.id)).status).toBe('ACTIVE');
    expect((await svc.get(c.id)).status).toBe('SUPERSEDED');
    await svc.update(b.id, { supersedesId: null });
    expect((await svc.get(c.id)).status).toBe('ACTIVE');
  });

  it('次の決定がある間は「有効」に戻せない。他の項目は直せる', async () => {
    const { svc } = setup();
    const { a } = await chain(svc);
    await expect(svc.update(a.id, { status: 'ACTIVE' })).rejects.toThrow('次の決定');
    expect((await svc.update(a.id, { title: 'A2' })).title).toBe('A2');
    expect((await svc.update(a.id, { title: 'A3', status: 'SUPERSEDED' })).title).toBe('A3');
  });

  it('自分自身や、輪になるつなぎ方は断る', async () => {
    const { svc } = setup();
    const { a, b } = await chain(svc);
    await expect(svc.update(a.id, { supersedesId: a.id })).rejects.toThrow('自分');
    await expect(svc.update(a.id, { supersedesId: b.id })).rejects.toThrow('循環');
  });

  it('別のプロジェクトの決定は置き換えられない', async () => {
    const { svc } = setup();
    const other = await svc.create(OTHER, { title: 'よそ' });
    await expect(svc.create(PJ, { title: 'x', supersedesId: other.id })).rejects.toThrow('not found');
    expect((await svc.get(other.id)).status).toBe('ACTIVE');
  });

  it('最新の決定を消すと前の決定が有効に戻り、途中を消すと前後をつなぎ直す', async () => {
    const { svc } = setup();
    const { a, b } = await chain(svc);
    const c = await svc.create(PJ, { title: 'C', supersedesId: b.id });
    await svc.remove(b.id);
    expect((await svc.get(c.id)).supersedes).toMatchObject({ id: a.id });
    expect((await svc.get(a.id)).status).toBe('SUPERSEDED');
    await svc.remove(c.id);
    expect((await svc.get(a.id)).status).toBe('ACTIVE');
  });
});

describe('DecisionService.list', () => {
  it('新しく決まった順に並べる。日付のないものは最後', async () => {
    const { svc } = setup();
    await svc.create(PJ, { title: '日付なし' });
    await svc.create(PJ, { title: '古い', decidedAt: '2026-06-01' });
    await svc.create(PJ, { title: '最新の', decidedAt: '2026-07-01', status: 'TENTATIVE' });
    await svc.create(OTHER, { title: 'よそ', decidedAt: '2026-07-02' });
    expect((await svc.list(PJ, {})).map((r) => r.title)).toEqual(['最新の', '古い', '日付なし']);
    expect((await svc.list(PJ, { status: ['TENTATIVE'] })).map((r) => r.title)).toEqual(['最新の']);
  });
});
