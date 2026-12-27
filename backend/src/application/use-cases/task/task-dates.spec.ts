import { checkTaskDates, milestonesOf, type ScheduledTask } from './task-dates';

const day = (d: string | null) => (d ? new Date(`${d}T00:00:00Z`) : null);
let n = 0;
const task = (t: Partial<Omit<ScheduledTask, 'startDate' | 'dueDate'>> & { start?: string | null; due?: string | null }): ScheduledTask => {
  const { start = null, due = null, ...rest } = t;
  return { id: `t${++n}`, title: '作業', status: 'OPEN', issueType: 'TASK', parentId: null, assigneeName: null, milestone: null, ...rest, startDate: day(start), dueDate: day(due) };
};
const today = day('2026-12-27')!;
const check = (planned: Parameters<typeof checkTaskDates>[0], tasks: ScheduledTask[] = []) => checkTaskDates(planned, tasks, today);

describe('milestonesOf', () => {
  it('点のマイルストーンはその日、名前でまとめたタスクは最後の期限。名前がなければ題名。終わったものは出さない', () => {
    expect(milestonesOf([
      task({ milestone: '試験開始', start: '2027-03-01', due: '2027-03-01' }),
      task({ milestone: '要件の確定', start: '2027-01-25', due: '2027-01-29' }),
      task({ milestone: '要件の確定', start: '2027-01-10', due: '2027-01-20' }),
      task({ milestone: '要件の確定', start: '2027-01-22', due: '2027-01-22', title: '承認' }),
      task({ milestone: 'true', title: '本番開始', due: '2027-06-01' }),
      task({ milestone: '終わったマイルストーン', due: '2026-11-01', status: 'CLOSED' }),
      task({ milestone: '日付なし' }),
    ])).toEqual([
      { name: '要件の確定', date: '2027-01-22' }, { name: '試験開始', date: '2027-03-01' }, { name: '本番開始', date: '2027-06-01' },
    ]);
  });
});

describe('checkTaskDates', () => {
  it('問題のない日付には何も言わない', () => {
    expect(check([{ startDate: '2027-01-05', dueDate: '2027-01-08' }, {}])).toEqual([[], []]);
  });

  it('逆の日付・過ぎた期限・休みの日を知らせる', () => {
    expect(check([{ startDate: '2027-01-08', dueDate: '2027-01-05' }])[0]).toEqual(['期限が開始日より前になっています。']);
    expect(check([{ dueDate: '2026-12-25' }])[0]).toEqual(['期限（12/25）が、もう過ぎています。']);
    expect(check([{ startDate: '2027-01-02', dueDate: '2027-01-11' }])[0]).toEqual([
      '開始日の1/2は休みです（年末年始）。', '期限の1/11は休みです（成人の日）。',
    ]);
  });

  it('マイルストーンに間に合わないとき', () => {
    const tasks = [task({ milestone: '要件の確定', start: '2027-01-29', due: '2027-01-29' })];
    expect(check([{ dueDate: '2027-02-01', milestone: '要件の確定' }], tasks)[0]).toEqual(['マイルストーン「要件の確定」（1/29）に間に合いません。']);
    expect(check([{ dueDate: '2027-01-29', milestone: '要件の確定' }], tasks)[0]).toEqual([]);
  });

  it('先に終わらせるタスクより早く始まるとき。同じ案の中のタスクも見る', () => {
    const before = task({ id: 'a', title: '項目の一覧を受け取る', due: '2027-01-15' });
    expect(check([{ startDate: '2027-01-15', dueDate: '2027-01-20', predecessorIds: ['a'] }], [before])[0]).toEqual([
      '先に終わらせる「項目の一覧を受け取る」（1/15まで）が終わる前に始まります。',
    ]);
    expect(check([
      { title: '調べる', startDate: '2027-01-05', dueDate: '2027-01-08' },
      { startDate: '2027-01-08', dueDate: '2027-01-12', predecessorIndexes: [0] },
    ])[1]).toEqual(['先に終わらせる「調べる」（1/8まで）が終わる前に始まります。']);
    // 終わっている先行タスクは、もう待たなくてよい
    expect(check([{ startDate: '2027-01-15', dueDate: '2027-01-20', predecessorIds: ['a'] }], [{ ...before, status: 'CLOSED' }])[0]).toEqual([]);
  });

  it('同じ人の仕事が重なりすぎるとき。親・エピック・終わったもの・別の期間は数えない', () => {
    const busy = (extra = {}) => task({ assigneeName: '田中', start: '2027-01-05', due: '2027-01-20', ...extra });
    const parent = busy();
    const tasks = [
      parent, busy({ parentId: parent.id }), busy(), busy(), busy({ issueType: 'EPIC' }), busy({ status: 'RESOLVED' }), busy({ start: '2027-02-01', due: '2027-02-05' }),
    ];
    const plan = { assigneeName: '田中', startDate: '2027-01-12', dueDate: '2027-01-14' };
    expect(check([plan], tasks)[0]).toEqual([]);
    expect(check([plan, plan], tasks)[0]).toEqual(['同じ期間に、田中さんのほかのタスクが4件あります。']);
    // いま直しているタスク自身は数えない
    expect(check([{ ...plan, taskId: tasks[1].id }, plan], tasks)[0]).toEqual([]);
  });
});
