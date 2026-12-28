import { act, render, screen, waitFor, within } from '@testing-library/react';
import { fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MeetingTaskPlan } from '@/lib/meeting-tasks';
import { MeetingTaskDialog } from './meeting-task-dialog';

const plan = (p: Partial<MeetingTaskPlan>): MeetingTaskPlan => ({
  taskId: null, current: null, title: '調べる', description: '取込の方式を調べる', assigneeName: '佐藤', startDate: '2027-01-05', dueDate: '2027-01-08',
  milestone: '要件の確定', priority: 'HIGH', predecessors: [], reason: 'マイルストーンの3週間前に終える', evidence: [{ label: '議事録', text: '佐藤が調べる' }], warnings: [], ...p,
});
const PLANS = [
  plan({}),
  plan({ title: '試作を作る', assigneeName: null, startDate: '2027-01-12', dueDate: '2027-01-22', predecessors: [{ taskId: null, index: 0, title: '調べる' }, { taskId: 'old', index: null, title: '一覧を受け取る' }] }),
  plan({ taskId: 'c', title: '方式を決める', current: { startDate: null, dueDate: null }, startDate: '2027-01-25', dueDate: '2027-01-25', warnings: ['同じ期間に、佐藤さんの他のタスクが5件あります。'] }),
];

let sent: { method: string; path: string; body: any }[];
let reply: (path: string, body: any) => unknown;
beforeEach(() => {
  sent = [];
  let n = 0;
  reply = (path) => {
    if (path.endsWith('/suggest-from-meeting')) return { tasks: PLANS, milestones: [{ name: '要件の確定', date: '2027-01-29' }, { name: '試験開始', date: '2027-03-01' }], cut: false };
    if (path.endsWith('/check-dates')) return { warnings: [[], ['マイルストーン「要件の確定」（1/29）に間に合いません。'], []], milestones: [] };
    return { id: `new${++n}` };
  };
  vi.stubGlobal('fetch', vi.fn(async (input: string, init: RequestInit = {}) => {
    const path = new URL(String(input)).pathname;
    const body = init.body ? JSON.parse(String(init.body)) : undefined;
    if (init.method) sent.push({ method: init.method, path, body });
    const result = reply(path, body);
    return result instanceof Response ? result : Response.json(result);
  }));
});
afterEach(() => vi.unstubAllGlobals());

const open = async (focus?: string) => {
  const user = userEvent.setup();
  render(<MeetingTaskDialog projectId="p1" meeting={{ id: 'm1', title: '連携の打合せ', heldAt: '2026-12-14T06:00:00Z' }} onClose={() => undefined} />);
  if (focus) await user.type(screen.getByLabelText(/日程の要望/), focus);
  await user.click(screen.getByRole('button', { name: '案を作成' }));
  await screen.findByRole('table');
  return user;
};
const row = (title: string) => screen.getByDisplayValue(title).closest('tbody') as HTMLElement;

describe('MeetingTaskDialog', () => {
  it('人が前に削除したタスクは、案と分けて出す', async () => {
    const first = reply;
    reply = (path, body) =>
      path.endsWith('/suggest-from-meeting')
        ? { ...(first(path, body) as object), known: [{ model: 'task', id: 'z', name: '紙の帳票を作り直す', state: 'DELETED', status: '2026-12-20に人が削除', reason: null }] }
        : first(path, body);
    await open();
    expect(within(screen.getByRole('region', { name: '削除済み 1件' })).getByRole('button', { name: '「紙の帳票を作り直す」を復元' })).toBeTruthy();
  });

  it('開いただけでは AI を使わない。作ると、日程・理由・根拠・マイルストーンが並ぶ', async () => {
    const { unmount } = render(<MeetingTaskDialog projectId="p1" meeting={{ id: 'm1', title: '連携の打合せ', heldAt: null }} onClose={() => undefined} />);
    expect(sent).toEqual([]);
    unmount();
    await open('年内は動けない');
    expect(sent[0]).toEqual({ method: 'POST', path: '/api/projects/p1/tasks/suggest-from-meeting', body: { meetingOccurrenceId: 'm1', focus: '年内は動けない' } });
    const first = within(row('調べる'));
    expect(first.getByLabelText('開始日')).toHaveValue('2027-01-05');
    expect(first.getByLabelText('期限')).toHaveValue('2027-01-08');
    expect(first.getByText('マイルストーンの3週間前に終える')).toBeTruthy();
    expect(first.getByText(/佐藤が調べる/)).toBeTruthy();
    expect(within(row('方式を決める')).getByText(/登録済み/)).toBeTruthy();
    expect(within(row('方式を決める')).getByText(/他のタスクが5件/)).toBeTruthy();
    expect(screen.getByText(/要件の確定.*1\/29/)).toBeTruthy();
  });

  it('日付を直すと、全体の日程と見比べ直す。選んでいないものは見比べない', async () => {
    const user = await open();
    await user.click(within(row('方式を決める')).getByRole('checkbox'));
    fireEvent.change(within(row('試作を作る')).getByLabelText('期限'), { target: { value: '2027-02-02' } });
    expect(await within(row('試作を作る')).findByText(/に間に合いません/)).toBeTruthy();
    const checks = sent.filter((s) => s.path.endsWith('/check-dates'));
    expect(checks).toHaveLength(1); // 続けて直しても、まとめて1回
    expect(checks[0].body.tasks).toEqual([
      { title: '調べる', startDate: '2027-01-05', dueDate: '2027-01-08', assigneeName: '佐藤', milestone: '要件の確定', predecessorIds: [], predecessorIndexes: [] },
      { title: '試作を作る', startDate: '2027-01-12', dueDate: '2027-02-02', milestone: '要件の確定', predecessorIds: ['old'], predecessorIndexes: [0] },
      {},
    ]);
  });

  it('選んだものだけを登録する。登録済みのタスクには日付だけを入れ、前後の関係もつなぐ', async () => {
    const user = await open();
    await user.click(screen.getByRole('button', { name: '3件を登録' }));
    expect(await screen.findByText(/3件を登録しました/)).toBeTruthy();
    const [first, second, dep1, dep2, third] = sent.slice(1);
    expect(first).toMatchObject({
      method: 'POST', path: '/api/projects/p1/tasks',
      body: { title: '調べる', assigneeName: '佐藤', startDate: '2027-01-05', dueDate: '2027-01-08', milestone: '要件の確定', priority: 'HIGH' },
    });
    expect(first.body.description).toBe('取込の方式を調べる\n\n日程の理由: マイルストーンの3週間前に終える\n間に合わせるマイルストーン: 要件の確定\n「連携の打合せ」（2026-12-14）の議事録から');
    expect(second.body.title).toBe('試作を作る');
    expect([dep1, dep2].map((d) => [d.path, d.body.predecessorId])).toEqual([['/api/tasks/new2/dependencies', 'new1'], ['/api/tasks/new2/dependencies', 'old']]);
    // 1日だけのタスクにマイルストーンの名前を入れると、ガントでマイルストーン（◆）になってしまう
    expect(third).toEqual({ method: 'PUT', path: '/api/tasks/c', body: { startDate: '2027-01-25', dueDate: '2027-01-25', assigneeName: '佐藤' } });
    expect(screen.getByRole('link', { name: /ガントで表示/ })).toHaveAttribute('href', '/dashboard/projects/p1/tasks/gantt');
    expect(screen.queryByRole('button', { name: /件を登録/ })).toBeNull();
  });

  it('途中で失敗したら、できたものに印を付け、残りだけをもう一度登録できる', async () => {
    const user = await open();
    const ok = reply;
    reply = (path, body) => (body?.title === '試作を作る' ? Response.json({ message: '接続が切れました' }, { status: 500 }) : ok(path, body));
    await user.click(screen.getByRole('button', { name: '3件を登録' }));
    expect((await screen.findByRole('alert')).textContent).toContain('接続が切れました');
    reply = ok;
    sent = [];
    await user.click(screen.getByRole('button', { name: '1件を登録' }));
    await waitFor(() => expect(screen.queryByRole('button', { name: /件を登録$/ })).toBeNull());
    expect(sent.filter((s) => s.path === '/api/projects/p1/tasks').map((s) => s.body.title)).toEqual(['試作を作る']);
    expect(sent.some((s) => s.body.predecessorId === 'new1')).toBe(true); // 前に登録した分ともつながる
  });

  it('AI の失敗は理由を出し、案がないときはそう伝える', async () => {
    reply = () => Response.json({ message: 'AI鍵が未設定です。' }, { status: 400 });
    const user = userEvent.setup();
    render(<MeetingTaskDialog projectId="p1" meeting={{ id: 'm1', title: 'x', heldAt: null }} onClose={() => undefined} />);
    await user.click(screen.getByRole('button', { name: '案を作成' }));
    expect((await screen.findByRole('alert')).textContent).toContain('AI鍵が未設定です。');
    reply = () => ({ tasks: [], milestones: [], cut: true });
    await user.click(screen.getByRole('button', { name: '案を作成' }));
    expect(await screen.findByText(/新しいタスクは見つかりませんでした/)).toBeTruthy();
    expect(screen.getByText(/途中まで/)).toBeTruthy();
    await act(async () => undefined);
  });
});
