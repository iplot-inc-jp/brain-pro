import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { GapSource } from '@/lib/gap-tasks';
import { GapTaskDialog } from './gap-task-dialog';

const GAPS: GapSource[] = [
  { businessArea: '体制', asisDescription: '2人', tobeDescription: '5人', gapDescription: '3人不足' },
  { gapItemId: 'gap-1', businessArea: '費用', asisDescription: '', tobeDescription: '年100万円', gapDescription: '500万円の削減', ownerName: '佐藤', priority: 'HIGH' },
];
const TASKS = [
  { id: 't1', title: '見積を取る', gapItemId: 'gap-1' },
  { id: 't2', title: '募集を始める', gapItemId: null },
  { id: 't3', title: '台帳を作る', gapItemId: 'gap-9' },
];
const plan = (over: object) => ({
  taskId: null, current: null, title: '募集要項を作る', description: null, assigneeName: null, startDate: '2027-01-12', dueDate: '2027-01-15', milestone: null,
  priority: 'MEDIUM', predecessors: [], reason: '採用に2か月かかるため', evidence: [{ label: '体制', text: '差: 3人不足' }], warnings: [], gapIndex: 0, ...over,
});
let sent: { method: string; path: string; body: any }[];
let reply: (path: string, method: string, body: any) => unknown;
beforeEach(() => {
  sent = [];
  let n = 0;
  reply = (path, method) => {
    if (path.endsWith('/check-dates')) return { warnings: [], milestones: [{ name: '要件の確定', date: '2027-01-29' }] };
    if (path.endsWith('/suggest-from-gaps')) return { tasks: [plan({}), plan({ title: '面接する', predecessors: [{ taskId: null, index: 0, title: '募集要項を作る' }] })], known: [], milestones: [], cut: false };
    if (method === 'GET' && path.endsWith('/tasks')) return { tasks: TASKS, dependencies: [] };
    if (path.endsWith('/gap-items')) return { id: 'gap-new', businessArea: '体制', gapDescription: '3人不足' };
    return { id: `new${++n}` };
  };
  vi.stubGlobal('fetch', vi.fn(async (input: string, init: RequestInit = {}) => {
    const path = new URL(String(input)).pathname;
    const body = init.body ? JSON.parse(String(init.body)) : undefined;
    if (init.method) sent.push({ method: init.method, path, body });
    const result = reply(path, init.method ?? 'GET', body);
    return result instanceof Response ? result : Response.json(result);
  }));
});
afterEach(() => vi.unstubAllGlobals());

const open = async (gaps = GAPS) => {
  const onCreated = vi.fn();
  render(<GapTaskDialog projectId="p1" gaps={gaps} onCreated={onCreated} onClose={() => undefined} />);
  await screen.findByRole('table');
  return { user: userEvent.setup(), onCreated };
};
const row = (title: string) => screen.getByDisplayValue(title).closest('tbody') as HTMLElement;
const posts = (end: string) => sent.filter((s) => s.path.endsWith(end) && s.method === 'POST');

describe('GAP からタスクを作る', () => {
  it('開くと、GAP ごとに1件ずつ並ぶ。AI は使わず、何も登録しない', async () => {
    await open();
    expect(posts('/suggest-from-gaps')).toEqual([]);
    expect(posts('/projects/p1/tasks')).toEqual([]);
    expect(within(row('体制：3人不足')).getByRole('checkbox')).toBeChecked();
    // もうタスクがある GAP は、知らせて、はじめは選ばない
    const second = within(row('費用：500万円の削減'));
    expect(second.getByRole('checkbox')).not.toBeChecked();
    expect(second.getByText(/登録済みのタスク/).closest('p')).toHaveTextContent('見積を取る');
    expect(second.getByRole('button', { name: /担当/ })).toHaveTextContent('佐藤');
    expect(screen.getByText(/要件の確定/)).toBeTruthy();
  });

  it('登録すると、GAP一覧に無い項目を先に足してつなぎ、日付と担当もそのまま入る', async () => {
    const { user, onCreated } = await open();
    fireEvent.change(within(row('体制：3人不足')).getByLabelText('期限'), { target: { value: '2027-01-20' } });
    await user.click(within(row('費用：500万円の削減')).getByRole('checkbox'));
    await user.click(screen.getByRole('button', { name: '2件を登録' }));
    expect(await screen.findByText(/2件を登録しました/)).toBeTruthy();
    expect(posts('/gap-items').map((s) => s.body)).toEqual([{ businessArea: '体制', asisDescription: '2人', tobeDescription: '5人', gapDescription: '3人不足' }]);
    expect(onCreated).toHaveBeenCalledWith(0, { id: 'gap-new', businessArea: '体制', gapDescription: '3人不足' });
    const [first, second] = posts('/projects/p1/tasks').map((s) => s.body);
    expect(first).toMatchObject({ title: '体制：3人不足', gapItemId: 'gap-new', dueDate: '2027-01-20', priority: 'MEDIUM' });
    expect(first.description).toContain('現状: 2人\n目指す姿: 5人\n差: 3人不足');
    expect(second).toMatchObject({ title: '費用：500万円の削減', gapItemId: 'gap-1', assigneeName: '佐藤', priority: 'HIGH' });
  });

  it('AI に頼むと、作業に分けて日程を付ける。同じ GAP のタスクが何件でも、GAP一覧には1回だけ足す', async () => {
    const { user } = await open();
    await user.type(screen.getByLabelText(/日程の要望/), '1月から');
    await user.click(screen.getByRole('button', { name: 'AIで作成' }));
    await screen.findByDisplayValue('面接する');
    expect(posts('/suggest-from-gaps')[0].body).toEqual({
      gaps: [{ businessArea: '体制', asisDescription: '2人', tobeDescription: '5人', gapDescription: '3人不足' }, { gapItemId: 'gap-1' }],
      focus: '1月から',
    });
    await user.click(screen.getByRole('button', { name: '2件を登録' }));
    expect(await screen.findByText(/2件を登録しました/)).toBeTruthy();
    expect(posts('/gap-items')).toHaveLength(1);
    expect(posts('/projects/p1/tasks').map((s) => [s.body.title, s.body.gapItemId])).toEqual([['募集要項を作る', 'gap-new'], ['面接する', 'gap-new']]);
    expect(posts('/dependencies')).toHaveLength(1);
  });

  it('登録済みのタスクに日程を入れるときは、まだどの GAP にもつながっていないものだけをつなぐ', async () => {
    const base = reply;
    const current = { startDate: null, dueDate: null };
    reply = (path, method, body) =>
      path.endsWith('/suggest-from-gaps')
        ? { tasks: [plan({ taskId: 't2', title: '募集を始める', current, gapIndex: 1 }), plan({ taskId: 't3', title: '台帳を作る', current, gapIndex: 1 })], known: [], milestones: [], cut: false }
        : base(path, method, body);
    const { user } = await open();
    await user.click(screen.getByRole('button', { name: 'AIで作成' }));
    await screen.findByDisplayValue('募集を始める');
    await user.click(screen.getByRole('button', { name: '2件を登録' }));
    await screen.findByText(/2件を登録しました/);
    const puts = sent.filter((s) => s.method === 'PUT');
    expect(puts.map((s) => [s.path, s.body.gapItemId])).toEqual([['/api/tasks/t2', 'gap-1'], ['/api/tasks/t3', undefined]]);
  });

  it('GAP一覧に足せなかったら、理由を出し、タスクも作らない。もう一度登録できる', async () => {
    const base = reply;
    reply = (path, method, body) => (path.endsWith('/gap-items') ? Response.json({ message: '接続が切れました' }, { status: 500 }) : base(path, method, body));
    const { user } = await open([GAPS[0]]);
    await user.click(screen.getByRole('button', { name: '1件を登録' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('接続が切れました');
    expect(posts('/projects/p1/tasks')).toEqual([]);
    reply = base;
    await user.click(screen.getByRole('button', { name: '1件を登録' }));
    await waitFor(() => expect(posts('/projects/p1/tasks')).toHaveLength(1));
  });
});
