import { BadRequestException, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  EXCLUDED_PROJECT_MODELS,
  ProjectBundleService,
  SECTIONS,
} from './project-bundle.service';
import { FakePrisma } from './fake-prisma.for-spec';
import { describeRowError } from './project-bundle-import';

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

/** HTTP を通したのと同じ形（日時が文字列）にする。 */
const viaJson = <T>(v: T): T => JSON.parse(JSON.stringify(v));

/** 参照が一通りそろった小さなプロジェクト。 */
function seedProject(db: FakePrisma) {
  db.seed('projectPhase', { id: uid(10), projectId: PJ, kind: 'TOBE' });
  db.seed('subProject', { id: uid(11), projectId: PJ, name: '受注' });
  db.seed('role', { id: uid(12), projectId: PJ, name: '営業', subProjectId: uid(11) });
  db.seed(
    'businessFlow',
    { id: uid(20), projectId: PJ, name: 'ASIS', laneHeights: { [uid(12)]: 240 } },
    { id: uid(21), projectId: PJ, name: 'TOBE', kind: 'TOBE', asisFlowId: uid(20) },
    { id: uid(22), projectId: PJ, name: '子', parentId: uid(20) },
  );
  db.seed(
    'flowNode',
    { id: uid(30), flowId: uid(20), label: '受付', positionX: 0, positionY: 0, roleId: uid(12), childFlowId: uid(22) },
    { id: uid(31), flowId: uid(20), label: '登録', positionX: 200, positionY: 0 },
  );
  db.seed('flowEdge', { id: uid(35), flowId: uid(20), sourceNodeId: uid(30), targetNodeId: uid(31) });
  db.seed('flowNodeScreen', { id: uid(36), nodeId: uid(30), slug: '/orders', label: '受注一覧' });
  db.seed('table', { id: uid(40), projectId: PJ, name: 'orders' });
  db.seed('column', { id: uid(41), tableId: uid(40), name: 'id' });
  db.seed('crudMapping', { id: uid(42), columnId: uid(41), roleId: uid(12), operation: 'CREATE', flowId: uid(20), flowNodeId: uid(30) });
  db.seed('gapItem', { id: uid(50), projectId: PJ, businessArea: '受注', asisFlowId: uid(20), asisNodeId: uid(30) });
  db.seed('kpi', { id: uid(55), projectId: PJ, name: 'KPI', asisFlowId: uid(20), tobeFlowId: uid(21) });
  db.seed(
    'task',
    { id: uid(60), projectId: PJ, title: 'epic', issueType: 'EPIC' },
    { id: uid(61), projectId: PJ, title: 'story', epicId: uid(60), gapItemId: uid(50), subProjectId: uid(11), sourceKey: 'JIRA:A-1' },
  );
  db.seed('attachment', {
    id: uid(70), projectId: PJ, taskId: uid(61), filename: 'a.png', mimeType: 'image/png',
    url: `/api/attachments/${uid(70)}/file`, size: 3, data: Buffer.from('abc'), blobUrl: 'https://blob/x',
  });
  db.seed('diagramElement', { id: uid(75), projectId: PJ, diagramKind: 'FLOW', diagramId: uid(20), attachmentId: uid(70) });
  db.seed('glossaryTerm', { id: uid(80), projectId: PJ, name: '受注', termCode: 'CPT-001' });
  db.seed('glossaryTermMapping', { id: uid(81), termId: uid(80), value: 'orders' });
}

const importAll = (svc: ProjectBundleService, pj: string, bundle: any, mode: 'replace' | 'merge') =>
  svc.import(pj, viaJson(bundle), mode, 'user');

describe('SECTIONS と schema.prisma の突き合わせ', () => {
  const lower = (s: string) => s[0].toLowerCase() + s.slice(1);
  const dmmf = Prisma.dmmf.datamodel.models;
  const specs = SECTIONS.flatMap((s) => s.models);
  const svc = new ProjectBundleService({} as any) as any;

  it('プロジェクト配下のモデルは、取り込み対象か「対象外の理由」のどちらかに必ず載っている', () => {
    const known = new Set([...specs.map((m) => m.model), ...Object.keys(EXCLUDED_PROJECT_MODELS)]);
    const missing = dmmf
      .filter((m) => m.fields.some((f) => f.name === 'projectId'))
      .map((m) => lower(m.name))
      .filter((n) => !known.has(n));
    expect(missing).toEqual([]);
  });

  it('外部キーはすべて宣言され、参照先が schema.prisma と一致する', () => {
    const wrong: string[] = [];
    for (const spec of specs) {
      const model = dmmf.find((m) => lower(m.name) === spec.model)!;
      const declared = new Set([
        ...(spec.fks ?? []).map((f) => f.field),
        ...(spec.deferredFks ?? []),
      ]);
      for (const f of model.fields) {
        const from = f.relationFromFields?.[0];
        if (!from || from === 'projectId') continue;
        if (!declared.has(from)) wrong.push(`${spec.model}.${from}: 宣言なし`);
        else if (svc.fkTargetModel(spec.model, from) !== lower(f.type)) {
          wrong.push(`${spec.model}.${from}: 参照先が違う`);
        }
      }
    }
    expect(wrong).toEqual([]);
  });

  it('参照先のモデルは、参照するモデルより前に並んでいる', () => {
    const order = specs.map((m) => m.model);
    for (const spec of specs) {
      for (const { field, target } of svc.staticRefs(spec)) {
        if (spec.deferredFks?.includes(field)) continue;
        expect([spec.model, field, order.indexOf(target) < order.indexOf(spec.model)]).toEqual([spec.model, field, true]);
      }
    }
  });
});

describe('ProjectBundleService.import（replace: 同じプロジェクトへ戻す）', () => {
  it('変更が無ければ何も壊さない（id・ファイル本体・紐づけが残る）', async () => {
    const { db, svc } = setup();
    seedProject(db);
    const before = viaJson(
      Object.fromEntries(SECTIONS.flatMap((s) => s.models).map((m) => [m.model, db.rows(m.model)])),
    );
    const res = await importAll(svc, PJ, await svc.export(PJ), 'replace');
    const after = viaJson(
      Object.fromEntries(SECTIONS.flatMap((s) => s.models).map((m) => [m.model, db.rows(m.model)])),
    );
    expect(after).toEqual(before);
    expect(res.warnings).toEqual([]);
    expect(res.counts).toMatchObject({ task: 2, flowNode: 2, attachment: 1, glossaryTerm: 1 });
  });

  it('ファイルの内容に合わせて、変えた行を戻し・消した行を作り直し・増えた行を消す', async () => {
    const { db, svc } = setup();
    seedProject(db);
    const bundle = viaJson(await svc.export(PJ));
    await db.role.update({ where: { id: uid(12) }, data: { name: '改名後' } });
    await db.task.delete({ where: { id: uid(60) } });
    db.seed('task', { id: uid(65), projectId: PJ, title: '後から追加' });

    const res = await importAll(svc, PJ, bundle, 'replace');
    expect(db.row('role', uid(12))!.name).toBe('営業');
    expect(db.row('task', uid(65))).toBeUndefined();
    expect(db.row('task', uid(60))).toMatchObject({ title: 'epic' });
    expect(db.row('task', uid(61))!.epicId).toBe(uid(60));
    expect(res.counts.task).toBe(2);
  });

  it('ファイルに無い添付ファイルも残す。紐づけ先が消えるときは紐づけだけ外す', async () => {
    const { db, svc } = setup();
    seedProject(db);
    const bundle = viaJson(await svc.export(PJ));
    bundle.entities.attachments = [];
    bundle.entities.tasks = [];
    const res = await importAll(svc, PJ, bundle, 'replace');
    expect(db.row('attachment', uid(70))).toMatchObject({ taskId: null, blobUrl: 'https://blob/x' });
    expect(db.row('attachment', uid(70))!.data).toEqual(Buffer.from('abc'));
    expect(res.warnings.join()).toContain('添付ファイル 1 件は残しましたが');
  });

  it('古いファイル（後から増えた機能を含まない）では、その機能に触れない', async () => {
    const { db, svc } = setup();
    seedProject(db);
    const bundle = viaJson(await svc.export(PJ));
    for (const key of ['glossary', 'dataSourceLocations', 'flowExtras', 'meetingRecords', 'overviewMatrices', 'imageBoards', 'diagramElements']) {
      delete bundle.entities[key];
    }
    const res = await importAll(svc, PJ, bundle, 'replace');
    expect(db.rows('glossaryTerm')).toHaveLength(1);
    expect(db.rows('flowNodeScreen')).toHaveLength(1);
    expect(db.rows('diagramElement')).toHaveLength(1);
    expect(res.warnings.join()).toMatch(/変更していません: .*用語集/);
  });

  it('消える親フローの子がファイルに残っていれば、連鎖削除から守る', async () => {
    const { db, svc } = setup();
    seedProject(db);
    const bundle = viaJson(await svc.export(PJ));
    db.seed('businessFlow', { id: uid(29), projectId: PJ, name: '後から作った親' });
    await db.businessFlow.update({ where: { id: uid(22) }, data: { parentId: uid(29) } });
    db.seed('attachment', { id: uid(71), projectId: PJ, flowId: uid(22), filename: 'b', mimeType: 'x', url: 'x', data: Buffer.from('b') });
    await importAll(svc, PJ, bundle, 'replace');
    expect(db.row('businessFlow', uid(29))).toBeUndefined();
    expect(db.row('businessFlow', uid(22))).toMatchObject({ parentId: uid(20) });
    expect(db.row('attachment', uid(71))).toMatchObject({ flowId: uid(22) });
  });

  it('必須の参照先ごと連鎖削除された行は、同じ id で作り直す', async () => {
    const { db, svc } = setup();
    seedProject(db);
    const bundle = viaJson(await svc.export(PJ));
    db.seed('table', { id: uid(49), projectId: PJ, name: 'temp' });
    await db.column.update({ where: { id: uid(41) }, data: { tableId: uid(49) } });
    await importAll(svc, PJ, bundle, 'replace');
    expect(db.row('column', uid(41))).toMatchObject({ tableId: uid(40) });
    expect(db.row('crudMapping', uid(42))).toMatchObject({ columnId: uid(41) });
  });

  it('保存できない行があっても残りは保存され、件数は実際に保存された分だけになる', async () => {
    const { db, svc } = setup();
    seedProject(db);
    const bundle = viaJson(await svc.export(PJ));
    bundle.entities.tasks.push(
      { __model: 'task', id: 'new-1', title: 'ok', projectId: PJ },
      { __model: 'task', id: 'new-2', title: 'だめな行', status: 'NO_SUCH', projectId: PJ },
      { __model: 'task', id: 'new-3', title: '重複', sourceKey: 'JIRA:A-1', projectId: PJ },
    );
    const res = await importAll(svc, PJ, bundle, 'replace');
    expect(res.counts.task).toBe(db.rows('task').length);
    expect(db.rows('task').map((t) => t.title).sort()).toEqual(['epic', 'ok', 'story']);
    expect(res.warnings.join('\n')).toMatch(/1 件を取込できませんでした（task \/ 例: だめな行）/);
    expect(db.rows('knowledgeNode')).toEqual([]);
  });

  it.each(['replace', 'merge'] as const)(
    'ファイル内で値が重なった行を1件にまとめたら、そのことを知らせる（%s）',
    async (mode) => {
      const { db, svc } = setup();
      seedProject(db);
      const bundle = viaJson(await svc.export(PJ));
      bundle.entities.tasks.push(
        { __model: 'task', id: 'new-3', title: '先', sourceKey: 'JIRA:B-1', projectId: PJ },
        { __model: 'task', id: 'new-4', title: '重複', sourceKey: 'JIRA:B-1', projectId: PJ },
      );
      const target = mode === 'replace' ? PJ : OTHER;
      const res = await importAll(svc, target, bundle, mode);
      expect(db.rows('task').filter((t) => t.projectId === target)).toHaveLength(3);
      expect(res.warnings.join('\n')).toMatch(/同じ値の行がファイル内で重複していたため、1 件を先の行に統合しました（task \/ 例: 重複）/);
    },
  );

  it('合流で取り込み先の行を使い回すだけなら、重複の警告は出さない', async () => {
    const { db, svc } = setup();
    seedProject(db);
    const bundle = viaJson(await svc.export(PJ));
    await importAll(svc, OTHER, bundle, 'merge');
    const res = await importAll(svc, OTHER, bundle, 'merge');
    expect(res.warnings.join('\n')).not.toMatch(/重なって/);
  });

  it('途中で接続が切れたら成功を返さず、何も変えない', async () => {
    const { db, svc } = setup();
    seedProject(db);
    const bundle = viaJson(await svc.export(PJ));
    bundle.entities.tasks = [{ __model: 'task', id: 'x1', title: 't', projectId: PJ }];
    db.task.createMany = () => Promise.reject(Object.assign(new Error('closed'), { code: 'P2028' }));
    await expect(importAll(svc, PJ, bundle, 'replace')).rejects.toThrow('closed');
    expect(db.rows('task')).toHaveLength(2);
  });

  it('名前を付け替えた行どうしが @@unique でぶつからない', async () => {
    const { db, svc } = setup();
    db.seed('role', { id: uid(12), projectId: PJ, name: 'A' }, { id: uid(13), projectId: PJ, name: 'B' });
    const bundle = viaJson(await svc.export(PJ));
    await db.role.update({ where: { id: uid(13) }, data: { name: 'C' } });
    await db.role.update({ where: { id: uid(12) }, data: { name: 'B' } });
    db.seed('role', { id: uid(14), projectId: PJ, name: 'A' });
    const res = await importAll(svc, PJ, bundle, 'replace');
    expect(db.rows('role').map((r) => [r.id, r.name])).toEqual([[uid(12), 'A'], [uid(13), 'B']]);
    expect(res.warnings).toEqual([]);
  });

  it('行の種類が分からないファイルでは、何も消さずに 400 を返す', async () => {
    const { db, svc } = setup();
    seedProject(db);
    const bundle = viaJson(await svc.export(PJ));
    delete bundle.entities.tasks[0].__model;
    await expect(importAll(svc, PJ, bundle, 'replace')).rejects.toBeInstanceOf(BadRequestException);
    expect(db.rows('task')).toHaveLength(2);
  });
});

describe('ProjectBundleService.import（別のプロジェクトへ）', () => {
  it('すべての紐づけを新しい id に付け替える', async () => {
    const { db, svc } = setup();
    seedProject(db);
    const res = await importAll(svc, OTHER, await svc.export(PJ), 'merge');
    const of = (model: string, pick: (r: any) => boolean) => db.rows(model).filter(pick)[0];
    const flow = of('businessFlow', (r) => r.projectId === OTHER && r.name === 'ASIS');
    const tobe = of('businessFlow', (r) => r.projectId === OTHER && r.name === 'TOBE');
    const role = of('role', (r) => r.projectId === OTHER);
    const node = of('flowNode', (r) => r.flowId === flow.id && r.label === '受付');
    const epic = of('task', (r) => r.projectId === OTHER && r.title === 'epic');
    expect(flow.laneHeights).toEqual({ [role.id]: 240 });
    expect(of('kpi', (r) => r.projectId === OTHER)).toMatchObject({ asisFlowId: flow.id, tobeFlowId: tobe.id });
    expect(of('task', (r) => r.projectId === OTHER && r.title === 'story')).toMatchObject({
      epicId: epic.id,
      gapItemId: of('gapItem', (r) => r.projectId === OTHER).id,
      subProjectId: of('subProject', (r) => r.projectId === OTHER).id,
    });
    expect(of('flowNodeScreen', (r) => r.nodeId === node.id)).toMatchObject({ slug: '/orders', label: '受注一覧' });
    const file = of('attachment', (r) => r.projectId === OTHER);
    expect(file).toMatchObject({ data: null, blobUrl: null, url: `/api/attachments/${file.id}/file` });
    expect(of('diagramElement', (r) => r.projectId === OTHER)).toMatchObject({ diagramId: flow.id, attachmentId: file.id });
    expect(res.warnings.join()).toContain('本体はファイルに含まれない');
    // 元のプロジェクトは変わらない
    expect(db.rows('task').filter((t) => t.projectId === PJ)).toHaveLength(2);
  });

  it('別プロジェクトの行を指す参照は書き込まない', async () => {
    const { db, svc } = setup();
    seedProject(db);
    const res = await svc.importSection(
      OTHER, 'tasks', { rows: { task: [{ id: 't1', title: 'x', gapItemId: uid(50) }] } }, 'merge', 'u',
    );
    expect(db.rows('task').find((t) => t.projectId === OTHER)!.gapItemId).toBeNull();
    expect(res.warnings.join()).toContain('紐付けを解除しました（task.gapItemId）');
  });
});

describe('ProjectBundleService.import（merge）', () => {
  it('既存と同じキーの行は流用し、後続の行も保存する', async () => {
    const { db, svc } = setup();
    seedProject(db);
    db.seed('dfdDiagram', { id: uid(90), projectId: PJ, flowId: null, title: 'L1' });
    const res = await importAll(svc, PJ, await svc.export(PJ), 'merge');
    expect(db.rows('role')).toHaveLength(1);
    expect(db.rows('dfdDiagram')).toHaveLength(1);
    expect(db.rows('attachment')).toHaveLength(1);
    expect(db.rows('task').filter((t) => t.sourceKey === 'JIRA:A-1')).toHaveLength(1);
    expect(res.counts.task).toBe(1); // epic だけ増える
    expect(db.rows('task')).toHaveLength(3);
  });
});

describe('DFD の出し入れ', () => {
  const LEGACY_INDEX =
    'CREATE UNIQUE INDEX IF NOT EXISTS "dfd_diagrams_project_l1_unique" ON "dfd_diagrams" ("project_id") WHERE "flow_id" IS NULL';

  function seedDfds(db: FakePrisma) {
    db.seed('businessFlow', { id: uid(20), projectId: PJ, name: '受注' });
    db.seed(
      'dfdDiagram',
      { id: uid(100), projectId: PJ, title: '全体' },
      { id: uid(101), projectId: PJ, title: '受注まわり', isExtra: true, order: 0 },
      { id: uid(102), projectId: PJ, title: '出荷まわり', isExtra: true, order: 1 },
      { id: uid(103), projectId: PJ, flowId: uid(20), title: '受注' },
    );
    for (const [i, diagramId] of [uid(100), uid(101), uid(102), uid(103)].entries()) {
      db.seed(
        'dfdNode',
        { id: uid(110 + i), diagramId, kind: 'FUNCTION', label: `a${i}` },
        { id: uid(120 + i), diagramId, kind: 'EXTERNAL_ENTITY', label: `b${i}` },
      );
      db.seed('dfdFlow', { id: uid(130 + i), diagramId, sourceNodeId: uid(110 + i), targetNodeId: uid(120 + i), dataItem: `f${i}` });
      db.seed('dfdAnnotation', { id: uid(140 + i), diagramId, text: `t${i}` });
      db.seed('diagramElement', { id: uid(150 + i), projectId: PJ, diagramKind: 'DFD', diagramId, text: `e${i}` });
    }
  }
  /** 図ごとの [題名, 追加か, ノード, 矢印, 付箋, 画像] */
  const shape = (db: FakePrisma, projectId: string) =>
    db.rows('dfdDiagram').filter((d) => d.projectId === projectId).map((d) => {
      const of = (model: string, field: string) =>
        db.rows(model).filter((r) => r.diagramId === d.id).map((r) => r[field]).join();
      return [d.title, d.isExtra, of('dfdNode', 'label'), of('dfdFlow', 'dataItem'), of('dfdAnnotation', 'text'), of('diagramElement', 'text')];
    });
  const FULL = [
    ['全体', false, 'a0,b0', 'f0', 't0', 'e0'],
    ['受注まわり', true, 'a1,b1', 'f1', 't1', 'e1'],
    ['出荷まわり', true, 'a2,b2', 'f2', 't2', 'e2'],
    ['受注', false, 'a3,b3', 'f3', 't3', 'e3'],
  ];

  it('別のプロジェクトへ入れると、追加の図も1枚ずつ入る（前の版の索引が残っていても）', async () => {
    const { db, svc } = setup();
    seedDfds(db);
    const bundle = await svc.export(PJ);
    await db.dfdDiagram.deleteMany({ where: { projectId: PJ } });
    await db.$executeRawUnsafe(LEGACY_INDEX);
    const res = await importAll(svc, OTHER, bundle, 'merge');
    expect(res.warnings).toEqual([]);
    expect(shape(db, OTHER)).toEqual(FULL);
  });

  it('同じプロジェクトへ「追加」しても、全体の図と追加の図は増えず、中身も二重にならない', async () => {
    const { db, svc } = setup();
    seedDfds(db);
    const res = await importAll(svc, PJ, await svc.export(PJ), 'merge');
    expect(res.warnings).toEqual([]);
    // 業務フローは「追加」で写しができるので、その図だけが増える
    expect(shape(db, PJ)).toEqual([...FULL, FULL[3]]);
    expect(res.counts).toMatchObject({ dfdDiagram: 1, dfdNode: 2 });
  });

  it('「置換」は、変えた追加の図を戻し、消した図を作り直し、増えた図を消す', async () => {
    const { db, svc } = setup();
    seedDfds(db);
    const bundle = viaJson(await svc.export(PJ));
    await db.dfdDiagram.update({ where: { id: uid(101) }, data: { title: '改名後' } });
    await db.dfdDiagram.delete({ where: { id: uid(102) } });
    db.seed('dfdDiagram', { id: uid(109), projectId: PJ, title: '後から追加', isExtra: true });
    await importAll(svc, PJ, bundle, 'replace');
    expect([...shape(db, PJ)].sort()).toEqual([...FULL].sort());
    expect(db.row('dfdDiagram', uid(102))).toMatchObject({ isExtra: true, order: 1 });
  });

  it('追加の図を知らない古いファイルも読め、全体の図にまとまる', async () => {
    const { db, svc } = setup();
    seedDfds(db);
    const bundle = viaJson(await svc.export(PJ)) as any;
    bundle.entities.dfd = bundle.entities.dfd
      .filter((r: any) => ![uid(101), uid(102)].includes(r.__model === 'dfdDiagram' ? r.id : r.diagramId))
      .map(({ isExtra: _x, order: _o, ...r }: any) => r);
    db.seed('dfdDiagram', { id: uid(105), projectId: OTHER, title: '前からある図' }, { id: uid(106), projectId: OTHER, title: '前からある追加', isExtra: true });
    await importAll(svc, OTHER, bundle, 'merge');
    expect(shape(db, OTHER).map((r) => r.slice(0, 3))).toEqual([
      ['前からある図', false, 'a0,b0'], ['前からある追加', true, ''], ['受注', false, 'a3,b3'],
    ]);
  });

  it('業務フローが見つからない図は飛ばす（全体の図の2枚目にしない）', async () => {
    const { db, svc } = setup();
    seedDfds(db);
    const bundle = viaJson(await svc.export(PJ)) as any;
    bundle.entities.flows = [];
    const res = await importAll(svc, OTHER, bundle, 'merge');
    expect(shape(db, OTHER)).toEqual(FULL.slice(0, 3));
    expect(res.warnings.join()).toMatch(/dfdDiagram\.flowId/);
  });
});

describe('会議の資料の出し入れ', () => {
  function seedDocs(db: FakePrisma) {
    db.seed('meeting', { id: uid(200), projectId: PJ, name: '定例' });
    db.seed('meetingOccurrence', { id: uid(201), projectId: PJ, meetingId: uid(200), title: '第1回' });
    db.seed('attachment',
      { id: uid(210), projectId: PJ, filename: 'a.pdf', mimeType: 'application/pdf', url: `/api/attachments/${uid(210)}/file`, blobUrl: 'https://blob/a' },
      { id: uid(211), projectId: PJ, filename: 'リンク', mimeType: 'text/uri-list', url: 'https://example.com/x' });
    const base = { projectId: PJ, meetingId: uid(200), occurrenceId: uid(201) };
    db.seed('meetingDocument',
      { ...base, id: uid(220), kind: 'INTERNAL', title: 'メモ' },
      { ...base, id: uid(221), kind: 'FILE', title: '提案書', attachmentId: uid(210) },
      { ...base, id: uid(222), kind: 'FILE', title: 'リンク', attachmentId: uid(211) });
  }
  const docs = (db: FakePrisma, projectId: string) =>
    db.rows('meetingDocument').filter((d) => d.projectId === projectId);

  it('別のプロジェクトへ入れると開催回との紐づけは残り、本体の無いファイルの資料は飛ばして知らせる', async () => {
    const { db, svc } = setup();
    seedDocs(db);
    const res = await importAll(svc, OTHER, await svc.export(PJ), 'replace');
    const occurrence = db.rows('meetingOccurrence').find((o) => o.projectId === OTHER)!;
    expect(docs(db, OTHER).map((d) => [d.title, d.occurrenceId])).toEqual([['メモ', occurrence.id], ['リンク', occurrence.id]]);
    expect(res.warnings).toContain(
      '会議の記録・資料: ファイルの本体は取り込めないため、ファイルの資料 1 件をスキップしました。取込先で再度アップロードしてください',
    );
  });

  it('同じプロジェクトへ戻すと、ファイルの資料もそのまま残る', async () => {
    const { db, svc } = setup();
    seedDocs(db);
    const before = viaJson(docs(db, PJ));
    const bundle = await svc.export(PJ);
    expect((await importAll(svc, PJ, bundle, 'replace')).warnings).toEqual([]);
    expect(viaJson(docs(db, PJ))).toEqual(before);

    await db.meetingDocument.delete({ where: { id: uid(221) } });
    await importAll(svc, PJ, bundle, 'replace');
    expect(docs(db, PJ).find((d) => d.id === uid(221))).toMatchObject({ attachmentId: uid(210), occurrenceId: uid(201) });
  });

  it('会議の機能だけのファイルでも、別のプロジェクトのファイルは指さない', async () => {
    const { db, svc } = setup();
    seedDocs(db);
    const bundle = viaJson(await svc.export(PJ)) as any;
    delete bundle.entities.attachments;
    const res = await importAll(svc, OTHER, bundle, 'merge');
    expect(docs(db, OTHER).map((d) => d.title)).toEqual(['メモ']);
    expect(res.warnings.join()).toMatch(/ファイルの資料 2 件をスキップしました/);
  });

  it('資料の種類・ファイル・開催回を知らない古いファイルも読める', async () => {
    const { db, svc } = setup();
    seedDocs(db);
    const bundle = viaJson(await svc.export(PJ)) as any;
    bundle.entities.meetingRecords = bundle.entities.meetingRecords
      .filter((r: any) => r.kind !== 'FILE')
      .map(({ occurrenceId: _o, attachmentId: _a, ...r }: any) => r);
    expect((await importAll(svc, OTHER, bundle, 'merge')).warnings.join()).not.toMatch(/資料/);
    expect(docs(db, OTHER)).toMatchObject([{ title: 'メモ', occurrenceId: null, attachmentId: null }]);
  });
});

describe('ProjectBundleService.importSection', () => {
  it('1 機能の置換で、他の機能からの紐づけを切らない', async () => {
    const { db, svc } = setup();
    seedProject(db);
    const file = viaJson(await svc.exportSection(PJ, 'roles'));
    const res = await svc.importSection(PJ, 'roles', { rows: file.rows }, 'replace', 'u');
    expect(db.row('flowNode', uid(30))!.roleId).toBe(uid(12));
    expect(db.rows('crudMapping')).toHaveLength(1);
    expect(res).toMatchObject({ counts: { role: 1 }, warnings: [] });
  });

  it('消える行への紐づけは件数を知らせる', async () => {
    const { db, svc } = setup();
    seedProject(db);
    const res = await svc.importSection(PJ, 'roles', { rows: { role: [] } }, 'replace', 'u');
    expect(res.warnings.join('\n')).toContain('業務フローの紐付け: 削除したデータへの紐付け 1 件が解除されました（crudMapping.roleId）');
    expect(db.rows('crudMapping')).toHaveLength(0);
  });

  it('rows に無いモデルは消さない', async () => {
    const { db, svc } = setup();
    seedProject(db);
    const file = viaJson(await svc.exportSection(PJ, 'glossary'));
    await svc.importSection(PJ, 'glossary', { rows: { glossaryTerm: file.rows.glossaryTerm } }, 'replace', 'u');
    expect(db.rows('glossaryTermMapping')).toHaveLength(1);
  });

  it('別の機能のファイルでは何も消さずに 400 を返す', async () => {
    const { db, svc } = setup();
    seedProject(db);
    const file = viaJson(await svc.exportSection(PJ, 'roles'));
    await expect(
      svc.importSection(PJ, 'tasks', { rows: file.rows }, 'replace', 'u'),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(db.rows('task')).toHaveLength(2);
  });
});

describe('入力エラー', () => {
  it('400 / 404 と日本語のメッセージを返す', async () => {
    const { svc } = setup();
    const ok = { formatVersion: 1, project: { name: '', slug: '', description: null }, entities: { tasks: [] } };
    const cases: Array<[() => Promise<unknown>, any, RegExp]> = [
      [() => svc.import(PJ, null as any, 'merge', 'u'), BadRequestException, /形式/],
      [() => svc.import(PJ, { ...ok, formatVersion: 2 }, 'merge', 'u'), BadRequestException, /バージョン/],
      [() => svc.import(PJ, { ...ok, entities: { tasks: 'x' } } as any, 'merge', 'u'), BadRequestException, /配列/],
      [() => svc.import(PJ, { ...ok, entities: {} }, 'replace', 'u'), BadRequestException, /ありません/],
      [() => svc.import(uid(99), ok, 'merge', 'u'), NotFoundException, /見つかりません/],
      [() => svc.export(uid(99)), NotFoundException, /見つかりません/],
      [() => svc.exportSection(PJ, 'nope'), NotFoundException, /nope/],
      [() => svc.importSection(PJ, 'tasks', {} as any, 'merge', 'u'), BadRequestException, /形式/],
      [() => svc.importSection(PJ, 'tasks', { formatVersion: 9, rows: { task: [] } }, 'merge', 'u'), BadRequestException, /バージョン/],
    ];
    for (const [run, type, message] of cases) {
      const e = await run().then(() => null, (x) => x);
      expect(e).toBeInstanceOf(type);
      expect(e.message).toMatch(message);
    }
  });
});

describe('規模', () => {
  it('数千行でも SQL の回数が行数に比例しない', async () => {
    const { db, svc } = setup();
    const rows = Array.from({ length: 3000 }, (_, i) => ({ id: uid(1000 + i), projectId: PJ, title: `t${i}` }));
    db.seed('task', ...rows);
    const bundle = await svc.export(PJ);
    db.statements = 0;
    const res = await importAll(svc, OTHER, bundle, 'merge');
    expect(res.counts.task).toBe(3000);
    expect(db.statements).toBeLessThan(400);
  });

  it('図が大きすぎるイメージボードは図だけ外して知らせ、置換しても既存の図を消さない', async () => {
    const { db, svc } = setup();
    const scene = { files: { a: { dataURL: 'x'.repeat(2_100_000) } } };
    db.seed('imageBoard', { id: uid(95), projectId: PJ, title: '大きい図', scene }, { id: uid(96), projectId: PJ, title: '空' });
    const bundle = viaJson(await svc.export(PJ));
    expect(bundle.warnings!.join()).toContain('大きい図');
    await importAll(svc, PJ, bundle, 'replace');
    expect(db.row('imageBoard', uid(95))!.scene).toEqual(scene);
    const res = await importAll(svc, OTHER, bundle, 'merge');
    expect(res.warnings.join()).toContain('空で取り込みました');
  });
});

describe('describeRowError', () => {
  const raw = (inner: string) =>
    new Error(`\nInvalid \`prisma.task.createMany()\` invocation:\n\n\nError occurred during query execution:\nConnectorError(ConnectorError { user_facing_error: None, kind: QueryError(${inner}), transient: false })`);

  it.each([
    [raw('PostgresError { code: "22021", message: "invalid byte sequence for encoding \\"UTF8\\": 0x00" }'), '保存できない文字が含まれています'],
    [raw('Error { kind: ToSql(0), cause: Some(Error { kind: ConversionError("Unable to fit integer value \'99999999999\' into an INT4 (32-bit signed integer).") }) }'), '数値が大きすぎます'],
    [raw('PostgresError { code: "22003", message: "integer out of range" }'), '数値が大きすぎます'],
    [raw('PostgresError { code: "22008", message: "date/time field value out of range" }'), '日付が正しくありません'],
    [raw('PostgresError { code: "XX999", message: "something new" }'), 'データベースに保存できない値です（コード XX999）'],
    [new Error('Invalid value for argument `status`. Expected TaskStatus.'), '「status」の値が正しくありません'],
  ])('データベースの英語のエラーをそのまま出さない %#', (error, expected) => {
    expect(describeRowError(error)).toBe(expected);
  });
});
