import { LlmRequestError } from '../../../infrastructure/services/llm-error';
import { SuggestMeetingTasksUseCase } from './suggest-meeting-tasks.use-case';

const day = (d: string | null) => (d ? new Date(`${d}T00:00:00Z`) : null);
const row = (t: Record<string, unknown>) => ({
  status: 'OPEN', issueType: 'TASK', parentId: null, assigneeName: null, milestone: null, startDate: null, dueDate: null, description: null, ...t,
});
const TASKS = [
  row({ id: 'a', title: '要件の確定', milestone: '要件の確定', startDate: day('2027-01-29'), dueDate: day('2027-01-29') }),
  row({ id: 'b', title: '項目の一覧を受け取る', assigneeName: '佐藤', status: 'IN_PROGRESS', startDate: day('2026-12-21'), dueDate: day('2027-01-08') }),
  row({ id: 'c', title: '連携の方式を決める' }),
  row({ id: 'd', title: '終わった作業', status: 'CLOSED', dueDate: day('2026-12-01') }),
];
const MEETING = {
  title: '連携の打合せ', heldAt: new Date('2026-12-14T06:00:00Z'), attendees: '田中、佐藤', agenda: null,
  minutes: '夜間に取り込む案が出た。\n佐藤が項目の一覧を1月8日までに送る。', decisions: '・要件の確定は1月末', nextActions: null,
};
const RAW = {
  title: '取り込みの試作を作る', description: '夜間に取り込む案を試す', assignee: 'P1', startDate: '2027-01-12', dueDate: '2027-01-22',
  milestone: 'M1', after: ['T2'], priority: 'HIGH', evidence: ['E2'], reason: 'T2 が終わってから始め、M1 の1週間前に終える（E2）',
};

function setup(options: { replies?: unknown[]; meeting?: unknown; apiKey?: string | null } = {}) {
  const prisma = {
    meetingOccurrence: {
      findFirst: jest.fn().mockResolvedValue('meeting' in options ? options.meeting : MEETING),
      findMany: jest.fn().mockResolvedValue([{ title: '定例会', heldAt: new Date('2027-01-07T01:00:00Z') }]),
    },
    meeting: { findMany: jest.fn().mockResolvedValue([{ name: '定例会', frequency: '毎週', dayTime: '木曜 10:00' }]) },
    stakeholder: { findMany: jest.fn().mockResolvedValue([{ name: '田中', affiliation: '情報システム部', role: '部長' }]) },
    constraint: { findMany: jest.fn().mockResolvedValue([{ kind: 'CONSTRAINT', title: '3月に試験を始める', description: null }]) },
    projectCharter: { findUnique: jest.fn().mockResolvedValue(null) },
    gapItem: {
      findMany: jest.fn().mockResolvedValue([
        { id: 'g1', businessArea: '体制', asisDescription: '2人で対応', tobeDescription: '5人で対応', gapDescription: '3人不足している' },
      ]),
    },
    task: {
      findMany: jest.fn().mockResolvedValue([
        { id: 'z~deleted', title: '紙の帳票を作り直す', status: 'OPEN', isDeleted: true, deletedAt: new Date('2026-12-20T01:00:00Z'), deletedById: 'u9' },
      ]),
    },
  };
  const getTasks = { execute: jest.fn().mockResolvedValue({ tasks: TASKS, dependencies: [{ predecessorId: 'b', successorId: 'c' }] }) };
  const claude = { suggestMeetingTasks: jest.fn() };
  for (const reply of options.replies ?? [[RAW]]) {
    if (reply instanceof Error) claude.suggestMeetingTasks.mockRejectedValueOnce(reply);
    else claude.suggestMeetingTasks.mockResolvedValueOnce(reply);
  }
  const keys = { resolveForProject: jest.fn().mockResolvedValue(options.apiKey === undefined ? 'key' : options.apiKey) };
  const useCase = new SuggestMeetingTasksUseCase(prisma as never, getTasks as never, claude as never, keys as never);
  return { claude, getTasks, prisma, run: (input = {}) => useCase.execute({ userId: 'u1', projectId: 'p1', meetingOccurrenceId: 'm1', ...input }) };
}
const plansOf = async (...raw: unknown[]) => (await setup({ replies: [raw] }).run()).tasks;

beforeEach(() => jest.useFakeTimers({ now: new Date('2026-12-27T03:00:00Z') }));
afterEach(() => jest.useRealTimers());

describe('SuggestMeetingTasksUseCase', () => {
  it('会議の記録と、全体の日程・マイルストーン・これからの会議・期限・休みを渡す', async () => {
    const { run, claude, prisma } = setup();
    await run({ focus: ' 年内は動けない ' });
    expect(prisma.meetingOccurrence.findFirst.mock.calls[0][0].where).toEqual({ id: 'm1', projectId: 'p1' });
    expect(claude.suggestMeetingTasks).toHaveBeenCalledWith(
      {
        meeting: '連携の打合せ（2026-12-14、出席: 田中、佐藤）',
        records: ['E1 [決定事項] 要件の確定は1月末', 'E2 [議事録] 夜間に取り込む案が出た。', 'E3 [議事録] 佐藤が項目の一覧を1月8日までに送る。'],
        schedule: [
          'T1 [未着手] 要件の確定（2027-01-29〜2027-01-29、マイルストーン: 要件の確定）',
          'T2 [進行中] 項目の一覧を受け取る（2026-12-21〜2027-01-08、担当: 佐藤）',
          'T3 [未着手] 連携の方式を決める（日程なし、担当が未定、先に終える: T2）',
          'T4 [完了] 終わった作業（〜2026-12-01）',
        ],
        milestones: ['M1 要件の確定 2027-01-29'],
        meetings: ['2027-01-07 定例会', '定例会（毎週 木曜 10:00）'],
        deadlines: ['制約: 3月に試験を始める'],
        people: ['P1 田中（情報システム部・部長）'],
        daysOff: expect.arrayContaining(['2026-12-29〜2027-01-03 年末年始', '2027-01-11 成人の日']),
        focus: '年内は動けない',
        known: expect.arrayContaining(['K1 [2026-12-20に人が削除] 紙の帳票を作り直す']),
      },
      'key',
      expect.objectContaining({ projectId: 'p1', userId: 'u1' }),
    );
  });

  it('日程・マイルストーン・先に終えるタスク・根拠のそろった案を返す。中の番号は名前に直す', async () => {
    const { tasks, milestones } = await setup().run();
    expect(milestones).toEqual([{ name: '要件の確定', date: '2027-01-29' }]);
    expect(tasks).toEqual([{
      taskId: null, current: null, title: '取り込みの試作を作る', description: '夜間に取り込む案を試す', assigneeName: '田中',
      startDate: '2027-01-12', dueDate: '2027-01-22', milestone: '要件の確定', priority: 'HIGH',
      predecessors: [{ taskId: 'b', index: null, title: '項目の一覧を受け取る' }],
      reason: '「項目の一覧を受け取る」が終わってから始め、「要件の確定」の1週間前に終える',
      evidence: [{ label: '議事録', text: '夜間に取り込む案が出た。' }], warnings: [],
    }]);
  });

  it('人が前に削除したタスクは、新しい案にせず、削除済みとして返す', async () => {
    const { tasks, known } = await setup({ replies: [[{ sameAs: 'K1', reason: '再び依頼があった' }, { ...RAW, title: '紙の帳票を、作り直す' }, RAW]] }).run();
    expect(tasks.map((t) => t.title)).toEqual([RAW.title]);
    expect(known).toEqual([{ model: 'task', id: 'z', name: '紙の帳票を作り直す', state: 'DELETED', status: '2026-12-20に人が削除', reason: '再び依頼があった' }]);
  });

  it('登録済みのタスクには、足りない日程だけを案にする', async () => {
    const tasks = await plansOf(
      { ...RAW, existing: 'T3', title: '言い換えた題名', after: [] },
      { ...RAW, existing: 'T4' }, // 終わっている
      { ...RAW, existing: 'T2', startDate: '2026-12-21', dueDate: '2027-01-08' }, // 日程が同じ
      { ...RAW, title: '連携の方式を　決める' }, // 2回目
      { ...RAW, title: '項目の一覧を受け取る' }, // 新しい案でも、同じ題名は登録済みとみなす
    );
    expect(tasks.map((t) => [t.taskId, t.title, t.current])).toEqual([
      ['c', '連携の方式を決める', { startDate: null, dueDate: null }],
      ['b', '項目の一覧を受け取る', { startDate: '2026-12-21', dueDate: '2027-01-08' }],
    ]);
    expect(tasks[1].assigneeName).toBe('佐藤'); // もう決まっている担当は変えない
  });

  it('根拠のない案は捨てる。案どうしの前後は、捨てたあとの番号に直す', async () => {
    const tasks = await plansOf(
      { ...RAW, title: '根拠なし', evidence: ['E99'] },
      { ...RAW, title: '調べる', after: [], startDate: '2027-01-04', dueDate: '2027-01-08' },
      { ...RAW, title: '作る', after: ['N2', 'N1', 'N3', 'T99'] },
    );
    expect(tasks.map((t) => t.title)).toEqual(['調べる', '作る']);
    expect(tasks[1].predecessors).toEqual([{ taskId: null, index: 0, title: '調べる' }]);
  });

  it('読めない日付や、知らない担当・マイルストーンは空にする。日程の問題は知らせる', async () => {
    const [odd, late] = await plansOf(
      { ...RAW, title: 'あ', startDate: '来週', dueDate: '2027-13-01', assignee: '架空の人', milestone: 'M9', priority: '高' },
      { ...RAW, title: 'い', after: [], assignee: '佐藤', dueDate: '2027-02-02' },
    );
    expect(odd).toMatchObject({ startDate: null, dueDate: null, assigneeName: null, milestone: null, priority: 'MEDIUM' });
    expect(late.assigneeName).toBe('佐藤'); // 記録に出てくる名前は使える
    expect(late.warnings).toEqual(['マイルストーン「要件の確定」（1/29）に間に合いません。']);
  });

  it('貼り付けた議事録も読める。文章のない会議と、他のプロジェクトの会議は理由を返す', async () => {
    const pasted = setup({ meeting: null });
    await pasted.run({ meetingOccurrenceId: null, meetingText: '試作を作る。' });
    expect(pasted.claude.suggestMeetingTasks.mock.calls[0][0]).toMatchObject({ meeting: '貼り付けた議事録', records: ['E1 [議事録] 試作を作る。'] });
    await expect(setup({ meeting: null }).run()).rejects.toThrow();
    await expect(setup({ meeting: { ...MEETING, minutes: null, decisions: ' ' } }).run()).rejects.toThrow('文章がありません');
  });

  it('全文（文字起こし）があれば、要約のあとに読む。時刻だけの行や、話者の印は渡さない', async () => {
    const { run, claude } = setup({ meeting: { ...MEETING, decisions: null, minutes: '要約です。', transcript: '## 00:00:00\n[00:01] A: 見積の画面を直します。\n[00:09] 来週までに。' } });
    await run();
    expect(claude.suggestMeetingTasks.mock.calls[0][0].records).toEqual([
      'E1 [議事録] 要約です。', 'E2 [全文] 見積の画面を直します。', 'E3 [全文] 来週までに。',
    ]);
  });

  it('参加していない人は断り、AI の鍵がないときは理由を返す', async () => {
    const denied = setup();
    denied.getTasks.execute.mockRejectedValue(new Error('forbidden'));
    await expect(denied.run()).rejects.toThrow('forbidden');
    const noKey = setup({ apiKey: null });
    await expect(noKey.run()).rejects.toThrow('APIキーが未設定');
    for (const { claude } of [denied, noKey]) expect(claude.suggestMeetingTasks).not.toHaveBeenCalled();
  });

  it('読めない返事は1回だけやり直し、上限の失敗はそのまま返す', async () => {
    const retry = setup({ replies: [new Error('bad json'), [RAW]] });
    expect((await retry.run()).tasks).toHaveLength(1);
    const limit = setup({ replies: [new LlmRequestError('上限です')] });
    await expect(limit.run()).rejects.toThrow('上限です');
    expect(limit.claude.suggestMeetingTasks).toHaveBeenCalledTimes(1);
  });

  describe('GAP（課題）から作るとき', () => {
    const GAPS = [
      { gapItemId: 'g1' },
      { businessArea: '受注の画面', asisDescription: '紙で受ける', tobeDescription: '', gapDescription: '画面が無い' },
    ];

    it('会議の代わりに、GAP の内容を渡す。登録済みの GAP は中身を読み、もうあるタスクも添える', async () => {
      const { run, claude, prisma, getTasks } = setup();
      getTasks.execute.mockResolvedValue({ tasks: [...TASKS, row({ id: 'e', title: '応援の人を決める', gapItemId: 'g1' })], dependencies: [] });
      await run({ meetingOccurrenceId: null, gaps: GAPS });
      expect(prisma.gapItem.findMany.mock.calls[0][0].where).toEqual({ id: { in: ['g1'] }, projectId: 'p1' });
      const [context] = claude.suggestMeetingTasks.mock.calls[0];
      expect(context.fromGaps).toBe(true);
      expect(context.records).toEqual([
        'E1 [体制] 現状: 2人で対応 / 目指す姿: 5人で対応 / 差: 3人不足している / 登録済みのタスク: T4',
        'E2 [受注の画面] 現状: 紙で受ける / 差: 画面が無い',
      ]);
      expect(prisma.meetingOccurrence.findFirst).not.toHaveBeenCalled();
    });

    it('案ごとに、どの GAP の打ち手かを返す', async () => {
      const { run } = setup({ replies: [[{ ...RAW, evidence: ['E2'] }, { ...RAW, title: '応援の人を決める', evidence: ['E1'] }]] });
      const { tasks } = await run({ meetingOccurrenceId: null, gaps: GAPS });
      expect(tasks.map((t) => [t.title, t.gapIndex])).toEqual([[RAW.title, 1], ['応援の人を決める', 0]]);
    });

    it('ほかのプロジェクトの GAP と、内容の無い GAP は断る', async () => {
      await expect(setup().run({ meetingOccurrenceId: null, gaps: [{ gapItemId: 'x' }] })).rejects.toThrow('GapItem');
      await expect(setup().run({ meetingOccurrenceId: null, gaps: [{ businessArea: '体制' }] })).rejects.toThrow('GAP');
    });
  });
});
