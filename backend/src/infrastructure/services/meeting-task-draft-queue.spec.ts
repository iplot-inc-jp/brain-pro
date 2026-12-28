import { FakePrisma } from './fake-prisma.for-spec';
import { MeetingTaskDraftQueue } from './meeting-task-draft-queue.service';

const NOW = new Date('2026-12-28T03:00:00Z');
const minutesAgo = (n: number) => new Date(NOW.getTime() - n * 60_000);

function setup(inBackground = true) {
  const db = new FakePrisma();
  db.seed('organization', { id: 'org', name: '見本の会社', slug: 'sample' });
  db.seed('project', { id: 'p1', organizationId: 'org', name: '発注の見直し', slug: 'a' });
  const jobs = { inBackground, enqueue: jest.fn(async () => ({})) };
  const add = (id: string, draft: Record<string, unknown>, meeting: Record<string, unknown> = {}) => {
    db.seed('meetingOccurrence', { id, projectId: 'p1', title: id, ...meeting });
    db.seed('meetingTaskDraft', { id: `d-${id}`, occurrenceId: id, recordHash: 'x', ...draft });
  };
  return { db, jobs, add, queue: new MeetingTaskDraftQueue(db as never, jobs as never) };
}
beforeEach(() => jest.useFakeTimers({ now: NOW }));
afterEach(() => jest.useRealTimers());

describe('タスク候補の作成の依頼', () => {
  it('プロジェクトの裏の処理として頼み、頼んだ日時を残す', async () => {
    const s = setup();
    s.add('o1', { requestedAt: minutesAgo(60) });
    await s.queue.start('o1');
    expect(s.jobs.enqueue).toHaveBeenCalledWith('MEETING_TASKS', { occurrenceId: 'o1' }, { projectId: 'p1' });
    expect(s.db.row('meetingTaskDraft', 'd-o1')!.requestedAt).toEqual(NOW);
  });

  it('裏の処理が無い環境（手元）では、終わるのを待たない', async () => {
    const s = setup(false);
    s.add('o1', {});
    s.jobs.enqueue.mockImplementation(() => new Promise(() => undefined));
    await expect(s.queue.start('o1')).resolves.toBeUndefined();
  });

  it('頼んだまま 15 分たっても作られていないものだけを、もう一度頼む', async () => {
    const s = setup();
    s.add('old', { requestedAt: minutesAgo(16) });
    s.add('new', { requestedAt: minutesAgo(3) });
    s.add('ready', { status: 'READY', requestedAt: minutesAgo(90) });
    s.add('deleted', { requestedAt: minutesAgo(90) }, { isDeleted: true });
    await s.queue.resume('p1');
    expect(s.jobs.enqueue.mock.calls.map((call: unknown[]) => (call[1] as { occurrenceId: string }).occurrenceId)).toEqual(['old']);
    await s.queue.resume('p2');
    expect(s.jobs.enqueue).toHaveBeenCalledTimes(1);
  });
});
