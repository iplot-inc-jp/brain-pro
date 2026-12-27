import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, expect, it, vi } from 'vitest';
import { glossaryTermApi, systemApi } from '@/lib/masters';
import GlossaryPage from './page';

vi.mock('next/navigation', () => ({ useParams: () => ({ projectId: 'p1' }), useRouter: () => ({ push: vi.fn() }) }));
vi.mock('@/components/read-only-context', () => ({ useReadOnly: () => ({ canEdit: true, readOnly: false }) }));

const term = { id: 't1', name: '得意先', category: '営業', termCode: null, definition: null, sourceOfTruth: null, status: 'DRAFT', mappings: [] };

beforeEach(() => {
  vi.restoreAllMocks();
  vi.spyOn(glossaryTermApi, 'list').mockResolvedValue([term] as never);
  vi.spyOn(systemApi, 'list').mockResolvedValue([{ id: 'y1', name: '倉庫システム', kind: 'PERIPHERAL' }] as never);
});

const cellAt = (columns: string[]) => (row: number, column: string) =>
  within(within(screen.getByRole('grid')).getAllByRole('row')[row]).getAllByRole('gridcell')[columns.indexOf(column)];
const paste = (text: string) => fireEvent.paste(document.activeElement!, { clipboardData: { getData: () => text } });
const cell = cellAt(['コード', '正式用語', '意味', '正（どこを信じるか）', '正の補足', 'カテゴリ', '状態', '対応']);
const open = async () => {
  const update = vi.spyOn(glossaryTermApi, 'update').mockImplementation(async (id, patch) => ({ ...term, ...patch, id }) as never);
  render(<GlossaryPage />);
  await screen.findByText('得意先');
  return { user: userEvent.setup(), update };
};

it('カテゴリは、選んでも新しく書いてもすぐ保存し、「なし」で空に戻せる', async () => {
  const { user, update } = await open();
  await user.dblClick(cell(1, 'カテゴリ'));
  await user.click(screen.getByRole('option', { name: '在庫' }));
  await waitFor(() => expect(update).toHaveBeenLastCalledWith('t1', { category: '在庫' }));
  await user.dblClick(cell(1, 'カテゴリ'));
  fireEvent.change(screen.getByRole('combobox'), { target: { value: '規格' } });
  await user.click(screen.getByRole('option', { name: /規格/ }));
  await waitFor(() => expect(update).toHaveBeenLastCalledWith('t1', { category: '規格' }));
  await user.dblClick(cell(1, 'カテゴリ'));
  await user.click(screen.getByRole('option', { name: '（なし）' }));
  await waitFor(() => expect(update).toHaveBeenLastCalledWith('t1', { category: null }));
});

it('どこを信じるかは、システムのマスタから選べる', async () => {
  const { user, update } = await open();
  await user.dblClick(cell(1, '正（どこを信じるか）'));
  await user.click(await screen.findByRole('option', { name: /倉庫システム/ }));
  await waitFor(() => expect(update).toHaveBeenLastCalledWith('t1', { sourceOfTruth: '倉庫システム' }));
});

it('対応の件数を押すと、行の下に用語対応と備考が開き、そこも直せる', async () => {
  const { user, update } = await open();
  await user.click(screen.getByRole('button', { name: '用語対応を開く' }));
  expect(screen.getByText(/この概念が、どこで何と呼ばれているか/)).toBeTruthy();
  await user.type(screen.getByRole('textbox', { name: /備考/ }), '納品先とは別');
  await user.click(document.body);
  await waitFor(() => expect(update).toHaveBeenLastCalledWith('t1', { notes: '納品先とは別' }));
  await user.click(screen.getByRole('button', { name: '用語対応を閉じる' }));
  expect(screen.queryByRole('textbox', { name: /備考/ })).toBeNull();
});

it('Excel の表を貼ると用語が増える。絞り込んだ分類から外れても、選び直すまで見える', async () => {
  const create = vi.spyOn(glossaryTermApi, 'create').mockImplementation(async (_, body) => ({ ...term, category: null, ...body, id: 't2' }) as never);
  const { user, update } = await open();
  await user.selectOptions(screen.getByRole('combobox', { name: 'カテゴリで絞り込む' }), '営業');
  await user.click(cell(1, 'カテゴリ'));
  paste('取引先');
  await waitFor(() => expect(update).toHaveBeenCalledWith('t1', { category: '取引先' }));
  expect(cell(1, '正式用語')).toHaveTextContent('得意先');
  await user.click(cell(2, '正式用語'));
  paste('検収\t受け取りの確かめ');
  await waitFor(() => expect(create).toHaveBeenCalledWith('p1', { category: '営業', name: '検収', definition: '受け取りの確かめ' }));
  await waitFor(() => expect(cell(2, 'カテゴリ')).toHaveTextContent('営業'));
});
