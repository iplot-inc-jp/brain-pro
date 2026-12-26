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
let graph: { nodes: object[]; edges: object[]; documents: object[] };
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
  };
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  // 画面の外の要素は描かれないため、描く面に大きさを与える
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue({ width: 1000, height: 800, left: 0, top: 0, right: 1000, bottom: 800, x: 0, y: 0, toJSON: () => ({}) });
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      const path = String(url).replace(/^.*\/api\//, '');
      calls.push(path);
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

const show = () =>
  render(
    <ReadOnlyProvider value={{ canEdit: true, level: 'EDIT', loading: false }}>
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

  it('「更新」で読み直す', async () => {
    show();
    await screen.findByText('基幹システム');
    calls.length = 0;
    await userEvent.click(bar().getByRole('button', { name: '更新' }));
    await waitFor(() => expect(calls).toEqual(['projects/p1/knowledge/graph']));
  });

  it('まだ何も無いときは、取り込みへ案内し、検索と絞り込みは出さない', async () => {
    graph = { nodes: [], edges: [], documents: [] };
    show();
    expect(await screen.findByRole('link', { name: /取り込み/ })).toHaveAttribute('href', '/dashboard/projects/p1/knowledge/ingestion');
    expect(screen.queryByPlaceholderText('ラベル検索…')).toBeNull();
    expect(screen.queryByRole('group', { name: '表示する種類' })).toBeNull();
  });
});
