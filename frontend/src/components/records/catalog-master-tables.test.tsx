import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { openPicker, pick } from '@/components/ui/pick-field.fixture';
import { DemandDataTable, ProductTable } from './catalog-master-tables';

const api = vi.hoisted(() => ({
  suppliersApi: { list: vi.fn() },
  productsApi: { list: vi.fn(), update: vi.fn() },
  demandDataApi: { list: vi.fn(), update: vi.fn() },
}));
vi.mock('@/lib/catalog-masters', () => api);

const suppliers = [{ id: 's1', name: 'A社' }, { id: 's2', name: 'B社' }] as never;
const save = () => fireEvent.click(screen.getByRole('button', { name: /保存/ }));

it('商品の仕入先は、仕入先マスタから選ぶ。一覧に無い名前も書ける', async () => {
  api.productsApi.list.mockResolvedValue([{ id: 'p1', projectId: 'x', name: '商品', supplierId: 's1', supplierName: null }]);
  api.productsApi.update.mockResolvedValue({});
  render(<ProductTable projectId="x" suppliers={suppliers} />);
  // 仕入先マスタに結んであれば、その名前を出す
  expect(await screen.findByRole('button', { name: '仕入先：A社' })).toBeTruthy();
  await pick('仕入先', 'B社');
  save();
  await waitFor(() => expect(api.productsApi.update).toHaveBeenLastCalledWith('p1', expect.objectContaining({ supplierId: 's2', supplierName: 'B社' })));
  const list = openPicker('仕入先');
  fireEvent.change(list.getByRole('combobox'), { target: { value: 'C社' } });
  fireEvent.click(list.getByRole('option', { name: /「C社」/ }));
  save();
  await waitFor(() => expect(api.productsApi.update).toHaveBeenLastCalledWith('p1', expect.objectContaining({ supplierId: null, supplierName: 'C社' })));
});

it('過去需要の商品は、商品マスタから選ぶ', async () => {
  api.productsApi.list.mockResolvedValue([{ id: 'p1', name: '商品A' }]);
  api.demandDataApi.list.mockResolvedValue([{ id: 'd1', projectId: 'x', productName: null }]);
  api.demandDataApi.update.mockResolvedValue({});
  render(<DemandDataTable projectId="x" />);
  await screen.findByRole('button', { name: /^商品：/ });
  await pick('商品', '商品A');
  save();
  await waitFor(() => expect(api.demandDataApi.update).toHaveBeenLastCalledWith('d1', expect.objectContaining({ productName: '商品A' })));
});
