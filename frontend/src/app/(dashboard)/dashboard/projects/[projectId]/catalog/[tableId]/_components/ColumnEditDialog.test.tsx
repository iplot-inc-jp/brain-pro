import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { pick } from '@/components/ui/pick-field.fixture';
import { ColumnEditDialog, type EditableColumn } from './ColumnEditDialog';

const { toast } = vi.hoisted(() => ({ toast: vi.fn() }));
vi.mock('@/components/ui/use-toast', () => ({ useToast: () => ({ toast }) }));

const column: EditableColumn = {
  id: 'c1',
  name: 'customer_id',
  displayName: '顧客',
  dataType: 'STRING',
  isPrimaryKey: false,
  isForeignKey: false,
  isNullable: true,
  isUnique: false,
};

const fetchMock = vi.fn();
beforeEach(() => {
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => {
  cleanup();
  fetchMock.mockReset();
  toast.mockClear();
  vi.unstubAllGlobals();
});

function setup() {
  const onSaved = vi.fn();
  const onClose = vi.fn();
  render(
    <ColumnEditDialog
      tableId="t1"
      column={column}
      tables={[{ name: 'customers', columns: ['id', 'code'] }]}
      onSaved={onSaved}
      onClose={onClose}
    />,
  );
  return { onSaved, onClose };
}
const save = () => screen.getByRole('button', { name: '保存' }) as HTMLButtonElement;

describe('ColumnEditDialog', () => {
  it('変えた項目だけを送り、保存できたら閉じる', async () => {
    fetchMock.mockResolvedValue({ ok: true, json: async () => ({}) });
    const { onSaved, onClose } = setup();
    fireEvent.change(screen.getByLabelText('データ型'), { target: { value: 'UUID' } });
    await pick('参照先テーブル', 'customers');
    await pick('参照先カラム', 'id');
    fireEvent.click(save());
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(onSaved).toHaveBeenCalled();
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toContain('/api/tables/t1/columns/c1');
    expect(init.method).toBe('PUT');
    expect(JSON.parse(init.body)).toEqual({
      dataType: 'UUID',
      foreignKeyTable: 'customers',
      foreignKeyColumn: 'id',
    });
  });

  it('外部キーの参照先がテーブルだけのうちは保存できない', async () => {
    setup();
    await pick('参照先テーブル', 'customers');
    expect(save().disabled).toBe(true);
  });

  it('保存に失敗したら理由を知らせ、入力を残す', async () => {
    fetchMock.mockResolvedValue({ ok: false, json: async () => ({ message: '権限がありません' }) });
    const { onSaved, onClose } = setup();
    fireEvent.change(screen.getByLabelText('表示名'), { target: { value: '取引先' } });
    fireEvent.click(save());
    await waitFor(() => expect(toast).toHaveBeenCalled());
    expect(toast.mock.calls[0][0].description).toBe('権限がありません');
    expect(onSaved).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
    expect((screen.getByLabelText('表示名') as HTMLInputElement).value).toBe('取引先');
  });
});
