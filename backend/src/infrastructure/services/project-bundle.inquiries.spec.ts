import { ProjectBundleService } from './project-bundle.service';
import { FakePrisma } from './fake-prisma.for-spec';

/**
 * 確認事項・ご意見（inquiries）と決定の記録（decisions）の書き出し・取り込み。
 * `ref` での更新そのものはエンジン側（project-bundle.records.spec）で確かめている。
 * 見本はすべて架空の会社のもの。
 */

const uid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const PJ = uid(1);
const OTHER = uid(2);

function setup() {
  const db = new FakePrisma();
  db.seed('organization', { id: uid(9), name: 'org', slug: 'org' });
  db.seed(
    'project',
    { id: PJ, organizationId: uid(9), name: 'P', slug: 'p' },
    { id: OTHER, organizationId: uid(9), name: 'Q', slug: 'q' },
  );
  return { db, svc: new ProjectBundleService(db as any) };
}

const viaJson = <T>(v: T): T => JSON.parse(JSON.stringify(v));

const run = (
  svc: ProjectBundleService,
  entities: Record<string, unknown[]>,
  mode: 'merge' | 'replace' = 'merge',
  pj = PJ,
) =>
  svc.import(
    pj,
    viaJson({ formatVersion: 1, project: { name: '', slug: '', description: null }, entities }) as any,
    mode,
    'u',
  );

const MEETING = { __model: 'meetingOccurrence', id: 'm1', title: '第3回 定例会', heldAt: '2026-04-10T01:00:00.000Z' };
const INQUIRY = {
  ref: 'Q-001',
  kind: 'QUESTION',
  title: '締め時間後の注文はどう扱いますか',
  body: '16時以降に届いた注文の扱いを教えてください',
  reason: '出荷日の計算に使うため',
  assumption: '翌営業日の扱い',
  category: '受注',
  department: '営業部',
  person: '山田',
  stakeholderName: '山田',
  priority: 'HIGH',
  dueDate: '2026-04-20',
  status: 'ANSWERED',
  answer: '翌営業日の扱いにする',
  answeredAt: '2026-04-10',
  response: null,
  declineReason: null,
  meetingTitle: '第3回 定例会',
  requirementCodes: ['REQ-001'],
  screenCodes: ['S-01'],
  source: { title: '質問表', date: '2026-04-01', place: '3行目' },
  confidence: 'CONFIRMED',
  order: 1,
};
const OLD = {
  ref: 'D-001', title: '締め時間は17時', detail: null, reason: null, rejected: null, decidedBy: '佐藤',
  decidedAt: '2026-03-01', status: 'SUPERSEDED', meetingTitle: null, supersedesRef: null, inquiryRef: null,
  requirementCodes: [], screenCodes: [], source: null, confidence: null, order: 1,
};
const NEW = {
  ...OLD, ref: 'D-002', title: '締め時間は16時', detail: '以降は翌営業日', reason: '出荷に間に合わないため',
  rejected: '17時のまま: 積み残しが出る', decidedAt: '2026-04-10', status: 'ACTIVE', meetingTitle: '第3回 定例会',
  supersedesRef: 'D-001', inquiryRef: 'Q-001', requirementCodes: ['REQ-001'], confidence: 'CONFIRMED', order: 2,
};
const ALL = {
  stakeholders: [{ __model: 'stakeholder', id: 's1', name: '山田' }],
  meetingRecords: [MEETING],
  inquiries: [INQUIRY],
  decisions: [OLD, NEW],
};

/** 案件ごとに変わる値（id・日時・案件）を除いた形。 */
const comparable = (bundle: any) => {
  const strip = (row: any) => {
    const out = { ...row };
    for (const k of ['id', 'projectId', 'createdAt', 'updatedAt', 'stakeholderId', 'meetingOccurrenceId', 'supersedesId', 'inquiryId']) delete out[k];
    return out;
  };
  return { inquiries: bundle.entities.inquiries.map(strip), decisions: bundle.entities.decisions.map(strip) };
};

const one = (db: FakePrisma, model: string, ref: string) => db.rows(model).find((r) => r.externalRef === ref)!;

describe('書き出し → 別の案件へ取り込み → 書き出し', () => {
  it.each(['merge', 'replace'] as const)('同じ内容になり、つながりも残る（%s）', async (mode) => {
    const { db, svc } = setup();
    expect((await run(svc, ALL)).warnings).toEqual([]);
    const first = viaJson(await svc.export(PJ));
    const res = await svc.import(OTHER, viaJson(first), mode, 'u');
    const second = viaJson(await svc.export(OTHER));

    expect(res.warnings).toEqual([]);
    expect(comparable(second)).toEqual(comparable(first));
    expect(second.entities.inquiries[0]).toMatchObject(INQUIRY);
    expect(second.entities.decisions[0]).toMatchObject(OLD);
    expect(second.entities.decisions[1]).toMatchObject(NEW);

    const here = (model: string) => db.rows(model).filter((r) => r.projectId === OTHER);
    const [oldRow, newRow] = here('decision');
    expect(newRow).toMatchObject({
      supersedesId: oldRow.id,
      inquiryId: here('inquiry')[0].id,
      meetingOccurrenceId: here('meetingOccurrence')[0].id,
    });
    expect(here('inquiry')[0].stakeholderId).toBe(here('stakeholder')[0].id);
  });

  it('DB が返す順番に関係なく、並び（order）の順で書き出す', async () => {
    const { svc } = setup();
    await run(svc, {
      inquiries: [3, 1, 2].map((n) => ({ ...INQUIRY, ref: `Q-${n}`, order: n, meetingTitle: undefined, stakeholderName: undefined })),
      decisions: [2, 1].map((n) => ({ ref: `D-${n}`, title: `決定${n}`, order: n })),
    });
    const out = viaJson(await svc.export(PJ)).entities as Record<string, Array<{ ref: string }>>;
    expect(out.inquiries.map((r) => r.ref)).toEqual(['Q-1', 'Q-2', 'Q-3']);
    expect(out.decisions.map((r) => r.ref)).toEqual(['D-1', 'D-2']);
  });

  it('ref の無い行（画面で足したもの）も同じ内容になり、同じ案件へ戻しても増えない', async () => {
    const { db, svc } = setup();
    db.seed('decision', { id: uid(20), projectId: PJ, title: '前', status: 'SUPERSEDED' }, { id: uid(21), projectId: PJ, title: '後', supersedesId: uid(20) });
    db.seed('inquiry', { id: uid(30), projectId: PJ, title: '質問' });
    const first = viaJson(await svc.export(PJ));
    await svc.import(OTHER, viaJson(first), 'merge', 'u');
    expect(comparable(viaJson(await svc.export(OTHER)))).toEqual(comparable(first));
    const res = await svc.import(PJ, viaJson(first), 'merge', 'u');
    expect(res.warnings).toEqual([]);
    expect(db.rows('decision').filter((r) => r.projectId === PJ)).toHaveLength(2);
    expect(db.rows('inquiry').filter((r) => r.projectId === PJ)).toHaveLength(1);
  });

  it('機能単位のファイルを別の案件へ入れると、会議と相手は名前で結ぶ', async () => {
    const { db, svc } = setup();
    await run(svc, ALL);
    const file = viaJson(await svc.exportSection(PJ, 'inquiries'));
    db.seed('meetingOccurrence', { id: uid(40), projectId: OTHER, title: '第3回　定例会' });
    db.seed('stakeholder', { id: uid(41), projectId: OTHER, name: '山田' });
    const res = await svc.importSection(OTHER, 'inquiries', { rows: file.rows }, 'merge', 'u');
    expect(res.warnings).toEqual([]);
    expect(db.rows('inquiry')[1]).toMatchObject({ meetingOccurrenceId: uid(40), stakeholderId: uid(41) });
  });
});

describe('同じ ref の再取り込み（merge）', () => {
  it('足さずに更新し、ファイルに無い項目とつながりは残す', async () => {
    const { db, svc } = setup();
    await run(svc, ALL);
    const before = { q: one(db, 'inquiry', 'Q-001'), d: one(db, 'decision', 'D-002') };
    const res = await run(svc, {
      inquiries: [{ ref: 'Q-001', status: 'NOT_NEEDED' }],
      decisions: [{ ref: 'D-002', title: '締め時間は15時' }],
    });
    expect(res).toMatchObject({ warnings: [], updated: { inquiry: 1, decision: 1 }, counts: { inquiry: 0, decision: 0 } });
    expect(one(db, 'inquiry', 'Q-001')).toEqual({ ...before.q, status: 'NOT_NEEDED', updatedAt: expect.anything() });
    expect(one(db, 'decision', 'D-002')).toEqual({ ...before.d, title: '締め時間は15時', updatedAt: expect.anything() });
  });

  it('つながりを null にすると外れる', async () => {
    const { db, svc } = setup();
    await run(svc, ALL);
    await run(svc, { inquiries: [{ ref: 'Q-001', meetingTitle: null, stakeholderName: '' }] });
    expect(one(db, 'inquiry', 'Q-001')).toMatchObject({ meetingOccurrenceId: null, stakeholderId: null });
  });
});

describe('前の決定（supersedesRef）', () => {
  it('ファイルの中の並びが逆でもつながり、前の決定は「置き換え済み」になる', async () => {
    const { db, svc } = setup();
    await run(svc, { decisions: [{ ref: 'B', title: '後', supersedesRef: 'A' }, { ref: 'A', title: '前' }] });
    expect(one(db, 'decision', 'B')).toMatchObject({ supersedesId: one(db, 'decision', 'A').id, status: 'ACTIVE' });
    expect(one(db, 'decision', 'A').status).toBe('SUPERSEDED');
  });

  it('もう入っている決定ともつながる。別の案件の同じ ref とはつながらない', async () => {
    const { db, svc } = setup();
    await run(svc, { decisions: [{ ref: 'A', title: '別の案件' }] }, 'merge', OTHER);
    await run(svc, { decisions: [{ ref: 'A', title: '前' }] });
    await run(svc, { decisions: [{ ref: 'B', title: '後', supersedesRef: 'A' }] });
    const mine = db.rows('decision').filter((r) => r.projectId === PJ);
    expect(mine[1].supersedesId).toBe(mine[0].id);
    expect(mine[0].status).toBe('SUPERSEDED');
    expect(db.rows('decision').find((r) => r.projectId === OTHER)!.status).toBe('ACTIVE');
  });

  it('見つからない ref・自分自身・輪は、つなげずに知らせる', async () => {
    const { db, svc } = setup();
    const res = await run(svc, {
      decisions: [
        { ref: 'A', title: 'a', supersedesRef: 'nai' },
        { ref: 'B', title: 'b', supersedesRef: 'B' },
        { ref: 'C', title: 'c', supersedesRef: 'D' },
        { ref: 'D', title: 'd', supersedesRef: 'C' },
      ],
    });
    expect(one(db, 'decision', 'A').supersedesId).toBeNull();
    expect(one(db, 'decision', 'B')).toMatchObject({ supersedesId: null, status: 'ACTIVE' });
    // 輪は 1 か所だけ外す
    const linked = ['C', 'D'].filter((ref) => one(db, 'decision', ref).supersedesId);
    expect(linked).toHaveLength(1);
    const text = res.warnings.join('\n');
    expect(text).toContain('nai');
    expect(text).toMatch(/自分自身/);
    expect(text).toMatch(/循環/);
  });
});

describe('会議（meetingTitle）', () => {
  it('同じ題名の会議が複数あれば、日付が同じものを選ぶ。選べなければ知らせて行は取り込む', async () => {
    const { db, svc } = setup();
    db.seed(
      'meetingOccurrence',
      { id: uid(40), projectId: PJ, title: '定例会', heldAt: new Date('2026-04-03T01:00:00Z') },
      { id: uid(41), projectId: PJ, title: '定例会', heldAt: new Date('2026-04-10T01:00:00Z') },
      { id: uid(42), projectId: OTHER, title: '別の案件の会議' },
    );
    const res = await run(svc, {
      decisions: [{ ref: 'A', title: 'a', meetingTitle: '定例会', decidedAt: '2026-04-10' }],
      inquiries: [
        { ref: '1', title: 'q1', meetingTitle: '定例会', source: { title: '議事録', date: '2026-04-03' } },
        { ref: '2', title: 'q2', meetingTitle: '定例会' },
        { ref: '3', title: 'q3', meetingTitle: '別の案件の会議' },
      ],
    });
    expect(one(db, 'decision', 'A').meetingOccurrenceId).toBe(uid(41));
    expect(db.rows('inquiry').map((r) => r.meetingOccurrenceId)).toEqual([uid(40), null, null]);
    const text = res.warnings.join('\n');
    expect(text).toMatch(/定例会.*複数/);
    expect(text).toMatch(/別の案件の会議/);
  });

  it('見つからない会議を書いても、すでにある紐づけは外さない', async () => {
    const { db, svc } = setup();
    await run(svc, ALL);
    const before = one(db, 'inquiry', 'Q-001').meetingOccurrenceId;
    await run(svc, { inquiries: [{ ref: 'Q-001', meetingTitle: 'ない会議' }] });
    expect(before).toBeTruthy();
    expect(one(db, 'inquiry', 'Q-001').meetingOccurrenceId).toBe(before);
  });
});

describe('値の受け取り方', () => {
  it('ref も id も無い行は飛ばして知らせる', async () => {
    const { db, svc } = setup();
    const res = await run(svc, { inquiries: [{ title: 'x' }, INQUIRY], decisions: [{ title: 'y' }] });
    expect(db.rows('inquiry')).toHaveLength(1);
    expect(db.rows('decision')).toHaveLength(0);
    expect(res.warnings.filter((w) => /1 件スキップしました/.test(w))).toHaveLength(2);
  });

  it('省略した項目は決まった値になり、並びはファイルの順で最後に足す', async () => {
    const { db, svc } = setup();
    db.seed('inquiry', { id: uid(30), projectId: PJ, title: '先にあるもの', order: 5 });
    await run(svc, { inquiries: [{ ref: '1', title: 'a' }, { ref: '2', title: 'b' }] });
    expect(one(db, 'inquiry', '1')).toMatchObject({ kind: 'QUESTION', status: 'DRAFT', priority: 'MEDIUM', confidence: null, order: 6 });
    expect(one(db, 'inquiry', '2').order).toBe(7);
    await run(svc, { inquiries: [{ ref: '1', title: 'a2' }] });
    expect(one(db, 'inquiry', '1').order).toBe(6);
  });

  it('文字だけの出どころ・番号、日付の書き方の違いを整え、知らない値は知らせる', async () => {
    const { db, svc } = setup();
    const res = await run(svc, {
      inquiries: [
        { ref: '1', title: ' a ', source: '打合せメモ', requirementCodes: 'REQ-1、REQ-2', dueDate: '2026/5/1', confidence: 'たぶん', kind: 'NANIKA' },
        { ref: '2', dueDate: '未定' },
      ],
    });
    expect(one(db, 'inquiry', '1')).toMatchObject({
      title: 'a', source: { title: '打合せメモ' }, requirementCodes: ['REQ-1', 'REQ-2'],
      dueDate: new Date('2026-05-01T00:00:00Z'), confidence: null, kind: 'QUESTION',
    });
    expect(one(db, 'inquiry', '2')).toMatchObject({ title: '2', dueDate: null });
    const text = res.warnings.join('\n');
    for (const field of ['confidence', 'kind', 'dueDate']) expect(text).toContain(field);
  });
});

it('形式の説明（JSON Schema）に、名前で書く項目がある', () => {
  const { svc } = setup();
  const props = (svc.getBundleSchema() as any).properties.entities.properties;
  expect(Object.keys(props.inquiries.items.properties)).toEqual(
    expect.arrayContaining(['ref', 'kind', 'meetingTitle', 'stakeholderName', 'source', 'confidence']),
  );
  expect(Object.keys(props.decisions.items.properties)).toEqual(
    expect.arrayContaining(['ref', 'supersedesRef', 'inquiryRef', 'meetingTitle', 'rejected']),
  );
});
