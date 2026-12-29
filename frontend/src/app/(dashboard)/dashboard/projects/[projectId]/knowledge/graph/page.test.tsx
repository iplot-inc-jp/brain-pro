import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PageHistoryBody, PageHistoryProvider } from '@/components/history/page-history';
import { ReadOnlyProvider } from '@/components/read-only-context';
import KnowledgeGraphPage from './page';

vi.mock('next/navigation', () => ({
  useParams: () => ({ projectId: 'p1' }),
  usePathname: () => '/dashboard/projects/p1/knowledge/graph',
}));

const node = (id: string, label: string, over: object) => ({
  id, label, projectId: 'p1', type: 'ENTITY', entityKind: 'SYSTEM', description: null, color: null,
  positionX: 0, positionY: 0, mentionCount: 1, ...over,
});
let graph: { nodes: object[]; edges: object[]; documents: object[]; mentions: object[] };
let pending: { id: string; title: string }[];
let extract: (id: string) => Response;
let calls: string[];
/** 保存した位置。失敗させるときは patchFails を true にする */
let patches: { path: string; body: object }[];
let patchFails: boolean;
/** いちばん新しく描いた図の、名前と線の言葉 → 濃さ */
let drawn: Map<string, number>;

/** canvas に書いた文字だけを覚える。jsdom には canvas が無い */
function fakeCanvas() {
  const state: Record<string, unknown> = { globalAlpha: 1 };
  return new Proxy(state, {
    get: (_, key: string) => {
      if (key in state) return state[key];
      if (key === 'clearRect') return () => drawn.clear();
      if (key === 'fillText') return (text: string) => drawn.set(text, state.globalAlpha as number);
      if (key === 'createRadialGradient') return () => ({ addColorStop() {} });
      return () => {};
    },
    set: (_, key: string, value) => {
      state[key] = value;
      return true;
    },
  });
}
beforeEach(() => {
  calls = [];
  patches = [];
  patchFails = false;
  drawn = new Map();
  localStorage.clear();
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(fakeCanvas as never);
  // 動きを減らす設定にして、すぐに落ち着いた図を見る
  vi.stubGlobal('matchMedia', () => ({ matches: true }));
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
  // 描く面に大きさを与える
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue({ width: 1000, height: 800, left: 0, top: 0, right: 1000, bottom: 800, x: 0, y: 0, toJSON: () => ({}) });
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      const path = String(url).replace(/^.*\/api\//, '');
      calls.push(path);
      if (init?.method === 'PATCH') {
        patches.push({ path, body: JSON.parse(String(init.body)) });
        return new Response('{}', { status: patchFails ? 500 : 200 });
      }
      if (path.endsWith('/graph/pending')) return new Response(JSON.stringify({ documents: pending }));
      if (path.endsWith('/pages')) return new Response('[]');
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
const kinds = () => within(screen.getByRole('group', { name: '表示する種類' }));
/** 図の点（canvas と同じ並びの、見えないボタン） */
const dot = (name: string) => within(screen.getByRole('list', { name: '図の項目' })).getByRole('button', { name });
const dots = () => within(screen.getByRole('list', { name: '図の項目' })).getAllByRole('button').map((b) => b.textContent);
const detail = () => within(screen.getByRole('complementary', { name: '詳細' }));

describe('ナレッジグラフ', () => {
  it('検索は帯に、表示の絞り込みは図の上の設定に置く', async () => {
    show();
    expect(await screen.findByText('基幹システム')).toBeInTheDocument();
    expect(bar().getByRole('link', { name: 'プロジェクトへ戻る' })).toHaveAttribute('href', '/dashboard/projects/p1');
    expect(bar().getByPlaceholderText('ラベル検索…')).toBeInTheDocument();
    expect(screen.getByRole('img', { name: 'ナレッジグラフの図' })).toBeInTheDocument();
    await userEvent.click(kinds().getByRole('button', { name: '組織', pressed: true }));
    expect(screen.queryByText('営業部')).toBeNull();
    await userEvent.click(kinds().getByRole('button', { name: 'タグ' }));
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
    await userEvent.click(bar().getByRole('button', { name: '再読み込み' }));
    await waitFor(() => expect(calls.slice().sort()).toEqual(['projects/p1/knowledge/graph', 'projects/p1/knowledge/graph/pending']));
  });

  it('まだ何も無いときは、取り込みへ案内し、検索と絞り込みは出さない', async () => {
    graph = { nodes: [], edges: [], documents: [], mentions: [] };
    show();
    expect(await screen.findByRole('link', { name: /取込/ })).toHaveAttribute('href', '/dashboard/projects/p1/knowledge/ingestion');
    expect(screen.queryByPlaceholderText('ラベル検索…')).toBeNull();
    expect(screen.queryByRole('group', { name: '表示する種類' })).toBeNull();
  });

  it('全部隠したときは、何も無い理由を出す', async () => {
    show();
    await screen.findByText('基幹システム');
    await userEvent.click(kinds().getByRole('button', { name: 'タグ' }));
    await userEvent.click(kinds().getByRole('button', { name: '実体' }));
    expect(screen.getByText('表示対象がありません')).toBeInTheDocument();
  });
});

describe('ノードが多くても読めるように', () => {
  const edge = { id: 'e1', projectId: 'p1', fromNodeId: 'n1', toNodeId: 'n2', label: '値を渡す', type: null, confidence: null, sourceDocumentId: null };

  it('ノードを選ぶと、つながりのある相手と、線の言葉だけが残る', async () => {
    graph.edges = [edge];
    show();
    await screen.findByText('基幹システム');
    await waitFor(() => expect(Array.from(drawn.keys())).toEqual(expect.arrayContaining(['基幹システム', '営業部', '#受注'])));
    expect(drawn.has('値を渡す')).toBe(false);
    await userEvent.click(dot('基幹システム'));
    await waitFor(() => expect(drawn.has('値を渡す')).toBe(true));
    expect(drawn.has('営業部')).toBe(true);
    expect(drawn.has('#受注')).toBe(false);
    // もう一度押すと、元に戻る
    await userEvent.click(dot('基幹システム'));
    act(() => dot('基幹システム').blur());
    await waitFor(() => expect(drawn.has('#受注')).toBe(true));
    expect(screen.queryByRole('complementary', { name: '詳細' })).toBeNull();
  });

  it('小さく表示しているときは、名前を出さない', async () => {
    show();
    await screen.findByText('基幹システム');
    await waitFor(() => expect(drawn.has('営業部')).toBe(true));
    for (let i = 0; i < 12; i++) await userEvent.click(screen.getByRole('button', { name: '縮小' }));
    await waitFor(() => expect(drawn.has('営業部')).toBe(false));
  });

  it('検索に当たったものの名前だけが残る', async () => {
    show();
    await screen.findByText('基幹システム');
    await waitFor(() => expect(drawn.has('営業部')).toBe(true));
    await userEvent.type(bar().getByPlaceholderText('ラベル検索…'), '基幹');
    await waitFor(() => expect(drawn.has('営業部')).toBe(false));
    expect(drawn.has('基幹システム')).toBe(true);
  });

  it('周辺だけを出し、段階を広げて、全体に戻せる', async () => {
    graph.edges = [edge, { ...edge, id: 'e2', fromNodeId: 'n2', toNodeId: 'n3' }];
    show();
    await userEvent.click(await screen.findByText('基幹システム'));
    await userEvent.click(detail().getByRole('button', { name: '周辺を表示' }));
    expect(dots()?.sort()).toEqual(['営業部', '基幹システム']);
    const around = within(screen.getByRole('group', { name: '周辺の表示' }));
    expect(around.getByText('基幹システム')).toBeInTheDocument();
    await userEvent.click(around.getByRole('button', { name: '2段階' }));
    expect(dots()).toHaveLength(3);
    await userEvent.click(around.getByRole('button', { name: '1段階' }));
    await userEvent.click(around.getByRole('button', { name: '周辺の表示を終了' }));
    expect(dots()).toHaveLength(3);
    expect(screen.queryByRole('group', { name: '周辺の表示' })).toBeNull();
  });

  it('キーボードでも選べる。Tab で入り、矢印キーで動いて、Enter で開く', async () => {
    graph.edges = [edge];
    show();
    await screen.findByText('基幹システム');
    const all = within(screen.getByRole('list', { name: '図の項目' })).getAllByRole('button');
    expect(all.filter((b) => b.tabIndex === 0)).toHaveLength(1);
    act(() => all[0].focus());
    await userEvent.keyboard('{ArrowDown}');
    expect(all[1]).toHaveFocus();
    await userEvent.keyboard('{End}{Enter}');
    expect(all[2]).toHaveAttribute('aria-pressed', 'true');
    expect(detail().getByRole('button', { name: '周辺を表示' })).toBeInTheDocument();
  });
});

describe('位置の保存', () => {
  const canvas = () => screen.getByRole('img', { name: 'ナレッジグラフの図' });
  const drag = (from: [number, number], to: [number, number]) => {
    const at = ([clientX, clientY]: [number, number]) => ({ clientX, clientY, button: 0, pointerId: 1 });
    fireEvent.pointerDown(canvas(), at(from));
    fireEvent.pointerMove(canvas(), at(to));
    fireEvent.pointerUp(canvas(), at(to));
  };
  // 1つだけなら、図の真ん中（500, 400）に 160% で出る
  beforeEach(() => {
    graph = { nodes: [node('n1', '基幹システム', {})], edges: [], documents: [], mentions: [] };
  });
  const ready = async () => {
    await screen.findByText('基幹システム');
    await waitFor(() => expect(drawn.has('基幹システム')).toBe(true));
  };

  it('動かして放すと、そこに固定して保存する。少し動いただけなら、クリックとして開く', async () => {
    show();
    await ready();
    drag([500, 400], [502, 401]);
    expect(patches).toEqual([]);
    expect(detail().getByText('言及 1 件')).toBeInTheDocument();
    drag([500, 400], [572, 400]);
    await waitFor(() => expect(patches).toEqual([{ path: 'knowledge-nodes/n1', body: { positionX: 100, positionY: 0 } }]));
  });

  it('背景を動かしても保存しない。背景を押すと、選択を解除する', async () => {
    show();
    await ready();
    await userEvent.click(dot('基幹システム'));
    drag([50, 50], [90, 50]);
    expect(detail().getByText('言及 1 件')).toBeInTheDocument();
    drag([50, 50], [50, 50]);
    expect(screen.queryByRole('complementary', { name: '詳細' })).toBeNull();
    expect(patches).toEqual([]);
  });

  it('保存できなければ、理由を出して元の位置に戻す', async () => {
    graph.nodes = [node('n1', '基幹システム', { positionX: null, positionY: null })];
    patchFails = true;
    show();
    await ready();
    drag([500, 400], [572, 400]);
    expect(await screen.findByRole('alert')).toHaveTextContent('ノード位置の保存に失敗しました');
    await userEvent.click(dot('基幹システム'));
    expect(detail().queryByRole('button', { name: '固定を解除' })).toBeNull();
  });

  it('固定を解除すると、位置を空にして保存する', async () => {
    show();
    await ready();
    await userEvent.click(dot('基幹システム'));
    await userEvent.click(detail().getByRole('button', { name: '固定を解除' }));
    expect(patches).toEqual([{ path: 'knowledge-nodes/n1', body: { positionX: null, positionY: null } }]);
    await waitFor(() => expect(detail().queryByRole('button', { name: '固定を解除' })).toBeNull());
  });

  it('図に出ているものの固定を、まとめて解除できる', async () => {
    graph.nodes = [node('n1', '基幹システム', {}), node('n2', '営業部', { positionY: 100 }), node('n3', '受注', { positionX: null })];
    graph.documents = [{ id: 'd1', title: '議事録', positionX: 0, positionY: 300 }];
    show();
    await screen.findByText('基幹システム');
    await userEvent.click(screen.getByRole('button', { name: '位置の固定を解除（2件）', hidden: true }));
    await waitFor(() => expect(patches.map((p) => p.path)).toEqual(['knowledge-nodes/n1', 'knowledge-nodes/n2']));
    await userEvent.click(kinds().getByRole('button', { name: '文書' }));
    await userEvent.click(screen.getByRole('button', { name: '位置の固定を解除（1件）', hidden: true }));
    await waitFor(() => expect(patches.at(-1)?.path).toBe('knowledge-documents/d1/position'));
  });

  it('⌘Z で保存した位置を戻すと、点も元の場所へ戻る', async () => {
    const pointed = (clientX: number) => {
      fireEvent.pointerMove(canvas(), { clientX, clientY: 400, pointerId: 1 });
      return canvas().style.cursor === 'pointer';
    };
    const answer = vi.mocked(fetch).getMockImplementation()!;
    vi.mocked(fetch).mockImplementation(async (url, init) => {
      if (!String(url).includes('/operation-history')) return answer(url, init);
      if (String(url).endsWith('/undo')) graph = { ...graph, nodes: [node('n1', '基幹システム', {})] };
      return Response.json({ operations: [], undo: null, redo: null, restored: { direction: 'undo', label: '「基幹システム」を移動', count: 1, kept: 0 } });
    });
    render(
      <PageHistoryProvider projectId="p1" canEdit>
        <PageHistoryBody>
          <ReadOnlyProvider value={{ canEdit: true, level: 'EDIT', loading: false }}>
            <KnowledgeGraphPage />
          </ReadOnlyProvider>
        </PageHistoryBody>
      </PageHistoryProvider>,
    );
    await ready();
    drag([500, 400], [620, 400]);
    await waitFor(() => expect(pointed(620)).toBe(true));
    expect(pointed(500)).toBe(false);
    fireEvent.keyDown(window, { key: 'z', metaKey: true });
    await waitFor(() => expect(pointed(500)).toBe(true));
    expect(pointed(620)).toBe(false);
  });

  it('見るだけの人は、動かしても保存されず、解除もできない', async () => {
    show(false);
    await ready();
    drag([500, 400], [572, 400]);
    await userEvent.click(dot('基幹システム'));
    expect(detail().getByRole('button', { name: '周辺を表示' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /固定を解除/, hidden: true })).toBeNull();
    expect(patches).toEqual([]);
  });
});

describe('表示設定', () => {
  it('変えた値を覚えて、次に開いたときに使う。初期値に戻せる', async () => {
    graph.edges = [{ id: 'e1', fromNodeId: 'n1', toNodeId: 'n2', label: null }];
    const { unmount } = show();
    await screen.findByText('基幹システム');
    await userEvent.click(screen.getByRole('switch', { name: 'つながりのないものを表示' }));
    expect(screen.queryByText('受注')).toBeNull();
    fireEvent.change(screen.getByRole('slider', { name: /線の長さ/, hidden: true }), { target: { value: '120' } });
    unmount();
    show();
    await screen.findByText('基幹システム');
    expect(screen.queryByText('受注')).toBeNull();
    expect(screen.getByRole('slider', { name: /線の長さ/, hidden: true })).toHaveValue('120');
    await userEvent.click(screen.getByRole('button', { name: '初期値に戻す' }));
    expect(screen.getByText('受注')).toBeInTheDocument();
    expect(screen.getByRole('slider', { name: /線の長さ/, hidden: true })).toHaveValue('60');
  });

  it('閉じたことも覚える', async () => {
    const { unmount } = show();
    await screen.findByText('基幹システム');
    await userEvent.click(screen.getByRole('button', { name: '表示設定を閉じる' }));
    unmount();
    show();
    await screen.findByText('基幹システム');
    expect(screen.queryByRole('group', { name: '表示する種類' })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: '表示設定' }));
    expect(kinds().getByRole('button', { name: 'タグ' })).toBeInTheDocument();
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
    await userEvent.click(within(dialog).getByRole('button', { name: '2件を更新' }));
    expect(await within(dialog).findByText('2件を反映しました。')).toBeInTheDocument();
    expect(calls.filter((c) => c.endsWith('/extract'))).toEqual(['knowledge-documents/d2/extract', 'knowledge-documents/d3/extract']);
    expect(reads()).toBeGreaterThan(before);
  });

  it('読めなかった文書は、名前と理由を残す。他の文書は続ける', async () => {
    pending = two;
    const ok = extract;
    extract = (id) => (id === 'd2' ? new Response(JSON.stringify({ message: '鍵がありません' }), { status: 400 }) : ok(id));
    show();
    await userEvent.click(await screen.findByRole('button', { name: /グラフを更新/ }));
    const dialog = screen.getByRole('dialog', { name: 'グラフを更新' });
    await userEvent.click(within(dialog).getByRole('button', { name: '2件を更新' }));
    expect(await within(dialog).findByText(/見積のメモ.*鍵がありません/)).toBeInTheDocument();
    expect(within(dialog).getByText('1件を反映しました。')).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: '1件を更新' })).toBeInTheDocument();
  });

  it('同じ理由で続けて読めないときは、残りを読まずに止まって、理由を1度だけ出す', async () => {
    pending = [...two, { id: 'd4', title: '在庫のメモ' }];
    extract = () => new Response(JSON.stringify({ message: '鍵がありません' }), { status: 400 });
    show();
    await userEvent.click(await screen.findByRole('button', { name: /グラフを更新/ }));
    const dialog = screen.getByRole('dialog', { name: 'グラフを更新' });
    await userEvent.click(within(dialog).getByRole('button', { name: '3件を更新' }));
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
    await userEvent.click(within(dialog).getByRole('button', { name: '2件を更新' }));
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
    await userEvent.click(within(dialog).getByRole('button', { name: '2件を更新' }));
    expect(await within(dialog).findByText(/1 \/ 2件目.*見積のメモ/)).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole('button', { name: '停止' }));
    finish();
    expect(await within(dialog).findByText('1件を反映しました。')).toBeInTheDocument();
    expect(calls.filter((c) => c.endsWith('/extract'))).toHaveLength(1);
    expect(within(dialog).getByRole('button', { name: '1件を更新' })).toBeInTheDocument();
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

  it('「文書」を出すと、文書と、そこに出てくるものがつながる', async () => {
    show();
    await screen.findByText('基幹システム');
    expect(screen.queryByText('議事録')).toBeNull();
    await userEvent.click(kinds().getByRole('button', { name: '文書' }));
    await userEvent.click(dot('議事録'));
    await waitFor(() => expect(drawn.has('営業部')).toBe(false));
    expect(drawn.has('議事録')).toBe(true);
    expect(drawn.has('基幹システム')).toBe(true);
  });
});
