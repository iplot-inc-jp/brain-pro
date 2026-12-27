import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ReadOnlyProvider } from '@/components/read-only-context';
import DataSourceLocationsPage from './page';

const { api } = vi.hoisted(() => ({
  api: { list: vi.fn(), create: vi.fn(), update: vi.fn(), delete: vi.fn(), approve: vi.fn() },
}));
vi.mock('next/navigation', () => ({ useParams: () => ({ projectId: 'p1' }) }));
vi.mock('@/lib/masters', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/masters')>()),
  dataSourceLocationApi: api,
  subProjectApi: { list: async () => [{ id: 'd1', name: '受注', parentId: null, order: 0 }] },
}));

const row = (patch = {}) => ({
  id: 'l1',
  projectId: 'p1',
  subProjectId: null,
  name: '共有ドライブ',
  category: null,
  path: null,
  description: '説明',
  visibility: null,
  freshnessNote: null,
  sourceLinks: ['https://example.com/a'],
  order: 0,
  approvedAt: null,
  approvedByEmail: null,
  approvalStatus: 'UNAPPROVED',
  updatedAt: '2026-01-02T00:00:00.000Z',
  ...patch,
});

const cellAt = (columns: string[]) => (row: number, column: string) =>
  within(within(screen.getByRole('grid')).getAllByRole('row')[row]).getAllByRole('gridcell')[columns.indexOf(column)];
const paste = (text: string) => fireEvent.paste(document.activeElement!, { clipboardData: { getData: () => text } });
const cell = cellAt(['名前', 'カテゴリ', 'パス・URL', '説明', '誰が見られるか', '鮮度・注意点', '元の情報リソース（リンク）', '領域', '承認状態']);
const open = async () => {
  render(
    <ReadOnlyProvider value={{ canEdit: true, level: 'EDIT', loading: false }}>
      <DataSourceLocationsPage />
    </ReadOnlyProvider>,
  );
  await screen.findByText('共有ドライブ');
  return userEvent.setup();
};

describe('一次データ所在ページ', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    api.list.mockResolvedValue([row()]);
    api.update.mockImplementation(async (_, patch) => row(patch));
  });

  it('リンクは1行に1つずつ書き、何本でも持てる', async () => {
    const user = await open();
    expect(cell(1, '元の情報リソース（リンク）')).toHaveTextContent('https://example.com/a');
    await user.dblClick(cell(1, '元の情報リソース（リンク）'));
    await user.keyboard('{Alt>}{Enter}{/Alt} https://example.com/b {Enter}');
    await waitFor(() => expect(api.update).toHaveBeenCalledWith('l1', { sourceLinks: ['https://example.com/a', 'https://example.com/b'] }));
  });

  it('Excel の表を貼ると、1行目を直し、2行目を足す', async () => {
    api.create.mockImplementation(async (_, body) => row({ sourceLinks: [], description: null, ...body, id: 'l2' }));
    const user = await open();
    await user.click(cell(1, '名前'));
    paste('共有フォルダ\tBox\t\t\t全員\t\t\t受注\n議事録\t\t\t\t\t\t"https://example.com/c\nhttps://example.com/d"');
    await waitFor(() => expect(api.create).toHaveBeenCalledTimes(1));
    expect(api.update).toHaveBeenCalledWith('l1', { name: '共有フォルダ', category: 'Box', description: null, visibility: '全員', sourceLinks: [], subProjectId: 'd1' });
    expect(api.create).toHaveBeenCalledWith('p1', { name: '議事録', sourceLinks: ['https://example.com/c', 'https://example.com/d'] });
    expect(cell(2, '名前')).toHaveTextContent('議事録');
  });

  it('行の中のボタンで承認できる', async () => {
    api.approve.mockResolvedValue(row({ approvalStatus: 'APPROVED', approvedAt: '2026-01-03T00:00:00.000Z' }));
    const user = await open();
    await user.click(screen.getByRole('button', { name: '承認する' }));
    await waitFor(() => expect(cell(1, '承認状態')).toHaveTextContent('承認済み'));
    expect(api.approve).toHaveBeenCalledWith('l1');
  });
});
