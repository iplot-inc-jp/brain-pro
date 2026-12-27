import { describe, it, expect } from 'vitest';
import type { Task, TaskDependency } from './tasks';
import {
  analyzeSchedule,
  earnedValue,
  effectiveSpans,
  isMilestonePoint,
  moveTask,
  rollupProgress,
} from './schedule';

let seq = 0;
function task(id: string, start: string | null, due: string | null, o: Partial<Task> = {}): Task {
  return {
    id,
    projectId: 'p',
    parentId: null,
    title: id,
    description: null,
    status: 'OPEN',
    priority: 'MEDIUM',
    assigneeName: null,
    assigneeRoleId: null,
    startDate: start && `2027-01-${start}T00:00:00.000Z`,
    dueDate: due && `2027-01-${due}T00:00:00.000Z`,
    progress: 0,
    estimatedHours: null,
    actualHours: null,
    milestone: null,
    category: null,
    order: seq++,
    issueNodeId: null,
    ...o,
  };
}
const dep = (p: string, s: string, o: Partial<TaskDependency> = {}): TaskDependency => ({
  id: `${p}-${s}`,
  predecessorId: p,
  successorId: s,
  ...o,
});
const dates = (changes: ReturnType<typeof moveTask>) =>
  Object.fromEntries(
    changes.map((c) => [c.id, `${c.startDate?.slice(8)}..${c.dueDate?.slice(8)}`]),
  );
const day = (n: string) => new Date(`2027-01-${n}T00:00:00.000Z`);

describe('analyzeSchedule（余裕日数・クリティカルパス）', () => {
  // A(1-3) → B(4-8) → D(9-10)  /  A → C(4-5) → D
  const tasks = [
    task('A', '01', '03'),
    task('B', '04', '08'),
    task('C', '04', '05'),
    task('D', '09', '10'),
  ];
  const deps = [dep('A', 'B'), dep('A', 'C'), dep('B', 'D'), dep('C', 'D')];

  it('最長経路がクリティカルになり、並行作業には余裕日数が出る', () => {
    const r = analyzeSchedule(tasks, deps);
    expect(Array.from(r.critical).sort()).toEqual(['A', 'B', 'D']);
    expect(r.float.get('C')).toBe(3);
    expect(r.violations.size).toBe(0);
  });

  it('後続の無いタスクは、プロジェクト全体の終了日までが余裕になる', () => {
    expect(analyzeSchedule([...tasks, task('E', '01', '04')], deps).float.get('E')).toBe(6);
  });

  it('先行より早く始まる後続を、足りない日数つきで矛盾として返す', () => {
    const r = analyzeSchedule([task('A', '01', '05'), task('B', '04', '08')], [dep('A', 'B')]);
    expect(r.violations.get('A-B')).toBe(2);
    expect(r.critical.has('A')).toBe(true);
  });

  it('ラグと依存タイプ（FS / SS / FF / SF）を考慮する', () => {
    const t = [task('A', '03', '05'), task('B', '05', '07')];
    const lack = (o: Partial<TaskDependency>) =>
      analyzeSchedule(t, [dep('A', 'B', o)]).violations.get('A-B');
    expect(lack({ type: 'FS' })).toBe(1);
    expect(lack({ type: 'FS', lagDays: -1 })).toBeUndefined();
    expect(lack({ type: 'SS', lagDays: 2 })).toBeUndefined();
    expect(lack({ type: 'SS', lagDays: 3 })).toBe(1);
    expect(lack({ type: 'FF', lagDays: 3 })).toBe(1);
    expect(lack({ type: 'SF' })).toBeUndefined();
  });

  it('マイルストーンは、先行の終了日と同じ日に置ける', () => {
    const m = task('M', '05', '05', { milestone: '完了判定' });
    expect(analyzeSchedule([task('A', '01', '05'), m], [dep('A', 'M')]).violations.size).toBe(0);
  });

  it('完了したタスクはクリティカルに数えない', () => {
    const r = analyzeSchedule([{ ...tasks[0], status: 'CLOSED' }, ...tasks.slice(1)], deps);
    expect(Array.from(r.critical).sort()).toEqual(['B', 'D']);
  });

  it('親タスクに張られた依存は、期間を決めている子に効く', () => {
    const r = analyzeSchedule(
      [
        task('P', '01', '05'),
        task('c1', '01', '05', { parentId: 'P' }),
        task('c2', '01', '02', { parentId: 'P' }),
        task('S', '06', '08'),
      ],
      [dep('P', 'S')],
    );
    expect(r.float.get('c1')).toBe(0);
    expect(r.float.get('c2')).toBe(3);
    expect(r.critical.has('P')).toBe(true);
  });

  it('循環した既存データや日付の無いタスクでも落ちない', () => {
    const r = analyzeSchedule(
      [task('A', '01', '02'), task('B', '03', '04'), task('X', null, null)],
      [dep('A', 'B'), dep('B', 'A'), dep('A', 'X')],
    );
    expect(r.float.has('X')).toBe(false);
  });
});

describe('moveTask（後続の自動シフト）', () => {
  const tasks = [
    task('A', '01', '03'),
    task('B', '04', '06'),
    task('C', '09', '10'),
    task('D', '11', '12'),
  ];
  const deps = [dep('A', 'B'), dep('B', 'C'), dep('C', 'D')];

  it('重なった分だけ後続を後ろへずらし、隙間は吸収する', () => {
    const r = moveTask(tasks, deps, 'A', { start: day('02'), end: day('05') }, { cascade: true });
    expect(dates(r)).toEqual({ A: '02..05', B: '06..08' });
  });

  it('連鎖して後続の後続までずれる', () => {
    const r = moveTask(tasks, deps, 'A', { start: day('01'), end: day('07') }, { cascade: true });
    expect(dates(r)).toEqual({ A: '01..07', B: '08..10', C: '11..12', D: '13..14' });
  });

  it('前倒ししても後続は動かさない / cascade なしなら本人だけ', () => {
    expect(
      dates(moveTask(tasks, deps, 'B', { start: day('02'), end: day('04') }, { cascade: true })),
    ).toEqual({ B: '02..04' });
    expect(
      dates(moveTask(tasks, deps, 'A', { start: day('05'), end: day('07') }, { cascade: false })),
    ).toEqual({ A: '05..07' });
  });

  it('完了したタスクは動かさない', () => {
    const t = [tasks[0], { ...tasks[1], status: 'CLOSED' as const }, tasks[2], tasks[3]];
    expect(
      dates(moveTask(t, deps, 'A', { start: day('05'), end: day('07') }, { cascade: true })),
    ).toEqual({ A: '05..07' });
  });

  it('親を動かすと配下がまとめて動く（親自身の日付はサーバーが子から求める）', () => {
    const t = [
      task('P', '01', '05'),
      task('c1', '01', '03', { parentId: 'P' }),
      task('c2', '04', '05', { parentId: 'P' }),
      task('S', '06', '07'),
    ];
    const r = moveTask(
      t,
      [dep('P', 'S')],
      'P',
      { start: day('03'), end: day('07') },
      { cascade: true },
    );
    expect(dates(r)).toEqual({ c1: '03..05', c2: '06..07', S: '08..09' });
  });

  it('子が動いて親の終了が延びたら、親の後続もずれる', () => {
    const t = [
      task('P', '01', '05'),
      task('c1', '01', '05', { parentId: 'P' }),
      task('S', '06', '07'),
    ];
    const r = moveTask(
      t,
      [dep('P', 'S')],
      'c1',
      { start: day('01'), end: day('06') },
      { cascade: true },
    );
    expect(dates(r)).toEqual({ c1: '01..06', S: '07..08' });
  });

  it('日付の無いタスクに日程を入れられる / 循環データでも終わる', () => {
    expect(
      dates(moveTask([task('X', null, null)], [], 'X', { start: day('02'), end: day('03') })),
    ).toEqual({ X: '02..03' });
    moveTask(
      tasks,
      [...deps, dep('D', 'A')],
      'A',
      { start: day('01'), end: day('09') },
      { cascade: true },
    );
  });
});

describe('rollupProgress（加重平均の進捗）', () => {
  it('見積もり工数があれば工数で重み付けする', () => {
    const r = rollupProgress([
      task('P', null, null, { progress: 5 }),
      task('a', null, null, { parentId: 'P', estimatedHours: 30, progress: 50 }),
      task('b', null, null, { parentId: 'P', estimatedHours: 10, status: 'CLOSED' }),
    ]);
    expect(r.get('P')).toBe(63);
  });

  it('工数が揃っていなければ日数、日付も無ければ件数で平均する', () => {
    expect(
      rollupProgress([
        task('P', null, null),
        task('a', '01', '03', { parentId: 'P', estimatedHours: 1, progress: 100 }),
        task('b', '04', '04', { parentId: 'P' }),
      ]).get('P'),
    ).toBe(75);
    expect(
      rollupProgress([
        task('P', null, null),
        task('a', '01', '03', { parentId: 'P', progress: 100 }),
        task('b', null, null, { parentId: 'P' }),
      ]).get('P'),
    ).toBe(50);
  });

  it('エピックは、所属するタスク（epicId）から計算する。末端の値は変えない', () => {
    const r = rollupProgress([
      task('E', null, null, { issueType: 'EPIC' }),
      task('s', null, null, { epicId: 'E', progress: 40 }),
      task('s1', null, null, { parentId: 's', progress: 80 }),
    ]);
    expect(r.get('E')).toBe(80);
    expect(r.get('s1')).toBe(80);
  });
});

describe('earnedValue（EVM）', () => {
  it('PV / EV / AC から SPI・CPI・EAC を求める。計画はベースラインを優先する', () => {
    const r = earnedValue(
      [
        task('P', '01', '10'),
        task('a', '01', '05', { parentId: 'P', estimatedHours: 10, actualHours: 12, status: 'CLOSED' }),
        task('b', '08', '12', {
          parentId: 'P',
          estimatedHours: 10,
          baselineStartDate: '2027-01-06',
          baselineDueDate: '2027-01-10',
        }),
        task('見積もり無し', '01', '05'),
      ],
      day('08'),
    )!;
    expect(r).toMatchObject({ bac: 20, pv: 16, ev: 10, ac: 12 });
    expect(r.spi).toBeCloseTo(0.625);
    expect(r.cpi).toBeCloseTo(0.833, 2);
    expect(r.eac).toBeCloseTo(24);
  });

  it('見積もりと日程の揃ったタスクが無ければ null、実績が無ければ CPI は null', () => {
    expect(earnedValue([task('a', '01', '05')], day('03'))).toBeNull();
    expect(earnedValue([task('a', '01', '05', { estimatedHours: 5 })], day('03'))!.cpi).toBeNull();
  });
});

describe('isMilestonePoint', () => {
  it('マイルストーン名があり、1 日だけのタスクを点（◆）として扱う', () => {
    expect(isMilestonePoint(task('a', '05', '05', { milestone: 'v1' }))).toBe(true);
    expect(isMilestonePoint(task('a', null, '05', { milestone: 'v1' }))).toBe(true);
    // 取り込んだ課題のように、期間のあるタスクが同じマイルストーンに属する場合は通常のバー
    expect(isMilestonePoint(task('a', '01', '05', { milestone: 'v1' }))).toBe(false);
    expect(isMilestonePoint(task('a', '05', '05'))).toBe(false);
  });
});

describe('effectiveSpans（描画する期間）', () => {
  it('親は子の期間、日付の無いエピックは所属タスクの期間になる', () => {
    const r = effectiveSpans([
      task('E', null, null, { issueType: 'EPIC' }),
      task('P', '01', '20', { epicId: 'E' }),
      task('c', '03', '05', { parentId: 'P' }),
      task('x', '04', '09', { epicId: 'E' }),
      task('none', null, null),
    ]);
    expect(r.get('P')).toEqual({ start: day('03'), end: day('05') });
    expect(r.get('E')).toEqual({ start: day('03'), end: day('09'), derived: true });
    expect(r.has('none')).toBe(false);
  });
});
