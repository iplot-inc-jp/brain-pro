import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ReadOnlyProvider } from '@/components/read-only-context';
import IssueTreeDetailPage from './page';

vi.mock('next/navigation', () => ({ useParams: () => ({ projectId: 'p1', treeId: 'tree1' }) }));

const node = (id: string, label: string, kind: string, parentId: string | null = null) => ({
  id, treeId: 'tree1', parentId, depth: parentId ? 1 : 0, order: 0, label, kind,
  verification: 'UNKNOWN', recommendation: 'NA', evidence: null, rootCauseNodeId: null,
  metadata: parentId ? { x: 300, y: 10 } : null,
});
const tree = {
  id: 'tree1', projectId: 'p1', pattern: 'WHY', name: '遅れの理由', rootQuestion: 'なぜ遅れるのか',
  nodes: [{ ...node('n1', 'なぜ遅れるのか', 'ISSUE'), evidence: '現場の声' }, node('n2', '入力が二重', 'CAUSE', 'n1')],
};
const data: Record<string, unknown> = {
  'issue-trees/tree1': tree,
  'projects/p1/gap-items': [{ issueTreeId: 'tree1', businessArea: '受注', gapDescription: '入力の手間が多い' }],
  'projects/p1/tasks': { tasks: [], dependencies: [] },
};

let calls: { call: string; body: unknown }[];
beforeEach(() => {
  calls = [];
  data['issue-trees/tree1'] = tree;
  localStorage.clear();
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      const path = url.replace(/^.*\/api\//, '');
      calls.push({ call: `${init?.method ?? 'GET'} ${path}`, body: init?.body ? JSON.parse(String(init.body)) : undefined });
      return new Response(JSON.stringify(data[path] ?? (path.includes('/tasks?') ? { tasks: [], dependencies: [] } : {})));
    }),
  );
});
afterEach(() => vi.unstubAllGlobals());

const open = async (canEdit = true) => {
  render(
    <ReadOnlyProvider value={{ canEdit, level: canEdit ? 'EDIT' : 'VIEW', loading: false }}>
      <IssueTreeDetailPage />
    </ReadOnlyProvider>,
  );
  await screen.findByText('入力が二重');
  return within(screen.getByRole('banner'));
};
const count = (call: string) => calls.filter((c) => c.call === call).length;

const task = (id: string, title: string, issueNodeId: string | null, extra = {}) => ({
  id, projectId: 'p1', parentId: null, title, issueNodeId, status: 'IN_PROGRESS', assigneeName: null, dueDate: null, progress: 0, order: 0, ...extra,
});

describe('原因・打ち手・タスクを1本でたどる', () => {
  const chain = {
    ...tree,
    nodes: [
      ...tree.nodes,
      { ...node('a1', '入力を1回にする', 'COUNTERMEASURE', 'n2'), depth: 2 },
      { ...node('a2', '献立と調理手順の類似検索', 'OPTION', 'n2'), depth: 2, order: 1 },
      { ...node('n4', '人が足りない', 'CAUSE', 'n1'), order: 1 },
    ],
  };
  beforeEach(() => {
    data['issue-trees/tree1'] = chain;
    data['projects/p1/tasks'] = {
      tasks: [
        task('t1', '共通の入力画面を作る', 'a1', { assigneeName: '佐藤', dueDate: '2099-01-20T00:00:00.000Z', progress: 30 }),
        task('t2', '2-4 献立・調理手順の類似検索', null),
      ],
      dependencies: [],
    };
  });
  afterEach(() => { data['projects/p1/tasks'] = { tasks: [], dependencies: [] }; });

  it('タスクも、打ち手の先にカードで並ぶ。状態・担当・期限が読め、押すとタスクが開く。隠すこともできる', async () => {
    const bar = await open();
    const card = await screen.findByTitle('タスクを開く：共通の入力画面を作る');
    expect(card).toHaveAttribute('href', '/dashboard/projects/p1/tasks/t1');
    for (const text of ['処理中', '佐藤', '30%']) expect(within(card).getByText(text)).toBeInTheDocument();
    expect(card.textContent).toMatch(/1\/20/);
    await userEvent.click(bar.getByRole('button', { name: 'タスク', pressed: true }));
    expect(screen.queryByTitle('タスクを開く：共通の入力画面を作る')).toBeNull();
    expect(screen.getByText('実行タスク 1')).toBeInTheDocument();
  });

  it('原因のカードから、打ち手を足せる。AI にも、原因と打ち手を分けて頼める', async () => {
    await open();
    fireEvent.click(screen.getByText('入力が二重'));
    const tools = within(await screen.findByRole('toolbar', { name: '「入力が二重」の操作' }));
    fireEvent.click(tools.getByText('打ち手を追加'));
    await waitFor(() => expect(count('POST issue-trees/tree1/nodes')).toBe(1));
    expect(calls.find((c) => c.call === 'POST issue-trees/tree1/nodes')?.body).toMatchObject({ parentId: 'n2', kind: 'COUNTERMEASURE' });
    fireEvent.click(tools.getByText('AIで打ち手'));
    await waitFor(() => expect(count('POST issue-trees/tree1/nodes/n2/ai-suggest')).toBe(1));
    expect(calls.find((c) => c.call.endsWith('ai-suggest'))?.body).toEqual({ kind: 'COUNTERMEASURE' });
  });

  it('打ち手の無い原因の数が出て、押すとそのカードへ行く', async () => {
    const bar = await open();
    await userEvent.click(bar.getByRole('button', { name: '打ち手のない原因 1' }));
    expect(await screen.findByRole('toolbar', { name: '「人が足りない」の操作' })).toBeInTheDocument();
  });

  it('タスクの無い打ち手を、もうあるタスクにつなぐか、新しいタスクにする', async () => {
    const bar = await open();
    await userEvent.click(await bar.findByRole('button', { name: 'タスクのない打ち手 1' }));
    const dialog = within(await screen.findByRole('dialog', { name: '打ち手をタスクにする' }));
    // 名前の近いタスクが、はじめから選ばれている
    expect(dialog.getByText('2-4 献立・調理手順の類似検索')).toBeInTheDocument();
    await userEvent.click(dialog.getByRole('button', { name: '1件を反映' }));
    await waitFor(() => expect(calls.find((c) => c.call === 'PUT tasks/t2')?.body).toEqual({ issueNodeId: 'a2' }));
    expect(count('POST projects/p1/tasks/generate-from-issue-tree')).toBe(0);
  });

  it('新しく作るを選ぶと、その打ち手だけがタスクになる', async () => {
    data['projects/p1/tasks'] = { tasks: [task('t1', '共通の入力画面を作る', 'a1')], dependencies: [] };
    const bar = await open();
    await userEvent.click(await bar.findByRole('button', { name: 'タスクのない打ち手 1' }));
    const dialog = within(await screen.findByRole('dialog', { name: '打ち手をタスクにする' }));
    expect(dialog.getByText('新しいタスクを作ります')).toBeInTheDocument();
    await userEvent.click(dialog.getByRole('button', { name: '1件を反映' }));
    await waitFor(() => expect(calls.find((c) => c.call.endsWith('generate-from-issue-tree'))?.body).toEqual({ issueTreeId: 'tree1', nodeIds: ['a2'] }));
  });

  it('カードのつなぎ先を、検索して変えられる。自分の下は選べない', async () => {
    await open();
    fireEvent.click(screen.getByText('入力が二重'));
    const panel = within(await screen.findByRole('complementary', { name: 'ノードを編集' }));
    await userEvent.click(panel.getByRole('button', { name: /^つなぎ先：なぜ遅れるのか/ }));
    const picker = within(await screen.findByRole('dialog', { name: 'つなぎ先を選ぶ' }));
    expect(picker.queryByText('入力を1回にする')).toBeNull();
    await userEvent.click(picker.getByText('人が足りない'));
    await waitFor(() => expect(calls.find((c) => c.call === 'PUT issue-trees/tree1/nodes/n2')?.body).toEqual({ parentId: 'n4' }));
  });

  it('打ち手だけのツリーを選ぶと、入る枚数を確かめてから1本にまとめられる', async () => {
    data['projects/p1/issue-trees'] = [chain, { id: 'tree2', name: '解決の方向', pattern: 'HOW' }];
    data['issue-trees/tree1/merge'] = { treeId: 'tree1', moved: 21, underCause: 17 };
    const bar = await open();
    await userEvent.click(bar.getByRole('button', { name: 'その他の操作' }));
    await userEvent.click(await screen.findByRole('menuitem', { name: 'ほかのツリーをまとめる' }));
    const dialog = within(await screen.findByRole('dialog', { name: 'ツリーを1本にまとめる' }));
    await userEvent.click(dialog.getByRole('button', { name: /^入れるツリー/ }));
    await userEvent.click(within(await screen.findByRole('dialog', { name: '入れるツリーを選ぶ' })).getByText('解決の方向'));
    expect(await dialog.findByText(/21枚.*17枚/)).toBeInTheDocument();
    expect(calls.filter((c) => c.call.endsWith('/merge')).map((c) => c.body)).toEqual([{ sourceTreeId: 'tree2', dryRun: true }]);
    await userEvent.click(dialog.getByRole('button', { name: 'まとめる' }));
    await waitFor(() => expect(calls.filter((c) => c.call.endsWith('/merge')).at(-1)?.body).toEqual({ sourceTreeId: 'tree2' }));
  });
});

describe('課題ツリー', () => {
  it('帯にはよく使う操作だけを出し、取り込み・再読み込みは「…」に入れる', async () => {
    const bar = await open();
    for (const name of ['整形', '狭める', '広げる', '角ばった線', '曲線']) {
      expect(bar.getByRole('button', { name })).toBeInTheDocument();
    }
    expect(bar.queryByRole('button', { name: /取り込み|再読/ })).toBeNull();
    await userEvent.click(bar.getByRole('button', { name: 'その他の操作' }));
    expect((await screen.findAllByRole('menuitem')).map((m) => m.textContent)).toEqual([
      '再読み込み', '共有', 'テキストから取り込み', 'ほかのツリーをまとめる', 'エクスポート', 'インポート',
    ]);
    await userEvent.click(screen.getByRole('menuitem', { name: 'テキストから取り込み' }));
    expect(await screen.findByRole('dialog', { name: 'テキストから取り込み' })).toBeInTheDocument();
  });

  it('いちばん上の問いへの追加は、帯のボタンでも N でもできる', async () => {
    const bar = await open();
    await userEvent.click(bar.getByRole('button', { name: 'なぜ?' }));
    await waitFor(() => expect(count('POST issue-trees/tree1/nodes')).toBe(1));
    await waitFor(() => expect(count('GET issue-trees/tree1')).toBe(2));
    fireEvent.keyDown(document.body, { key: 'n' });
    await waitFor(() => expect(count('POST issue-trees/tree1/nodes')).toBe(2));
    expect(calls.find((c) => c.call === 'POST issue-trees/tree1/nodes')?.body).toMatchObject({ parentId: 'n1' });
  });

  it('カードのボタンは、選んだカードにだけ出す', async () => {
    await open();
    expect(screen.queryByText('AIで原因')).toBeNull();
    expect(screen.queryByTitle('このノードを削除')).toBeNull();
    fireEvent.click(screen.getByText('入力が二重'));
    const tools = await screen.findByRole('toolbar', { name: '「入力が二重」の操作' });
    expect(within(tools).getByText('AIで原因')).toBeInTheDocument();
    expect(within(tools).getByTitle('このノードを削除')).toBeInTheDocument();
    // ほかのカードを選ぶと、そちらに移る
    fireEvent.click(screen.getByText('根拠: 現場の声'));
    expect(await screen.findByRole('toolbar', { name: '「なぜ遅れるのか」の操作' })).toBeInTheDocument();
    expect(screen.getAllByRole('toolbar')).toHaveLength(1);
  });

  it('枝が何本もあるときの「ルートの問い」も、選ぶとボタンが出る。問いは消せない', async () => {
    data['issue-trees/tree1'] = { ...tree, nodes: [...tree.nodes, node('n3', '人が足りない', 'CAUSE')] };
    await open();
    fireEvent.click(screen.getByText('ルートの問い'));
    const root = await screen.findByRole('toolbar', { name: '「なぜ遅れるのか」の操作' });
    expect(within(root).getByText('例を挿入')).toBeInTheDocument();
    expect(screen.queryByTitle('このノードを削除')).toBeNull();
  });

  it('起点の課題は、帯のボタンを押すと読める', async () => {
    const bar = await open();
    expect(screen.queryByText('入力の手間が多い')).toBeNull();
    await userEvent.click(await bar.findByRole('button', { name: '起点の課題' }));
    expect(await screen.findByText('入力の手間が多い')).toBeInTheDocument();
  });

  it('全画面でも、道具と右の編集パネルが使える', async () => {
    const bar = await open();
    await userEvent.click(within(screen.getByRole('group', { name: '図の大きさ' })).getByRole('button', { name: '全画面' }));
    expect(bar.queryByRole('button', { name: '整形' })).toBeNull();
    expect(screen.getByRole('button', { name: '整形' })).toBeInTheDocument();
    fireEvent.click(screen.getByText('入力が二重'));
    const panel = await screen.findByRole('complementary', { name: 'ノードを編集' });
    expect(panel.closest('.fixed')).not.toBeNull();
    fireEvent.keyDown(document.body, { key: 'Escape' });
    expect(bar.getByRole('button', { name: '整形' })).toBeInTheDocument();
  });

  it('「?」で使い方を開く', async () => {
    await open();
    fireEvent.keyDown(document.body, { key: '?', shiftKey: true });
    expect(await screen.findByRole('dialog', { name: /課題ツリーの使い方/ })).toBeInTheDocument();
  });

  it('閲覧だけの人は、中身は読めるが、編集のボタンは出ない', async () => {
    const bar = await open(false);
    expect(bar.queryByRole('button', { name: 'なぜ?' })).toBeNull();
    expect(bar.queryByRole('button', { name: '整形' })).toBeNull();
    expect(within(screen.getByRole('group', { name: '図の大きさ' })).getByRole('button', { name: '全画面' })).toBeInTheDocument();
    expect(screen.queryByText(/^AIで/)).toBeNull();
    expect(screen.queryByTitle('このノードを削除')).toBeNull();
    fireEvent.click(screen.getByText('入力が二重'));
    const panel = within(await screen.findByRole('complementary', { name: 'ノードの内容' }));
    expect(panel.getByDisplayValue('入力が二重')).toBeDisabled();
    // 「?」の説明は button 役の span なので、本物のボタンだけを見る
    expect(panel.getAllByRole('button').filter((b) => b.tagName === 'BUTTON').map((b) => b.textContent)).not.toContainEqual(
      expect.stringMatching(/削除|作成|AI|例を/),
    );
    await userEvent.click(panel.getByRole('button', { name: '閉じる' }));
    expect(screen.queryByRole('complementary')).toBeNull();
    fireEvent.click(screen.getByText('入力が二重'));
    fireEvent.keyDown(document.body, { key: 'n' });
    fireEvent.keyDown(document.body, { key: 'Delete' });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(calls.filter((c) => !c.call.startsWith('GET '))).toEqual([]);
  });
});
