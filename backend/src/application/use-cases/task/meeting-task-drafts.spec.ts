import { FakePrisma } from '../../../infrastructure/services/fake-prisma.for-spec';
import { LlmRequestError } from '../../../infrastructure/services/llm-error';
import { MeetingTaskDraftsUseCase } from './meeting-task-drafts.use-case';
import type { MeetingTaskPlan } from './suggest-meeting-tasks.use-case';

const NOW = new Date('2026-12-28T03:00:00Z');
const day = (d: string) => new Date(`${d}T00:00:00Z`);
const task = (t: Record<string, unknown>) => ({
  status: 'OPEN', issueType: 'TASK', parentId: null, assigneeName: null, milestone: null, startDate: null, dueDate: null, description: null, ...t,
});
const plan = (p: Partial<MeetingTaskPlan>): MeetingTaskPlan => ({
  taskId: null, current: null, title: '項目を調べる', description: null, assigneeName: null, startDate: '2027-01-05', dueDate: '2027-01-08',
  milestone: null, priority: 'MEDIUM', predecessors: [], reason: null, evidence: [], warnings: [], ...p,
});
const result = (tasks: MeetingTaskPlan[]) => ({ tasks, known: [], milestones: [], cut: false });
const MINE = { userId: 'owner', projectId: 'p1' };

function setup({ tasks = [], suggest = jest.fn(async () => result([plan({})])) }: { tasks?: unknown[]; suggest?: jest.Mock } = {}) {
  const db = new FakePrisma();
  db.seed('organization', { id: 'org', name: '見本の会社', slug: 'sample' });
  db.seed('project', { id: 'p1', organizationId: 'org', name: '発注の見直し', slug: 'a' }, { id: 'p2', organizationId: 'org', name: '別', slug: 'b' });
  db.seed('user', { id: 'first', email: 'a@example.com', name: '一人目', password: '-' }, { id: 'owner', email: 'b@example.com', name: '二人目', password: '-' });
  db.seed(
    'organizationMember',
    { id: 'm1', organizationId: 'org', userId: 'first', role: 'OWNER', createdAt: day('2026-01-01') },
    { id: 'm2', organizationId: 'org', userId: 'owner', role: 'ADMIN', createdAt: day('2026-02-01') },
  );
  db.seed('crmConnection', { id: 'conn', organizationId: 'org', tokenHash: 'h', secretEnc: 's', createdById: 'owner' });
  db.seed('meetingOccurrence', { id: 'o1', projectId: 'p1', title: '定例', heldAt: day('2026-12-24'), minutes: '調べる' });
  db.seed('meetingTaskDraft', { id: 'd1', occurrenceId: 'o1', recordHash: 'x' });
  const getTasks = { execute: jest.fn(async () => ({ tasks, dependencies: [] })) };
  const useCase = new MeetingTaskDraftsUseCase(db as never, { execute: suggest } as never, getTasks as never);
  const draft = () => db.row('meetingTaskDraft', 'd1')!;
  const ready = (...plans: MeetingTaskPlan[]) => Object.assign(draft(), { status: 'READY', result: result(plans) });
  return { db, useCase, suggest, getTasks, draft, ready };
}

beforeEach(() => jest.useFakeTimers({ now: NOW }));
afterEach(() => jest.useRealTimers());

describe('タスク候補の作成', () => {
  it('CRM をつないだ人の権限で作り、人の確認待ちにする', async () => {
    const s = setup();
    await s.useCase.run('o1');
    expect(s.suggest).toHaveBeenCalledWith({ userId: 'owner', projectId: 'p1', meetingOccurrenceId: 'o1' });
    expect(s.draft()).toMatchObject({ status: 'READY', error: null, result: { tasks: [{ title: '項目を調べる' }] } });
  });

  it('つないだ人が会社を離れていたら、会社の管理者の権限で作る', async () => {
    const s = setup();
    s.db.row('crmConnection', 'conn')!.createdById = 'gone';
    await s.useCase.run('o1');
    expect(s.suggest).toHaveBeenCalledWith(expect.objectContaining({ userId: 'first' }));
  });

  it('候補が無ければ、確認待ちにしない', async () => {
    const s = setup({ suggest: jest.fn(async () => result([])) });
    await s.useCase.run('o1');
    expect(s.draft().status).toBe('DONE');
  });

  it('同じ依頼が重なって届いても、AI は1回だけ使う', async () => {
    const s = setup();
    await Promise.all([s.useCase.run('o1'), s.useCase.run('o1')]);
    await s.useCase.run('o1');
    expect(s.suggest).toHaveBeenCalledTimes(1);
  });

  it('途中で止まった依頼は、10分たてば別の依頼が引き継ぐ', async () => {
    const s = setup();
    s.draft().startedAt = new Date(NOW.getTime() - 5 * 60_000);
    await s.useCase.run('o1');
    expect(s.suggest).not.toHaveBeenCalled();
    s.draft().startedAt = new Date(NOW.getTime() - 11 * 60_000);
    await s.useCase.run('o1');
    expect(s.draft().status).toBe('READY');
  });

  it('作っている間に記録が変わったら、古い記録の候補は残さない', async () => {
    const s = setup();
    s.suggest.mockImplementation(async () => {
      Object.assign(s.draft(), { recordHash: 'y', startedAt: null });
      return result([plan({})]);
    });
    await s.useCase.run('o1');
    expect(s.draft()).toMatchObject({ status: 'PENDING', recordHash: 'y', result: null });
  });

  it('混雑などの失敗は、3回まで作り直す。だめなら理由を残す', async () => {
    const s = setup({ suggest: jest.fn(async () => { throw new LlmRequestError('混み合っています', 503); }) });
    await expect(s.useCase.run('o1')).rejects.toThrow('混み合っています');
    await expect(s.useCase.run('o1')).rejects.toThrow('混み合っています');
    expect(s.draft()).toMatchObject({ status: 'PENDING', attempts: 2 });
    await expect(s.useCase.run('o1')).resolves.toBeUndefined();
    expect(s.draft()).toMatchObject({ status: 'FAILED', error: '混み合っています' });
  });

  it('時間切れで3回止まったものは、作り直さない', async () => {
    const s = setup();
    Object.assign(s.draft(), { attempts: 3, startedAt: new Date(NOW.getTime() - 60 * 60_000) });
    await s.useCase.run('o1');
    expect(s.suggest).not.toHaveBeenCalled();
    expect(s.draft()).toMatchObject({ status: 'FAILED', error: expect.stringContaining('作成できませんでした') });
  });

  it('鍵やモデルの誤りは、作り直しても同じなので、すぐに理由を残す', async () => {
    const s = setup({ suggest: jest.fn(async () => { throw new LlmRequestError('APIキーが無効です'); }) });
    await s.useCase.run('o1');
    expect(s.draft()).toMatchObject({ status: 'FAILED', error: 'APIキーが無効です' });
  });
});

describe('タスク候補の表示', () => {
  it('会議ごとに、残っている候補の件数を返す', async () => {
    const s = setup();
    s.ready(plan({}), plan({ title: '一覧を作る' }));
    expect(await s.useCase.list(MINE)).toEqual([{ occurrenceId: 'o1', title: '定例', heldAt: day('2026-12-24'), status: 'READY', count: 2, error: null }]);
    expect(await s.useCase.list({ ...MINE, projectId: 'p2' })).toEqual([]);
  });

  it('削除した会議の候補は出さない', async () => {
    const s = setup();
    s.ready(plan({}));
    s.db.row('meetingOccurrence', 'o1')!.isDeleted = true;
    expect(await s.useCase.list(MINE)).toEqual([]);
    await expect(s.useCase.get({ ...MINE, occurrenceId: 'o1' })).rejects.toThrow();
  });

  it('候補を作ったあとに登録・削除・完了・日程の変更があったものは外す', async () => {
    const s = setup({
      tasks: [
        task({ id: 't1', title: '項目を 調べる' }),
        task({ id: 't2', title: '日程だけ', startDate: day('2027-02-01'), dueDate: day('2027-02-02') }),
        task({ id: 't3', title: '終わった', status: 'CLOSED' }),
        task({ id: 't4', title: 'そのまま' }),
      ],
    });
    s.db.seed('task', { id: 'z', projectId: 'p1', title: '紙で配る', isDeleted: true, deletedAt: NOW, deletedById: 'u9' });
    const none = { startDate: null, dueDate: null };
    s.ready(
      plan({}), // 登録された
      plan({ title: '紙で配る' }), // 人が削除した
      plan({ title: '日程だけ', taskId: 't2', current: none }), // 人が日程を入れた
      plan({ title: '終わった', taskId: 't3', current: none }),
      plan({ title: '消えた', taskId: 't9', current: none }),
      plan({ title: 'そのまま', taskId: 't4', current: none }),
      plan({ title: '試作を作る', predecessors: [{ taskId: null, index: 0, title: '項目を調べる' }, { taskId: null, index: 1, title: '紙で配る' }, { taskId: null, index: 5, title: 'そのまま' }] }),
    );
    const found = await s.useCase.get({ ...MINE, occurrenceId: 'o1' });
    expect(found.tasks.map((t) => t.title)).toEqual(['そのまま', '試作を作る']);
    // 前後の関係は、登録されたものならそのタスクに、残っているものなら新しい位置に付け替える
    expect(found.tasks[1].predecessors).toEqual([{ taskId: 't1', index: null, title: '項目を 調べる' }, { taskId: null, index: 0, title: 'そのまま' }]);
    expect(found.known).toMatchObject([{ model: 'task', id: 'z', name: '紙で配る', state: 'DELETED' }]);
    expect((await s.useCase.list(MINE))[0].count).toBe(2);
  });

  it('日程の問題とマイルストーンは、いまの日程で見直す', async () => {
    const s = setup({ tasks: [task({ id: 'g', title: '要件の確定', milestone: '要件の確定', startDate: day('2027-01-06'), dueDate: day('2027-01-06') })] });
    s.ready(plan({ milestone: '要件の確定', warnings: ['古い問題'] }));
    const found = await s.useCase.get({ ...MINE, occurrenceId: 'o1' });
    expect(found.milestones).toEqual([{ name: '要件の確定', date: '2027-01-06' }]);
    expect(found.tasks[0].warnings).toEqual(['マイルストーン「要件の確定」（1/6）に間に合いません。']);
  });

  it('作成中と失敗も、理由を付けて返す', async () => {
    const s = setup();
    expect(await s.useCase.list(MINE)).toMatchObject([{ status: 'PENDING', count: 0 }]);
    Object.assign(s.draft(), { status: 'FAILED', error: 'APIキーが無効です' });
    expect(await s.useCase.get({ ...MINE, occurrenceId: 'o1' })).toMatchObject({ status: 'FAILED', error: 'APIキーが無効です', tasks: [] });
  });

  it('確認を終えたら確認待ちから外し、確認前にも戻せる', async () => {
    const s = setup();
    s.ready(plan({}));
    await s.useCase.finish({ ...MINE, occurrenceId: 'o1', done: true });
    expect(await s.useCase.list(MINE)).toMatchObject([{ status: 'DONE', count: 1 }]);
    await s.useCase.finish({ ...MINE, occurrenceId: 'o1', done: false });
    expect(s.draft().status).toBe('READY');
    await expect(s.useCase.finish({ ...MINE, projectId: 'p2', occurrenceId: 'o1', done: true })).rejects.toThrow();
  });

  it('作成中の候補は、確認済みにも確認待ちにもしない', async () => {
    const s = setup();
    await expect(s.useCase.finish({ ...MINE, occurrenceId: 'o1', done: true })).rejects.toThrow('作成中');
  });
});
