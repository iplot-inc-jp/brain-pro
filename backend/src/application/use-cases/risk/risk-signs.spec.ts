import { findRiskSigns, type RiskSignRecords } from './risk-signs';

const TODAY = new Date('2026-12-26T00:00:00Z'); // 土曜
const day = (ymd: string) => new Date(`${ymd}T00:00:00Z`);
const EMPTY: RiskSignRecords = {
  successCriteria: [{ criterion: '入力が半分になる', judge: '部長' }],
  inquiries: [], tasks: [], dependencies: [], decisions: [], screens: [],
};
const find = (patch: Partial<RiskSignRecords>) => findRiskSigns({ ...EMPTY, ...patch }, TODAY);
const keys = (patch: Partial<RiskSignRecords>) => find(patch).map((s) => s.key);

let n = 0;
const task = (patch = {}) => ({
  id: `t${++n}`, title: '移行', status: 'OPEN', startDate: null, dueDate: null, progress: 0,
  assigneeName: '田中', assigneeRoleId: null, ...patch,
});
const inquiry = (patch = {}) => ({ id: `q${++n}`, title: '桁数は？', status: 'WAITING', dueDate: day('2027-02-01'), ...patch });

describe('findRiskSigns（AI を使わない自動の点検）', () => {
  it('気になる所がなければ何も出さない', () => {
    expect(keys({ inquiries: [inquiry()], tasks: [task({ dueDate: day('2027-02-10') })] })).toEqual([]);
  });

  it('確認事項: 期限切れ・送っていない・期限なしを分け、今日が期限のものは期限切れにしない', () => {
    const signs = find({
      inquiries: [
        inquiry({ title: 'A', dueDate: day('2026-12-25') }),
        inquiry({ title: 'B', dueDate: day('2026-12-20'), status: 'DRAFT' }),
        inquiry({ title: 'C', dueDate: day('2026-12-26') }),
        inquiry({ title: 'D', dueDate: day('2027-01-02'), status: 'DRAFT' }),
        inquiry({ title: 'E', dueDate: day('2027-01-03'), status: 'DRAFT' }),
        inquiry({ title: 'F', dueDate: null }),
        inquiry({ title: 'G', dueDate: null, status: 'DRAFT' }),
      ],
    });
    const items = Object.fromEntries(signs.map((s) => [s.key, s.items.map((i) => i.text)]));
    expect(items).toEqual({
      'inquiry-overdue': ['B（期限 2026-12-20）', 'A（期限 2026-12-25）'],
      'inquiry-unsent': ['D（期限 2027-01-02）'],
      'inquiry-no-due': ['F'],
    });
  });

  it('タスク: 期限切れ・担当なし・進みの遅れ', () => {
    const signs = find({
      tasks: [
        task({ id: 'late', title: '設計', dueDate: day('2026-12-25'), assigneeName: ' ' }),
        task({ title: '準備', dueDate: day('2027-01-20'), assigneeName: null }),
        task({ title: '先の話', dueDate: day('2027-03-20'), assigneeName: null }),
        task({ title: '役割で割り当て', dueDate: day('2027-01-20'), assigneeName: null, assigneeRoleId: 'r1' }),
        task({ title: '試験', startDate: day('2026-12-06'), dueDate: day('2027-01-05'), progress: 20 }),
        task({ title: '順調', startDate: day('2026-12-06'), dueDate: day('2027-01-05'), progress: 50 }),
      ],
    });
    const by = new Map(signs.map((s) => [s.key, s]));
    expect(by.get('task-overdue')!.items).toEqual([{ text: '設計（期限 2026-12-25、進捗 0%）', path: 'tasks/late' }]);
    expect(by.get('task-no-assignee')!.items.map((i) => i.text)).toEqual(['設計（期限 2026-12-25）', '準備（期限 2027-01-20）']);
    expect(by.get('task-behind')!.items.map((i) => i.text)).toEqual(['試験（予定の66%が経過しているが、進捗は20%）']);
  });

  it('人: 1人に作業が集まっているとき。全員が同じくらいなら出さない', () => {
    const many = (name: string, count: number) => Array.from({ length: count }, () => task({ assigneeName: name }));
    expect(find({ tasks: [...many('田中', 9), ...many('鈴木', 3)] })[0]).toMatchObject({
      key: 'person-overload', count: 1, items: [{ text: '田中: 12件中 9件' }],
    });
    expect(keys({ tasks: [...many('田中', 9), ...many('鈴木', 9), ...many('佐藤', 9)] })).toEqual([]);
    expect(keys({ tasks: many('田中', 9) })).toEqual([]); // 1人のプロジェクト
  });

  it('日程: 期限が同じ週に重なる・年末年始に当たる・前の作業が終わる前に次が始まる', () => {
    const same = Array.from({ length: 5 }, (_, i) => task({ dueDate: day(`2027-01-${18 + i}`) }));
    const cluster = find({ tasks: same })[0];
    expect(cluster).toMatchObject({ key: 'due-cluster', count: 5 });
    expect(cluster.title).toContain('1/18');

    expect(keys({ tasks: [task({ dueDate: day('2026-12-30') })] })).toEqual(['new-year']);
    expect(keys({ tasks: [task({ dueDate: day('2027-01-04') })] })).toEqual([]);

    const [a, b, c] = [
      task({ id: 'a', title: '設計', dueDate: day('2027-01-20') }),
      task({ id: 'b', title: '開発', startDate: day('2027-01-15'), dueDate: day('2027-02-20') }),
      task({ id: 'c', title: '試験', startDate: day('2027-02-21'), dueDate: day('2027-03-20') }),
    ];
    const signs = find({
      tasks: [a, b, c],
      dependencies: [
        { predecessorId: 'a', successorId: 'b', type: 'FS', lagDays: 0 },
        { predecessorId: 'b', successorId: 'c', type: 'FS', lagDays: 0 },
        { predecessorId: 'a', successorId: 'b', type: 'SS', lagDays: 0 },
      ],
    });
    expect(signs.map((s) => [s.key, s.items])).toEqual([
      ['dependency', [{ text: '「開発」が 2027-01-15 に始まるが、先行の「設計」は 2027-01-20 まで', path: 'tasks/b' }]],
    ]);
  });

  it('決めごと: 2週間以上たった仮の決定・成功基準がない・判定する人がいない・未決が残る画面', () => {
    const signs = find({
      successCriteria: [{ criterion: '半分になる' }, { criterion: '間違いが減る', judgeIds: ['s1'] }, {}],
      decisions: [
        { id: 'd1', title: 'CSVで連携する', decidedAt: day('2026-12-01'), createdAt: day('2026-12-20') },
        { id: 'd2', title: '試験は6月', decidedAt: null, createdAt: day('2026-12-20') },
      ],
      screens: [{ id: 's1', code: 'S-01', name: '一覧', openQuestions: ['並び順', '件数'] }],
    });
    expect(signs.map((s) => [s.key, s.count, s.items[0].text])).toEqual([
      ['decision-tentative', 1, 'CSVで連携する（2026-12-01 から仮のまま）'],
      ['success-no-judge', 1, '半分になる'],
      ['screen-open', 1, 'S-01 一覧（2件）: 並び順 / 件数'],
    ]);
    expect(find({ successCriteria: [] })[0]).toMatchObject({ key: 'success-missing', count: 0, items: [] });
  });

  it('見せるのは5件まで。登録するときの中身と、最初の一歩が必ず付く', () => {
    const [sign] = find({ inquiries: Array.from({ length: 8 }, () => inquiry({ dueDate: day('2026-12-01') })) });
    expect([sign.count, sign.items.length]).toEqual([8, 5]);
    for (const s of find({ ...EMPTY, successCriteria: [], inquiries: [inquiry({ dueDate: null })], tasks: [task({ dueDate: day('2026-12-01'), assigneeName: null })] })) {
      expect(s.firstStep).toMatch(/。$/);
      expect(s.risk.event).toMatch(/おそれがある$/);
      expect(s.risk.probabilityScore * s.risk.impactScore).toBeGreaterThan(0);
      expect(s.risk.responsePlan && s.risk.trigger && s.risk.contingencyPlan && s.risk.categoryName).toBeTruthy();
    }
  });
});
