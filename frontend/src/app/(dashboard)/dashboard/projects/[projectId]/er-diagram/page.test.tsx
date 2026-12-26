import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ReadOnlyProvider } from '@/components/read-only-context';
import { pick, pickField } from '@/components/ui/pick-field.fixture';
import ErDiagramPage from './page';

vi.mock('next/navigation', () => ({ useParams: () => ({ projectId: 'p1' }) }));
vi.mock('@/components/ui/manual-dialog', () => ({ ManualButton: () => null }));

const table = {
  id: 't1', name: 'orders', displayName: '受注表', description: null, dataObjectId: 'o1', erPositionX: 10, erPositionY: 10,
  columns: [
    { id: 'c1', name: 'order_id', dataType: 'int', isPrimaryKey: true, isForeignKey: false, isUnique: true, order: 0 },
    { id: 'c2', name: 'note', dataType: 'text', isPrimaryKey: false, isForeignKey: false, isUnique: false, order: 1 },
  ],
};
const object = { id: 'o1', name: '受注', color: null, order: 0, positionX: 0, positionY: 0, tables: [], dfdNodes: [] };

let graph: { objects: object[]; tables: object[]; fkEdges: object[]; relations: object[] };
let calls: string[];
beforeEach(() => {
  graph = { objects: [object], tables: [table], fkEdges: [], relations: [] };
  calls = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      calls.push(`${init?.method ?? 'GET'} ${String(url).replace(/^.*\/api\//, '')}`);
      return new Response(JSON.stringify(graph));
    }),
  );
});
afterEach(() => vi.unstubAllGlobals());

const show = async (canEdit = true) => {
  render(
    <ReadOnlyProvider value={{ canEdit, level: canEdit ? 'EDIT' : 'VIEW', loading: false }}>
      <ErDiagramPage />
    </ReadOnlyProvider>,
  );
  await screen.findByRole('button', { name: '全カラム' });
};
const bar = () => within(screen.getByRole('banner'));

describe('ER図', () => {
  it('ふだんは図だけを見せ、テーブルの一覧はタブで開く', async () => {
    await show();
    expect(bar().getByRole('heading', { name: 'ER図' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: '受注表' })).toBeNull();
    await userEvent.click(bar().getByRole('button', { name: 'テーブル一覧' }));
    expect(screen.getByRole('link', { name: '受注表' })).toHaveAttribute('href', '/dashboard/projects/p1/catalog/t1');
    expect(screen.getByText('オブジェクト 1 / テーブル 1 / FK 0 / 関係 0')).toBeInTheDocument();
    // 図の道具は、図を見ているときだけ
    expect(screen.queryByRole('button', { name: '全カラム' })).toBeNull();
  });

  it('カードの見せ方は、帯の切り替えで変わる', async () => {
    await show();
    expect(screen.getByText('note')).toBeInTheDocument();
    await userEvent.click(bar().getByRole('button', { name: 'キーのみ' }));
    expect(screen.queryByText('note')).toBeNull();
    expect(bar().getByRole('button', { name: 'キーのみ', pressed: true })).toBeInTheDocument();
  });

  it('自動整列は「…」にあり、並べた位置を保存する', async () => {
    await show();
    await userEvent.click(bar().getByRole('button', { name: 'その他の操作' }));
    await userEvent.click(await screen.findByRole('menuitem', { name: /自動整列/ }));
    await waitFor(() => expect(calls.some((c) => /^PUT .*er-positions$/.test(c))).toBe(true));
  });

  it('編集できない人には、追加と自動整列を出さず、所属も変えられない', async () => {
    await show(false);
    expect(screen.queryByRole('button', { name: 'オブジェクト追加' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'その他の操作' })).toBeNull();
    await userEvent.click(bar().getByRole('button', { name: 'テーブル一覧' }));
    expect(pickField('所属オブジェクト')).toBeDisabled();
  });

  it('テーブルの所属を選ぶと保存する。「新規オブジェクトを作成」は所属を変えずに作成を開く', async () => {
    await show();
    await userEvent.click(bar().getByRole('button', { name: 'テーブル一覧' }));
    await pick('所属オブジェクト', /新規オブジェクトを作成/);
    await userEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'キャンセル' }));
    expect(calls.some((c) => c.startsWith('PUT'))).toBe(false);
    await pick('所属オブジェクト', '未分類');
    await waitFor(() => expect(calls).toContain('PUT tables/t1/data-object'));
  });

  it('オブジェクトが1つも無いときだけ、取り込みを1行で案内する', async () => {
    graph = { ...graph, objects: [], tables: [{ ...table, dataObjectId: null }] };
    await show();
    expect(screen.getByRole('button', { name: 'DFDから取り込む' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: '関係性マップを開く' })).toHaveAttribute('href', '/dashboard/projects/p1/object-map');
  });

  it('テーブルがまだ無いときは、データカタログへ案内する', async () => {
    graph = { ...graph, tables: [] };
    render(<ErDiagramPage />);
    expect(await screen.findByRole('link', { name: 'データカタログを開く' })).toHaveAttribute('href', '/dashboard/projects/p1/catalog');
  });
});
