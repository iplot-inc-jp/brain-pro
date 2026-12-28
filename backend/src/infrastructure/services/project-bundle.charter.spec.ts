import { ProjectBundleService } from './project-bundle.service';
import { FakePrisma } from './fake-prisma.for-spec';

const uid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const SRC = uid(1);
const DST = uid(2);

const details = {
  background: { trigger: '取引先の要請' },
  purpose: {
    goals: [{ id: 'g1', goal: '減少', metric: '件数', current: '10', target: '2', due: '3月' }],
  },
  resources: { money: { rows: [{ id: 'money', topic: '', asis: '', tobe: '', gap: '100万円' }] } },
};
const charter = {
  id: uid(20),
  projectId: SRC,
  background: '長い背景',
  purpose: '長い目的',
  budgetNote: '初期 1,800万円',
  scopeIn: '調達',
  scopeOut: '販売',
  details,
  sponsorStakeholderId: uid(10),
};

function setup() {
  const db = new FakePrisma();
  db.seed('organization', { id: uid(9), name: 'org', slug: 'org' });
  db.seed(
    'project',
    { id: SRC, organizationId: uid(9), name: 'P', slug: 'p' },
    { id: DST, organizationId: uid(9), name: 'Q', slug: 'q' },
  );
  db.seed('stakeholder', { id: uid(10), projectId: SRC, name: '田中' });
  db.seed('projectCharter', charter);
  return { db, svc: new ProjectBundleService(db as any) };
}

/** HTTP を通したのと同じ形にする。 */
const viaJson = (v: unknown): any => JSON.parse(JSON.stringify(v));
const inTarget = (db: FakePrisma) =>
  db.rows('projectCharter').filter((r: any) => r.projectId === DST) as any[];

describe('案件まるごとの出し入れ（背景・目的）', () => {
  it.each(['replace', 'merge'] as const)(
    '別の案件へ入れても（%s）、文章・小項目・表・人もの金・スポンサーが残る',
    async (mode) => {
      const { db, svc } = setup();
      const res = await svc.import(DST, viaJson(await svc.export(SRC)), mode, 'u');
      expect(res.warnings).toEqual([]);
      const [row, ...rest] = inTarget(db);
      expect(rest).toEqual([]);
      expect(row).toMatchObject({
        background: '長い背景', purpose: '長い目的', budgetNote: '初期 1,800万円',
        scopeIn: '調達', scopeOut: '販売', details,
      });
      const sponsor = db.rows('stakeholder').find((r: any) => r.projectId === DST) as any;
      expect(row.sponsorStakeholderId).toBe(sponsor.id);
    },
  );

  it.each(['replace', 'merge'] as const)(
    '別の案件へ入れても（%s）、判定者は、取込先の同じ人を指す',
    async (mode) => {
      const { db, svc } = setup();
      const bundle = viaJson(await svc.export(SRC));
      bundle.entities.charter[0].details.success = {
        criteria: [{ id: 'c1', criterion: '2件以下', method: '', judge: '監査役', timing: '', judgeIds: [uid(10), uid(99)] }],
      };
      const res = await svc.import(DST, bundle, mode, 'u');
      const person = db.rows('stakeholder').find((r: any) => r.projectId === DST) as any;
      expect(inTarget(db)[0].details.success.criteria).toEqual([
        { id: 'c1', criterion: '2件以下', method: '', judge: '監査役', timing: '', judgeIds: [person.id] },
      ]);
      // ファイルにも取り込み先にもいない人は外し、そのことを知らせる
      expect(res.warnings.join()).toContain('紐付けを解除しました');
    },
  );

  it.each(['replace', 'merge'] as const)(
    '別の案件へ入れても（%s）、人・もの・金の行は、取込先の同じ GAP につながる',
    async (mode) => {
      const { db, svc } = setup();
      db.seed('gapItem', { id: uid(30), projectId: SRC, businessArea: '在庫の画面' });
      const bundle = viaJson(await svc.export(SRC));
      const row = { id: 'r1', topic: '在庫のシステム', asis: '紙', tobe: '1つの画面', gap: '' };
      bundle.entities.charter[0].details.resources = { assets: { rows: [{ ...row, gapItemIds: [uid(30), uid(99)] }] } };
      const res = await svc.import(DST, bundle, mode, 'u');
      const gap = db.rows('gapItem').find((r: any) => r.projectId === DST) as any;
      expect(inTarget(db)[0].details.resources.assets.rows).toEqual([{ ...row, gapItemIds: [gap.id] }]);
      expect(res.warnings.join()).toContain('紐付けを解除しました');
    },
  );

  it('別の案件へ入れても、スコープの行は、取込先の同じ要求と GAP につながる', async () => {
    const { db, svc } = setup();
    db.seed('gapItem', { id: uid(30), projectId: SRC, businessArea: '在庫の画面' });
    db.seed('requirement', { id: uid(31), projectId: SRC, title: '在庫を1画面で見る' });
    const bundle = viaJson(await svc.export(SRC));
    const row = { id: 's1', kind: 'OUT', item: '販売管理', note: '' };
    bundle.entities.charter[0].details.scope = { items: [{ ...row, requirementIds: [uid(31), uid(99)], gapItemIds: [uid(30)] }] };
    await svc.import(DST, bundle, 'replace', 'u');
    const inDst = (model: string) => (db.rows(model).find((r: any) => r.projectId === DST) as any).id;
    expect(inTarget(db)[0].details.scope.items).toEqual([
      { ...row, requirementIds: [inDst('requirement')], gapItemIds: [inDst('gapItem')] },
    ]);
  });

  it('details を知らない古いファイルと、details が null のファイルを読める', async () => {
    for (const change of [
      (r: any) => delete r.details,
      (r: any) => { r.details = null; },
    ]) {
      const { db, svc } = setup();
      const bundle = viaJson(await svc.export(SRC));
      change(bundle.entities.charter[0]);
      const res = await svc.import(DST, bundle, 'replace', 'u');
      expect(res.warnings).toEqual([]);
      expect(inTarget(db)[0].background).toBe('長い背景');
      expect(inTarget(db)[0].details ?? null).toBeNull();
    }
  });

  it('古いファイルを同じ案件へ戻しても、あとから書いた小項目は消えない', async () => {
    const { db, svc } = setup();
    const bundle = viaJson(await svc.export(SRC));
    delete bundle.entities.charter[0].details;
    await svc.import(SRC, bundle, 'replace', 'u');
    expect((db.row('projectCharter', uid(20)) as any).details).toEqual(details);
  });

  it('手で直した壊れた形は落とし、文章は失わない', async () => {
    const { db, svc } = setup();
    const bundle = viaJson(await svc.export(SRC));
    bundle.entities.charter[0].details = {
      background: 'x',
      resources: { people: { asis: '3人', memo: 'y' } },
    };
    await svc.import(DST, bundle, 'replace', 'u');
    expect(inTarget(db)[0].background).toBe('長い背景');
    expect(inTarget(db)[0].details).toEqual({ resources: { people: { rows: [{ id: 'people', topic: '', asis: '3人', tobe: '', gap: '' }] } } });
  });

  it('「追加」で既に背景・目的がある案件へ入れると、空いている所だけが埋まる', async () => {
    const { db, svc } = setup();
    db.seed('projectCharter', {
      id: uid(21), projectId: DST, background: '元からの文章', purpose: '',
      details: { resources: { money: { asis: '元からの費用' } } },
    });
    const res = await svc.import(DST, viaJson(await svc.export(SRC)), 'merge', 'u');
    expect(inTarget(db)).toHaveLength(1);
    expect(inTarget(db)[0]).toMatchObject({
      id: uid(21),
      background: '元からの文章',
      purpose: '長い目的',
      details: {
        ...details,
        resources: { money: { rows: [{ id: 'money', topic: '', asis: '元からの費用', tobe: '', gap: '100万円' }] } },
      },
    });
    expect(inTarget(db)[0].sponsorStakeholderId).toBeTruthy();
    expect(res.counts.projectCharter).toBe(0);
    expect(res.warnings.join()).toContain('未記入の項目だけ');
  });

  it('スポンサーが決まっている案件へ「追加」しても、紐づけが外れたとは知らせない', async () => {
    const { db, svc } = setup();
    db.seed('stakeholder', { id: uid(11), projectId: DST, name: '鈴木' });
    db.seed('projectCharter', { id: uid(21), projectId: DST, background: 'x', sponsorStakeholderId: uid(11) });
    const file = viaJson(await svc.exportSection(SRC, 'charter'));
    const res = await svc.importSection(DST, 'charter', file, 'merge', 'u');
    expect((inTarget(db)[0]).sponsorStakeholderId).toBe(uid(11));
    expect(res.warnings.join()).not.toContain('紐づけ');
  });

  it('空いている所が無ければ、「追加」は既にある行を変えない', async () => {
    const { db, svc } = setup();
    await svc.import(DST, viaJson(await svc.export(SRC)), 'replace', 'u');
    const before = viaJson(inTarget(db));
    const res = await svc.import(DST, viaJson(await svc.export(DST)), 'merge', 'u');
    expect(viaJson(inTarget(db))).toEqual(before);
    expect(res.warnings.join()).not.toContain('未記入の項目だけ');
  });
});

describe('ページ単位の出し入れ（section: charter）', () => {
  it('details を含めて出し、同じ形で戻せる', async () => {
    const { db, svc } = setup();
    const file = viaJson(await svc.exportSection(SRC, 'charter'));
    expect(file.rows.projectCharter[0].details).toEqual(details);
    await db.projectCharter.update({
      where: { id: uid(20) },
      data: { details: { background: { trigger: '書き換えた' } } },
    });
    await svc.importSection(SRC, 'charter', file, 'replace', 'u');
    expect((db.row('projectCharter', uid(20)) as any).details).toEqual(details);
    expect((db.row('projectCharter', uid(20)) as any).sponsorStakeholderId).toBe(uid(10));
  });

  it('形の説明（JSON Schema）に details が載る', () => {
    const { svc } = setup();
    const section = svc.sectionJsonSchema('charter') as any;
    expect(
      section.properties.rows.properties.projectCharter.items.properties.details.properties,
    ).toHaveProperty('resources');
    const bundle = svc.getBundleSchema() as any;
    const items = bundle.properties.entities.properties;
    expect(items.charter.items.properties.details.properties).toHaveProperty('purpose');
    expect(items.tasks.items.properties).not.toHaveProperty('details');
  });
});
