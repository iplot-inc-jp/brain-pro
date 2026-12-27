import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ReadOnlyProvider } from '@/components/read-only-context';
import KnowledgeGraphPage from './page';

vi.mock('next/navigation', () => ({ useParams: () => ({ projectId: 'p1' }) }));

const node = (id: string, label: string, over: object) => ({
  id, label, projectId: 'p1', type: 'ENTITY', entityKind: 'SYSTEM', description: null, color: null,
  positionX: 0, positionY: 0, mentionCount: 1, ...over,
});
let graph: { nodes: object[]; edges: object[]; documents: object[]; mentions: object[] };
let pending: { id: string; title: string }[];
let extract: (id: string) => Response;
let calls: string[];
beforeEach(() => {
  calls = [];
  graph = {
    nodes: [
      node('n1', '基幹システム', {}),
      node('n2', '営業部', { entityKind: 'ORG', positionY: 100 }),
      node('n3', '受注', { type: 'TAG', entityKind: null, positionY: 200 }),
    ],
    edges: [],
    documents: [{ id: 'd1', title: '議事録', positionX: 0, positionY: 300 }],
    mentions: [{ documentId: 'd1', nodeId: 'n1' }],
  };
  pending = [];
  extract = (id) => {
    pending = pending.filter((d) => d.id !== id);
    return new Response(JSON.stringify({ created: { nodes: 3, mentions: 3, relations: 1 } }));
  };
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  // 画面の外の要素は描かれないため、描く面に大きさを与える
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue({ width: 1000, height: 800, left: 0, top: 0, right: 1000, bottom: 800, x: 0, y: 0, toJSON: () => ({}) });
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      const path = String(url).replace(/^.*\/api\//, '');
      calls.push(path);
      if (path.endsWith('/graph/pending')) return new Response(JSON.stringify({ documents: pending }));
      if (path.endsWith('/extract')) return extract(path.split('/')[1]);
      const body = path.includes('/knowledge/search')
        ? { nodes: [graph.nodes[0]], documents: graph.documents }
        : path.startsWith('knowledge-nodes/')
          ? { node: graph.nodes[0], mentions: [], outRelations: [], inRelations: [] }
          : graph;
      return new Response(JSON.stringify(body));
    }),
  );
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const show = (canEdit = true) =>
  render(
    <ReadOnlyProvider value={{ canEdit, level: canEdit ? 'EDIT' : 'VIEW', loading: false }}>
      <KnowledgeGraphPage />
    </ReadOnlyProvider>,
  );
const bar = () => within(screen.getByRole('banner'));

describe('ナレッジグラフ', () => {
  it('検索は帯に、表示の絞り込みは図の上の凡例に置く', async () => {
    show();
    expect(await screen.findByText('基幹システム')).toBeInTheDocument();
    expect(bar().getByRole('link', { name: 'プロジェクトへ戻る' })).toHaveAttribute('href', '/dashboard/projects/p1');
    expect(bar().getByPlaceholderText('ラベル検索…')).toBeInTheDocument();
    const legend = within(screen.getByRole('group', { name: '表示する種類' }));
    await userEvent.click(legend.getByRole('button', { name: '組織', pressed: true }));
    expect(screen.queryByText('営業部')).toBeNull();
    await userEvent.click(legend.getByRole('button', { name: 'タグ' }));
    expect(screen.queryByText('受注')).toBeNull();
    expect(screen.getByText('基幹システム')).toBeInTheDocument();
  });

  it('検索すると件数が出て、隠れている文書もその場で表示できる', async () => {
    show();
    await screen.findByText('基幹システム');
    await userEvent.type(bar().getByPlaceholderText('ラベル検索…'), '基幹');
    expect(await bar().findByText(/ノード 1 件/)).toBeInTheDocument();
    expect(screen.queryByText('議事録')).toBeNull();
    await userEvent.click(bar().getByRole('button', { name: '（文書を表示）' }));
    expect(screen.getByText('議事録')).toBeInTheDocument();
  });

  it('「読み直す」で図を読み直す', async () => {
    show();
    await screen.findByText('基幹システム');
    calls.length = 0;
    await userEvent.click(bar().getByRole('button', { name: '読み直す' }));
    await waitFor(() => expect(calls.slice().sort()).toEqual(['projects/p1/knowledge/graph', 'projects/p1/knowledge/graph/pending']));
  });

  it('まだ何も無いときは、取り込みへ案内し、検索と絞り込みは出さない', async () => {
    graph = { nodes: [], edges: [], documents: [], mentions: [] };
    show();
    expect(await screen.findByRole('link', { name: /取り込み/ })).toHaveAttribute('href', '/dashboard/projects/p1/knowledge/ingestion');
    expect(screen.queryByPlaceholderText('ラベル検索…')).toBeNull();
    expect(screen.queryByRole('group', { name: '表示する種類' })).toBeNull();
  });
});

describe('ノードが多くても読めるように', () => {
  const edge = { id: 'e1', projectId: 'p1', fromNodeId: 'n1', toNodeId: 'n2', label: '値を渡す', type: null, confidence: null, sourceDocumentId: null };
  // 名前は横の説明にも出るので、図の中だけを見る
  const drawn = (label: string) => screen.getAllByText(label).find((e) => e.closest('g[data-node]'))!;
  const opacity = (label: string) => (drawn(label).closest('g[data-node]') as SVGGElement).style.opacity;

  it('ノードを選ぶと、つながりのある相手だけが濃く残る', async () => {
    graph.edges = [edge];
    show();
    await userEvent.click(await screen.findByText('基幹システム'));
    expect([opacity('基幹システム'), opacity('営業部'), opacity('受注')]).toEqual(['1', '1', '0.2']);
  });

  it('小さく表示しているときは、線の言葉を出さず、名前を大きく出す', async () => {
    graph.edges = [edge];
    show();
    expect(await screen.findByText('値を渡す')).toBeInTheDocument();
    const small = Number(screen.getByText('基幹システム').getAttribute('font-size'));
    for (let i = 0; i < 12; i++) await userEvent.click(screen.getByRole('button', { name: '縮小' }));
    expect(screen.queryByText('値を渡す')).toBeNull();
    expect(Number(screen.getByText('基幹システム').getAttribute('font-size'))).toBeGreaterThan(small);
  });
});

describe('グラフを更新（あとから足した文書をつなぐ）', () => {
  const two = [{ id: 'd2', title: '見積のメモ' }, { id: 'd3', title: '画面の一覧' }];

  it('つながっていない文書があれば件数を出し、確かめてから1件ずつ読んで、図を読み直す', async () => {
    pending = two;
    show();
    await userEvent.click(await screen.findByRole('button', { name: /グラフを更新.*2件/ }));
    const dialog = screen.getByRole('dialog', { name: 'グラフを更新' });
    expect(dialog).toHaveTextContent('見積のメモ');
    expect(dialog).toHaveTextContent('AIの利用料');
    expect(calls.filter((c) => c.endsWith('/extract'))).toEqual([]);
    const reads = () => calls.filter((c) => c.endsWith('/knowledge/graph')).length;
    const before = reads();
    await userEvent.click(within(dialog).getByRole('button', { name: '2件を読んでつなぐ' }));
    expect(await within(dialog).findByText('2件をつなぎました。')).toBeInTheDocument();
    expect(calls.filter((c) => c.endsWith('/extract'))).toEqual(['knowledge-documents/d2/extract', 'knowledge-documents/d3/extract']);
    expect(reads()).toBeGreaterThan(before);
  });

  it('読めなかった文書は、名前と理由を残す。ほかの文書は続ける', async () => {
    pending = two;
    const ok = extract;
    extract = (id) => (id === 'd2' ? new Response(JSON.stringify({ message: '鍵がありません' }), { status: 400 }) : ok(id));
    show();
    await userEvent.click(await screen.findByRole('button', { name: /グラフを更新/ }));
    const dialog = screen.getByRole('dialog', { name: 'グラフを更新' });
    await userEvent.click(within(dialog).getByRole('button', { name: '2件を読んでつなぐ' }));
    expect(await within(dialog).findByText(/見積のメモ.*鍵がありません/)).toBeInTheDocument();
    expect(within(dialog).getByText('1件をつなぎました。')).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: '1件を読んでつなぐ' })).toBeInTheDocument();
  });

  it('同じ理由で続けて読めないときは、残りを読まずに止まって、理由を1度だけ出す', async () => {
    pending = [...two, { id: 'd4', title: '在庫のメモ' }];
    extract = () => new Response(JSON.stringify({ message: '鍵がありません' }), { status: 400 });
    show();
    await userEvent.click(await screen.findByRole('button', { name: /グラフを更新/ }));
    const dialog = screen.getByRole('dialog', { name: 'グラフを更新' });
    await userEvent.click(within(dialog).getByRole('button', { name: '3件を読んでつなぐ' }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('鍵がありません');
    expect(within(dialog).getAllByText(/鍵がありません/)).toHaveLength(1);
    expect(calls.filter((c) => c.endsWith('/extract'))).toHaveLength(2);
  });

  it('AIの読み取りが止めてあれば、そう伝えて止まる', async () => {
    pending = two;
    extract = () => new Response(JSON.stringify({ created: { nodes: 0, mentions: 0, relations: 0 }, skipped: 'AI_DISABLED' }));
    show();
    await userEvent.click(await screen.findByRole('button', { name: /グラフを更新/ }));
    const dialog = screen.getByRole('dialog', { name: 'グラフを更新' });
    await userEvent.click(within(dialog).getByRole('button', { name: '2件を読んでつなぐ' }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('ナレッジ設定');
    expect(calls.filter((c) => c.endsWith('/extract'))).toHaveLength(1);
  });

  it('途中で止められる。読んでいる1件が終わったら止まり、残りはまた続けられる', async () => {
    pending = two;
    const ok = extract;
    let finish = () => {};
    extract = ((id: string) => new Promise<Response>((resolve) => { finish = () => resolve(ok(id)); })) as never;
    show();
    await userEvent.click(await screen.findByRole('button', { name: /グラフを更新/ }));
    const dialog = screen.getByRole('dialog', { name: 'グラフを更新' });
    await userEvent.click(within(dialog).getByRole('button', { name: '2件を読んでつなぐ' }));
    expect(await within(dialog).findByText(/1 \/ 2件目.*見積のメモ/)).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole('button', { name: '止める' }));
    finish();
    expect(await within(dialog).findByText('1件をつなぎました。')).toBeInTheDocument();
    expect(calls.filter((c) => c.endsWith('/extract'))).toHaveLength(1);
    expect(within(dialog).getByRole('button', { name: '1件を読んでつなぐ' })).toBeInTheDocument();
  });

  it('全部つながっているときは、ボタンを出さない', async () => {
    show();
    await screen.findByText('基幹システム');
    await waitFor(() => expect(calls.some((c) => c.endsWith('/graph/pending'))).toBe(true));
    expect(screen.queryByRole('button', { name: /グラフを更新/ })).toBeNull();
  });

  it('見るだけの人には、ボタンを出さない', async () => {
    pending = two;
    show(false);
    await screen.findByText('基幹システム');
    expect(screen.queryByRole('button', { name: /グラフを更新/ })).toBeNull();
    expect(calls.some((c) => c.endsWith('/graph/pending'))).toBe(false);
  });

  it('「文書」を出すと、文書と、そこに出てくるものが線でつながる', async () => {
    const { container } = show();
    await screen.findByText('基幹システム');
    const lines = () => container.querySelectorAll('[data-mention]').length;
    expect(lines()).toBe(0);
    await userEvent.click(within(screen.getByRole('group', { name: '表示する種類' })).getByRole('button', { name: '文書' }));
    await waitFor(() => expect(lines()).toBe(1));
  });
});
