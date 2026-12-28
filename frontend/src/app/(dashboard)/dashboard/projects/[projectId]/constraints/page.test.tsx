import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ReadOnlyProvider } from '@/components/read-only-context';
import ConstraintsPage from './page';

const api = vi.hoisted(() => ({
  list: vi.fn(),
  create: vi.fn(),
  update: vi.fn(),
  delete: vi.fn(),
}));
vi.mock('next/navigation', () => ({ useParams: () => ({ projectId: 'p1' }) }));
vi.mock('@/components/io/FeatureSectionIo', () => ({ FeatureSectionIo: () => null }));
vi.mock('@/lib/masters', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/masters')>()),
  constraintApi: api,
  subProjectApi: { list: async () => [{ id: 'd1', name: '受注', parentId: null, order: 0 }] },
}));

const row = {
  id: 'c1',
  projectId: 'p1',
  title: '題名',
  category: '法令',
  description: '説明',
  kind: 'CONSTRAINT',
  subProjectId: null,
  order: 0,
};
const renderPage = async (canEdit = true) => {
  render(
    <ReadOnlyProvider value={{ canEdit, level: canEdit ? 'EDIT' : 'VIEW', loading: false }}>
      <ConstraintsPage />
    </ReadOnlyProvider>,
  );
  await screen.findByText('題名');
  return userEvent.setup();
};

const cellAt = (columns: string[]) => (row: number, column: string) =>
  within(within(screen.getByRole('grid')).getAllByRole('row')[row]).getAllByRole('gridcell')[columns.indexOf(column)];
const paste = (text: string) => fireEvent.paste(document.activeElement!, { clipboardData: { getData: () => text } });
const cell = cellAt(['種別', 'タイトル', 'カテゴリ', '説明', '領域']);

describe('制約条件ページ', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    api.list.mockResolvedValue([row]);
    api.create.mockResolvedValue({});
    api.update.mockImplementation(async (_, patch) => ({ ...row, ...patch }));
  });

  it('ある項目を保存している間に別の項目を書いても、消さない', async () => {
    let finish = () => {};
    api.update.mockImplementationOnce((_, patch) => new Promise((r) => (finish = () => r({ ...row, ...patch }))));
    const user = await renderPage();
    await user.click(cell(1, 'タイトル'));
    await user.keyboard('新しい題名{Enter}');
    await waitFor(() => expect(api.update).toHaveBeenCalledWith('c1', { title: '新しい題名' }));
    await user.dblClick(cell(1, '説明'));
    await user.keyboard('の途中');
    await act(async () => finish());
    expect(document.activeElement).toHaveValue('説明の途中');
    expect(cell(1, 'タイトル')).toHaveTextContent('新しい題名');
  });

  it('種別は1回押すと切り替わる。領域とカテゴリは名前を貼っても選べる', async () => {
    const user = await renderPage();
    await user.click(screen.getByRole('button', { name: /種別を切替/ }));
    await waitFor(() => expect(api.update).toHaveBeenLastCalledWith('c1', { kind: 'ASSUMPTION' }));
    await user.click(cell(1, '種別'));
    paste('制約\t題名\t社内規定\t\t受注');
    await waitFor(() => expect(api.update).toHaveBeenLastCalledWith('c1', { kind: 'CONSTRAINT', category: '社内規定', description: null, subProjectId: 'd1' }));
  });

  it('前提条件に絞っているときに足した行は、前提条件になる', async () => {
    api.create.mockImplementation(async (_, body) => ({ ...row, category: null, description: null, ...body, id: 'c2' }));
    const user = await renderPage();
    await user.click(screen.getByRole('tab', { name: /前提条件/ }));
    expect(screen.getByText('この種別の行はありません。')).toBeTruthy();
    await user.click(cell(1, 'タイトル'));
    await user.keyboard('人は増やさない{Enter}');
    await waitFor(() => expect(cell(1, '種別')).toHaveTextContent('前提条件'));
    expect(api.create).toHaveBeenCalledWith('p1', { kind: 'ASSUMPTION', title: '人は増やさない' });
  });

  it('帯の「追加」を押すと、表の空いている行に移り、そのまま打って足せる。閲覧専用には出さない', async () => {
    api.create.mockImplementation(async (_, body) => ({ ...row, category: null, description: null, ...body, id: 'c2' }));
    const user = await renderPage();
    await user.click(within(screen.getByRole('banner')).getByRole('button', { name: '追加' }));
    await user.keyboard('人は増やさない{Enter}');
    await waitFor(() => expect(api.create).toHaveBeenCalledWith('p1', { title: '人は増やさない' }));
    document.body.replaceChildren();
    await renderPage(false);
    expect(screen.queryByRole('button', { name: '追加' })).toBeNull();
  });

  it('「削除済みを除く」を外すと、削除した行が表の最後に並ぶ', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ items: [{ model: 'constraint', id: 'x', name: '夜間は止める', status: '2026-12-20に人が削除' }] })));
    const user = await renderPage();
    await user.click(screen.getByRole('checkbox', { name: '削除済みを除く' }));
    const grid = within(screen.getByRole('grid'));
    expect(await grid.findByText('夜間は止める')).toBeTruthy();
    expect(within(grid.getAllByRole('row').at(-1)!).getByRole('button', { name: '「夜間は止める」を復元' })).toBeTruthy();
    vi.unstubAllGlobals();
  });

  it('閲覧専用でも並べ替えはでき、行の編集だけが無効になる', async () => {
    await renderPage(false);
    expect(within(screen.getByRole('grid')).queryByRole('textbox')).toBeNull();
    expect(screen.queryByRole('button', { name: '1行目を削除' })).toBeNull();
    expect(screen.getByRole('button', { name: /種別を切替/ })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'タイトル' })).toBeEnabled();
  });
});
