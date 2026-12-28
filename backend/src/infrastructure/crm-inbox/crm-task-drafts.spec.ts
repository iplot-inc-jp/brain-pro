import { A, ORG, setup } from './crm-setup.for-spec';

const daysAgo = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString();
const recent = (data: Record<string, unknown> = {}, top: Record<string, unknown> = {}) =>
  [{ startedAt: daysAgo(1), ...data }, top] as const;

/** プロジェクトに入れた会議が、1 件届いているところ */
async function placed(data: Record<string, unknown> = {}, options: Parameters<typeof setup>[0] = {}) {
  const s = setup(options);
  await s.minutes(...recent(data));
  await s.inbox.assign(ORG, [s.idOf('定例')], A);
  const [meeting] = s.meetings(A);
  return { ...s, meeting, draft: () => s.db.rows('meetingTaskDraft')[0] };
}

describe('CRM から届いた会議の、タスク候補の作成の依頼', () => {
  it('プロジェクトに入ったら、その会議のタスク候補の作成を頼む', async () => {
    const s = await placed();
    expect(s.draft()).toMatchObject({ occurrenceId: s.meeting.id, status: 'PENDING', result: null });
    expect(s.start.mock.calls).toEqual([[s.meeting.id]]);
  });

  it('割り当て済みの顧客の会議は、届いたときに頼む', async () => {
    const s = setup();
    await s.say('m1', 'はじめまして');
    await s.inbox.setCompanyDefault(ORG, s.customer(), A);
    await s.minutes(...recent());
    expect(s.start).toHaveBeenCalledWith(s.meetings(A)[0].id);
  });

  it('2週間より前の会議・日時のない会議・記録のない会議では、作らない', async () => {
    for (const data of [{ startedAt: daysAgo(15) }, { startedAt: null }, { minutes: ' ', decisions: null, nextActions: '' }]) {
      const s = await placed(data);
      expect(s.meeting).toBeTruthy();
      expect(s.db.rows('meetingTaskDraft')).toEqual([]);
      expect(s.start).not.toHaveBeenCalled();
    }
  });

  it('同じ記録が送り直されても、作り直さない。記録が変わったら、作り直す', async () => {
    const s = await placed();
    s.db.rows('meetingTaskDraft')[0].status = 'READY';
    await s.minutes(...recent({ title: '定例（第2回）', startedAt: s.meeting.heldAt.toISOString() }));
    expect(s.meetings(A)[0].title).toBe('定例（第2回）');
    expect(s.start).toHaveBeenCalledTimes(1);
    expect(s.draft().status).toBe('READY');

    await s.minutes(...recent({ minutes: '書き直した議事録', startedAt: s.meeting.heldAt.toISOString() }));
    expect(s.start).toHaveBeenCalledTimes(2);
    expect(s.draft()).toMatchObject({ status: 'PENDING', attempts: 0, startedAt: null });
  });

  it('人が確認を終えた会議は、記録が変わっても作り直さない', async () => {
    const s = await placed();
    s.db.rows('meetingTaskDraft')[0].status = 'DONE';
    await s.minutes(...recent({ minutes: '書き直した議事録' }));
    expect(s.meetings(A)[0].minutes).toBe('書き直した議事録');
    expect(s.start).toHaveBeenCalledTimes(1);
    expect(s.draft().status).toBe('DONE');
  });

  it('作成を頼めなくても、会議は受け取る。候補は、あとで作れるように残る', async () => {
    const s = await placed({}, { start: jest.fn(async (_id: string): Promise<void> => { throw new Error('混み合っています'); }) });
    expect(s.meeting.title).toBe('定例');
    expect(s.draft().status).toBe('PENDING');
    expect(s.thread('定例').pending).toBe(false);
  });
});
