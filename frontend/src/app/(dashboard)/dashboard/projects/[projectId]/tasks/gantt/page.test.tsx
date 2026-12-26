import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { GanttBoardProps } from '@/components/gantt/GanttBoard';
import { ReadOnlyProvider } from '@/components/read-only-context';
import GanttPage from './page';

const { board } = vi.hoisted(() => ({ board: { props: null as unknown } }));
vi.mock('next/navigation', () => ({ useParams: () => ({ projectId: 'p1' }) }));
// jsdom では大きさを測れないため、表とタイムラインに渡した内容だけを見る
vi.mock('@/components/gantt/GanttBoard', () => ({
  GanttBoard: (props: GanttBoardProps) => {
    board.props = props;
    return <button onClick={() => props.onOpen('t1')}>表とタイムライン</button>;
  },
}));

const task = {
  id: 't1', projectId: 'p1', parentId: null, title: '要件をまとめる', description: null, status: 'TODO', priority: 'MEDIUM',
  assigneeName: null, assigneeRoleId: null, startDate: '2020-01-01', dueDate: '2020-01-10', progress: 40,
  estimatedHours: null, actualHours: null, milestone: null, category: null, order: 0, issueNodeId: null,
};
const data: Record<string, unknown> = {
  'projects/p1/tasks': { tasks: [task], dependencies: [] },
  'projects/p1/issue-nodes': [{ id: 'n1', label: '原因', treeId: 'tree1', treeTitle: '遅れの理由' }],
  'projects/p1/tasks/generate-from-issue-tree': { created: 2, skipped: 0 },
  'user-settings': { settings: {} },
  'auth/me': { name: '私' },
};

let writes: { call: string; body: unknown }[];
beforeEach(() => {
  writes = [];
  board.props = null;
  localStorage.clear();
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      const path = url.replace(/^.*\/api\//, '');
      if (init?.method) writes.push({ call: `${init.method} ${path}`, body: init.body ? JSON.parse(String(init.body)) : undefined });
      return new Response(JSON.stringify(data[path] ?? []));
    }),
  );
});
afterEach(() => {
  cleanup(); // 閉じるときに、待っている設定の保存を送り切る
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const open = async (canEdit = true) => {
  render(
    <ReadOnlyProvider value={{ canEdit, level: canEdit ? 'EDIT' : 'VIEW', loading: false }}>
      <GanttPage />
    </ReadOnlyProvider>,
  );
  await screen.findByRole('button', { name: '表とタイムライン' });
  return within(screen.getByRole('banner'));
};
const view = () => (board.props as GanttBoardProps).view;

describe('ガント', () => {
  it('ビューの切り替え・絞り込み・粒度・追加は、上の1本の帯にそろう', async () => {
    const bar = await open();
    await userEvent.click(bar.getByRole('button', { name: 'エピック別' }));
    expect(view().groupBy).toBe('epic');
    await userEvent.click(bar.getByRole('button', { name: '月' }));
    expect(view().zoom).toBe('month');
    expect(bar.getByRole('textbox', { name: 'タスクを検索' })).toBeInTheDocument();
    expect(bar.getByRole('button', { name: /絞り込み/ })).toBeInTheDocument();
    expect(bar.getByRole('button', { name: '新規' })).toBeInTheDocument();
  });

  it('グループ・並べ替え・列・依存の矢印は「表示」にまとまる', async () => {
    const bar = await open();
    await userEvent.click(bar.getByRole('button', { name: '表示' }));
    expect(await screen.findByRole('menuitem', { name: /グループ/ })).toBeInTheDocument();
    expect(screen.getByRole('menuitem', { name: /並べ替え/ })).toBeInTheDocument();
    expect(screen.getByRole('menuitem', { name: '列' })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('menuitemcheckbox', { name: '依存の矢印' }));
    expect(view().showDependencies).toBe(false);
  });

  it('進捗を押すと計画の状況が開き、期限切れだけに絞れる', async () => {
    const bar = await open();
    await userEvent.click(bar.getByRole('button', { name: /進捗 40%/ }));
    expect(await screen.findByText('2020/1/10')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('menuitem', { name: /期限切れ/ }));
    expect(view().filters.overdueOnly).toBe(true);
    expect(bar.getByRole('button', { name: '絞り込み 1件' })).toBeInTheDocument();
  });

  it('課題ツリーからの生成とベースラインは「…」にある', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    const bar = await open();
    await waitFor(() => expect(fetch).toHaveBeenCalledWith(expect.stringContaining('issue-nodes'), expect.anything()));
    await userEvent.click(bar.getByRole('button', { name: 'その他の操作' }));
    await userEvent.click(await screen.findByRole('menuitem', { name: /ベースラインに記録/ }));
    await waitFor(() => expect(writes).toContainEqual({ call: 'POST projects/p1/tasks/baseline', body: {} }));

    await userEvent.click(bar.getByRole('button', { name: 'その他の操作' }));
    await userEvent.click(await screen.findByRole('menuitem', { name: 'イシューツリーから生成' }));
    await userEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: '遅れの理由' }));
    await waitFor(() =>
      expect(writes).toContainEqual({ call: 'POST projects/p1/tasks/generate-from-issue-tree', body: { issueTreeId: 'tree1' } }),
    );
  });

  it('詳細は図の横に開き、Esc で閉じる。全画面でも同じ操作が出る', async () => {
    const bar = await open();
    await userEvent.click(bar.getByRole('button', { name: '全画面' }));
    expect(bar.queryByRole('button', { name: '新規' })).toBeNull();
    expect(screen.getByRole('button', { name: '新規' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'スプリント別' })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: '表とタイムライン' }));
    expect(screen.getByRole('dialog', { name: '要件をまとめるの詳細' })).toBeInTheDocument();
    fireEvent.keyDown(document.body, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
    fireEvent.keyDown(document.body, { key: 'Escape' });
    expect(bar.getByRole('button', { name: '新規' })).toBeInTheDocument();
  });

  it('閲覧だけの人には、追加・生成・ベースラインを出さない', async () => {
    const bar = await open(false);
    expect(bar.queryByRole('button', { name: '新規' })).toBeNull();
    expect(bar.queryByRole('button', { name: 'その他の操作' })).toBeNull();
    expect(bar.getByRole('button', { name: '表示' })).toBeInTheDocument();
  });
});
