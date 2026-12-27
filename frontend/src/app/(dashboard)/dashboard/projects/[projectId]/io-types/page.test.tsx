import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ReadOnlyProvider } from '@/components/read-only-context';
import IoTypesPage from './page';

const { api } = vi.hoisted(() => ({
  api: { list: vi.fn(), create: vi.fn(), update: vi.fn(), delete: vi.fn() },
}));
vi.mock('next/navigation', () => ({ useParams: () => ({ projectId: 'p1' }) }));
vi.mock('@/components/io/FeatureSectionIo', () => ({ FeatureSectionIo: () => null }));
vi.mock('@/components/masters/IoAttachmentsPanel', () => ({ IoAttachmentsPanel: () => null }));
vi.mock('@/lib/dfd', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/dfd')>()),
  informationTypeApi: api,
}));
vi.mock('@/lib/masters', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/masters')>()),
  subProjectApi: { list: async () => [] },
}));
vi.mock('@/lib/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api')>()),
  tablesApi: { list: async () => [{ id: 't1', name: 'orders', displayName: '受注', informationTypeId: 'i1' }, { id: 't2', name: 'order_lines', displayName: '受注明細', informationTypeId: null }] },
}));

const row = {
  id: 'i1',
  projectId: 'p1',
  subProjectId: null,
  name: '受注書',
  category: 'DOCUMENT',
  description: '説明',
  order: 0,
  attachmentCount: 0,
};

describe('帳票一覧（input/output）', () => {
  beforeEach(async () => {
    vi.clearAllMocks();
    api.list.mockResolvedValue([row]);
    render(
      <ReadOnlyProvider value={{ canEdit: true, level: 'EDIT', loading: false }}>
        <IoTypesPage />
      </ReadOnlyProvider>,
    );
    await screen.findByDisplayValue('受注書');
  });
  afterEach(cleanup);

  it('ページの名前は「帳票一覧（input/output）」', () => {
    expect(screen.getByRole('heading', { level: 1, name: '帳票一覧（input/output）' })).toBeTruthy();
    expect(screen.queryByText(/INPUT\/OUTPUT/)).toBeNull();
  });

  it('名前の保存・再読込で、入力中の説明を消さない', async () => {
    api.update.mockResolvedValue({});
    const description = screen.getByDisplayValue('説明');
    const name = screen.getByDisplayValue('受注書');
    fireEvent.change(name, { target: { value: '注文書' } });
    fireEvent.change(description, { target: { value: '入力の途中' } });
    api.list.mockResolvedValue([{ ...row, name: '注文書' }]);
    fireEvent.blur(name);
    await waitFor(() => expect(api.list).toHaveBeenCalledTimes(2));
    // 一覧が作り直されず、同じ入力欄が残っている
    expect(await screen.findByDisplayValue('入力の途中')).toBe(description);
  });

  it('カタログ表を、ここで結べる', async () => {
    api.update.mockResolvedValue({});
    expect(screen.getByRole('button', { name: '受注を外す' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '「受注書」のカタログ表を選ぶ' }));
    fireEvent.click(await screen.findByRole('option', { name: /受注明細/ }));
    fireEvent.click(screen.getByRole('button', { name: '決定（2件）' }));
    await waitFor(() => expect(api.update).toHaveBeenCalledWith('i1', { tableIds: ['t1', 't2'] }));
  });

  it('分類を保存できなければ、理由を出して元の分類に戻す', async () => {
    api.update.mockRejectedValue(new Error('帳票の更新に失敗しました'));
    // 先頭は追加フォームの分類
    const category = screen.getAllByTitle('分類')[1] as HTMLSelectElement;
    fireEvent.change(category, { target: { value: 'OBJECT' } });
    expect(await screen.findByText('帳票の更新に失敗しました')).toBeTruthy();
    expect(category.value).toBe('DOCUMENT');
  });
});
