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
  'projects/p1/tasks?issueNodeId=n2': { tasks: [], dependencies: [] },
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
      return new Response(JSON.stringify(data[path] ?? {}));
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

describe('課題ツリー', () => {
  it('帯にはよく使う操作だけを出し、取り込み・再読み込みは「…」に入れる', async () => {
    const bar = await open();
    for (const name of ['整形', '狭める', '広げる', '角ばった線', '曲線']) {
      expect(bar.getByRole('button', { name })).toBeInTheDocument();
    }
    expect(bar.queryByRole('button', { name: /取り込み|再読/ })).toBeNull();
    await userEvent.click(bar.getByRole('button', { name: 'その他の操作' }));
    expect((await screen.findAllByRole('menuitem')).map((m) => m.textContent)).toEqual([
      '再読み込み', '共有', 'テキストから取り込み', 'エクスポート', 'インポート',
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
    expect(screen.queryByText('AI候補')).toBeNull();
    expect(screen.queryByTitle('このノードを削除')).toBeNull();
    fireEvent.click(screen.getByText('入力が二重'));
    const tools = await screen.findByRole('toolbar', { name: '「入力が二重」の操作' });
    expect(within(tools).getByText('AI候補')).toBeInTheDocument();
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
    expect(screen.queryByText('AI候補')).toBeNull();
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
