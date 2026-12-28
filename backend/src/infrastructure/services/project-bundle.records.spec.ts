import { ProjectBundleService } from './project-bundle.service';
import { FakePrisma } from './fake-prisma.for-spec';

/**
 * 画面仕様（screens）とナレッジ文書の追加項目、および `ref`（取り込み元の番号）の取り込み。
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

const SCREEN = {
  ref: 'SCR-001',
  code: 'S-01',
  name: '受注一覧',
  path: '/orders',
  purpose: 'その日に入った注文を確かめる',
  roleNames: ['営業事務'],
  status: 'DESIGNED',
  items: [{ name: '受注番号', type: '文字', required: true, description: '自動で採番' }],
  actions: [{ name: '検索', description: '条件に合う注文だけ出す' }],
  rules: ['取消済みは灰色で出す'],
  openQuestions: ['過去何年分を出すか'],
  requirementCodes: ['REQ-001'],
  flowNames: ['受注登録'],
  tableNames: ['orders'],
  source: { title: '画面設計書', date: '2026-02-10', place: '2章' },
  confidence: 'HYPOTHESIS',
  order: 1,
};

const DOC = {
  __model: 'knowledgeDocument',
  ref: 'doc-012',
  title: '受注業務ヒアリング',
  summary: '受注の流れ',
  contentText: '# 受注業務\n\n| 項目 | 内容 |\n|---|---|\n| 受付 | 電話 |\n',
  docDate: '2026-01-31',
  version: '第3版',
  isLatest: true,
  source: { title: '現場ヒアリング', date: '2026-01-31', place: '3章' },
  confidence: 'CONFIRMED',
};

/** 案件ごとに変わる値（id・日時・案件）を除いた形。 */
const comparable = (bundle: any) => {
  const strip = (row: any) => {
    const { id, projectId, createdAt, updatedAt, ...rest } = row;
    void id; void projectId; void createdAt; void updatedAt;
    return rest;
  };
  return { screens: bundle.entities.screens.map(strip), knowledge: bundle.entities.knowledge.map(strip) };
};

describe('書き出し → 別の案件へ取り込み → 書き出し', () => {
  it.each(['merge', 'replace'] as const)('画面とナレッジ文書が同じ内容になる（%s）', async (mode) => {
    const { svc } = setup();
    await run(svc, { screens: [SCREEN, { ...SCREEN, ref: 'SCR-002', code: 'S-02', source: null, confidence: null }], knowledge: [DOC] });
    const first = viaJson(await svc.export(PJ));
    const res = await svc.import(OTHER, viaJson(first), mode, 'u');
    const second = viaJson(await svc.export(OTHER));

    expect(res.warnings).toEqual([]);
    expect(comparable(second)).toEqual(comparable(first));
    expect(second.entities.screens).toHaveLength(2);
    expect(second.entities.screens[0]).toMatchObject(SCREEN);
    expect(second.entities.knowledge[0]).toMatchObject(DOC);
    // DB の列名ではなく、取り込みファイルの名前（ref）で出す
    expect(second.entities.screens[0]).not.toHaveProperty('externalRef');
  });

  it('機能単位の書き出しと取り込みでも同じ', async () => {
    const { svc } = setup();
    await run(svc, { screens: [SCREEN] });
    const file = viaJson(await svc.exportSection(PJ, 'screens'));
    expect(file.rows.screen[0]).toMatchObject(SCREEN);
    await svc.importSection(OTHER, 'screens', { rows: file.rows }, 'merge', 'u');
    const again = viaJson(await svc.exportSection(OTHER, 'screens'));
    expect(again.rows.screen[0]).toMatchObject(SCREEN);
  });

  it('画像の本体は入らないことを知らせる', async () => {
    const { db, svc } = setup();
    await run(svc, { screens: [SCREEN] });
    const screenId = db.rows('screen')[0].id;
    db.seed('screenImage', { id: uid(50), projectId: PJ, screenId, blobUrl: 'https://blob/x', filename: 'S-01.png', mimeType: 'image/png' });
    const bundle = await svc.export(PJ);
    expect(bundle.warnings!.join()).toMatch(/画面の画像 1 枚/);
    expect(JSON.stringify(bundle)).not.toContain('https://blob/x');
  });
});

describe('同じ ref の再取り込み（merge）', () => {
  it('画面は足さずに更新し、ファイルに無い項目は残す', async () => {
    const { db, svc } = setup();
    const first = await run(svc, { screens: [SCREEN] });
    expect(first.counts.screen).toBe(1);
    const id = db.rows('screen')[0].id;
    db.seed('screenImage', { id: uid(50), projectId: PJ, screenId: id, blobUrl: 'https://blob/x', filename: 'S-01.png', mimeType: 'image/png' });

    const res = await run(svc, { screens: [{ ref: 'SCR-001', code: 'S-01', name: '受注の一覧', status: 'BUILT', items: [] }] });

    expect(db.rows('screen')).toHaveLength(1);
    expect(db.row('screen', id)).toMatchObject({ name: '受注の一覧', status: 'BUILT', items: [], purpose: SCREEN.purpose, rules: SCREEN.rules });
    expect(db.rows('screenImage')).toHaveLength(1);
    expect(res.updated).toEqual({ screen: 1 });
    expect(res.counts.screen).toBe(0);
    expect(res.warnings).toEqual([]);
  });

  it('ナレッジ文書の保管場所は、書き出さず、ファイルに書いてあっても取り込まない', async () => {
    const { db, svc } = setup();
    const stored = 'private-file:ingestion/p/a.pdf';
    db.seed('knowledgeDocument', { id: uid(60), projectId: PJ, title: '手順書', sourceType: 'UPLOAD', blobUrl: stored });
    const bundle = viaJson(await svc.export(PJ));
    expect(JSON.stringify(bundle)).not.toContain('private-file');

    // 書き出したものを戻しても、元のファイルとのつながりは切れない
    await svc.import(PJ, bundle as any, 'replace', 'u');
    expect(db.row('knowledgeDocument', uid(60))?.blobUrl).toBe(stored);

    // ほかのプロジェクトのファイルを指す場所を書いても、開けるようにはならない。外のサイトへのリンクは残す
    const link = 'https://docs.example.com/a.pdf';
    const other = 'https://s.public.blob.vercel-storage.com/ingestion/p/a.pdf';
    await run(svc, { knowledge: [stored, other, link].map((blobUrl, i) => ({ ...DOC, ref: `X-${i}`, title: `d${i}`, blobUrl })) }, 'merge', OTHER);
    const made = db.rows('knowledgeDocument').filter((d) => d.projectId === OTHER);
    expect(made.map((d) => d.blobUrl ?? null)).toEqual([null, null, link]);
  });

  it('ナレッジ文書も更新し、書き出したファイル（id が違う）からでも増えない', async () => {
    const { db, svc } = setup();
    await run(svc, { knowledge: [DOC] });
    const bundle = viaJson(await svc.export(PJ));
    await svc.import(OTHER, viaJson(bundle), 'merge', 'u');
    bundle.entities.knowledge[0].contentText = '# 直した本文';
    await svc.import(OTHER, viaJson(bundle), 'merge', 'u');
    await svc.import(PJ, viaJson(bundle), 'merge', 'u');

    const docs = db.rows('knowledgeDocument');
    expect(docs).toHaveLength(2);
    expect(docs.map((d) => d.contentText)).toEqual(['# 直した本文', '# 直した本文']);
    expect(docs[0]).toMatchObject({ externalRef: 'doc-012', sourceType: 'UPLOAD', docDate: new Date('2026-01-31T00:00:00Z') });
  });

  it('更新した文書への紐づけ（言及）は、既存の文書の id に付く', async () => {
    const { db, svc } = setup();
    await run(svc, { knowledge: [DOC] });
    const docId = db.rows('knowledgeDocument')[0].id;
    await run(svc, {
      knowledge: [
        { ...DOC, id: 'd' },
        { __model: 'knowledgeNode', id: 'n', type: 'TAG', label: '受注', normalizedLabel: '受注' },
        { __model: 'knowledgeMention', id: 'm', documentId: 'd', nodeId: 'n' },
      ],
    });
    expect(db.rows('knowledgeDocument')).toHaveLength(1);
    expect(db.rows('knowledgeMention')[0].documentId).toBe(docId);
  });

  it('別の案件の同じ ref には触れない', async () => {
    const { db, svc } = setup();
    await run(svc, { screens: [SCREEN], knowledge: [DOC] }, 'merge', OTHER);
    await run(svc, { screens: [{ ...SCREEN, name: '別' }], knowledge: [{ ...DOC, title: '別' }] });
    expect(db.rows('screen').filter((s) => s.projectId === OTHER)[0].name).toBe(SCREEN.name);
    expect(db.rows('knowledgeDocument').filter((s) => s.projectId === OTHER)[0].title).toBe(DOC.title);
    expect(db.rows('screen')).toHaveLength(2);
  });

  it('同じ ref がファイルの中に2回あれば、先の行にまとめて知らせる', async () => {
    const { db, svc } = setup();
    const res = await run(svc, { screens: [SCREEN, { ...SCREEN, code: 'S-09' }] });
    expect(db.rows('screen')).toHaveLength(1);
    expect(res.warnings.join()).toMatch(/重複していたため、1 件/);
  });

  it('externalRef と書いたファイルや、数字の ref も受け取る', async () => {
    const { db, svc } = setup();
    const { ref, ...rest } = SCREEN;
    void ref;
    await run(svc, { screens: [{ ...rest, externalRef: '12' }] });
    await run(svc, { screens: [{ ...rest, ref: 12, name: '改' }] });
    expect(db.rows('screen')).toHaveLength(1);
    expect(db.rows('screen')[0]).toMatchObject({ externalRef: '12', name: '改' });
  });
});

describe('置換（replace）', () => {
  it('同じ ref の行は id を保って更新し、ファイルに無い画面は消す。消える画像は件数を知らせる', async () => {
    const { db, svc } = setup();
    await run(svc, { screens: [SCREEN, { ...SCREEN, ref: 'SCR-002', code: 'S-02' }] });
    const [a, b] = db.rows('screen');
    db.seed('screenImage', { id: uid(50), projectId: PJ, screenId: b.id, blobUrl: 'https://blob/x', filename: 'S-02.png', mimeType: 'image/png' });
    const res = await run(svc, { screens: [{ ...SCREEN, name: '改' }] }, 'replace');
    expect(db.rows('screen').map((s) => [s.id, s.name])).toEqual([[a.id, '改']]);
    expect(res.warnings.join()).toMatch(/画面の画像.*1 件/);
  });
});

describe('画面 ID（code）', () => {
  it('手で作った同じ画面 ID の画面は上書きせず、知らせる', async () => {
    const { db, svc } = setup();
    db.seed('screen', { id: uid(60), projectId: PJ, code: 'S-01', name: '手で書いた画面' });
    const res = await run(svc, { screens: [SCREEN, { ...SCREEN, ref: 'SCR-002', code: 'S-02' }] });
    expect(db.row('screen', uid(60))!.name).toBe('手で書いた画面');
    expect(db.rows('screen')).toHaveLength(2);
    expect(res.warnings.join()).toMatch(/画面 ID が同じ/);
    expect(res.warnings.join()).toContain('S-01');
  });

  it('ref の無い画面を同じ案件へ戻しても増えず、警告もしない', async () => {
    const { db, svc } = setup();
    db.seed('screen', { id: uid(60), projectId: PJ, code: 'S-01', name: '一覧' });
    const res = await svc.import(PJ, viaJson(await svc.export(PJ)), 'merge', 'u');
    expect(db.rows('screen')).toHaveLength(1);
    expect(res.warnings).toEqual([]);
  });

  it('code が無ければ ref を使う', async () => {
    const { db, svc } = setup();
    await run(svc, { screens: [{ ref: 'S-07', name: '出荷' }] });
    expect(db.rows('screen')[0]).toMatchObject({ code: 'S-07', name: '出荷', status: 'PLANNED', items: [] });
  });
});

describe('値の受け取り方', () => {
  it('id も ref も無い行は飛ばして知らせ、他の行は取り込む', async () => {
    const { db, svc } = setup();
    const res = await run(svc, { screens: [{ code: 'S-01', name: 'x' }, SCREEN] });
    expect(db.rows('screen')).toHaveLength(1);
    expect(res.warnings.join()).toMatch(/1 件スキップしました/);
  });

  it('文字だけの source・items、知らない status・confidence を整える', async () => {
    const { db, svc } = setup();
    const res = await run(svc, {
      screens: [{ ref: '1', code: 'S-01', name: 'x', source: '打合せメモ', items: ['受注番号', { name: '数量', required: 'はい' }, {}], status: '完成', confidence: 'たぶん', roleNames: '営業' }],
      knowledge: [{ ...DOC, docDate: '2026/1/5', confidence: 'NG' }, { ...DOC, ref: 'doc-9', docDate: '不明' }],
    });
    expect(db.rows('screen')[0]).toMatchObject({
      source: { title: '打合せメモ' },
      items: [
        { name: '受注番号', type: '', required: false, description: '' },
        { name: '数量', type: '', required: true, description: '' },
      ],
      status: 'PLANNED',
      confidence: null,
      roleNames: ['営業'],
    });
    expect(db.rows('knowledgeDocument').map((d) => d.docDate?.toISOString() ?? null)).toEqual(['2026-01-05T00:00:00.000Z', null]);
    const text = res.warnings.join('\n');
    expect(text).toMatch(/status/);
    expect(text).toMatch(/confidence/);
    expect(text).toMatch(/docDate/);
  });
});

describe('形式の説明（JSON Schema）', () => {
  it('ref があれば id は要らないことと、画面の項目が分かる', () => {
    const { svc } = setup();
    const schema: any = svc.getBundleSchema();
    const item = schema.properties.entities.properties.screens.items;
    expect(item.required ?? []).not.toContain('id');
    expect(item.anyOf).toEqual([{ required: ['id'] }, { required: ['ref'] }]);
    expect(Object.keys(item.properties)).toEqual(expect.arrayContaining(['ref', 'code', 'items', 'status', 'confidence', 'source']));
    expect(svc.sectionJsonSchema('screens')).toHaveProperty('properties.rows.properties.screen.items.properties.ref');
  });
});
