import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ReadOnlyProvider } from '@/components/read-only-context';
import CrudMatrixPage from './page';

vi.mock('next/navigation', () => ({ useParams: () => ({ projectId: 'p1' }) }));

const mapping = (id: string, operation: string, roleId: string) => ({ id, operation, roleId, flowId: 'f1' });
const tables = [
  { id: 't1', name: 'orders', displayName: '受注', columns: [{ id: 'c1', name: 'id', crudMappings: [mapping('m1', 'READ', 'r1'), mapping('m2', 'DELETE', 'r2')] }] },
];
const roles = [
  { id: 'r1', name: '営業', type: 'HUMAN', order: 0 },
  { id: 'r2', name: '取引先', type: 'OTHER', order: 1 },
];
const data: Record<string, unknown> = {
  'tables/project/p1?include=columns': tables,
  'roles/project/p1': roles,
  'business-flows/project/p1/all': [{ id: 'f1', name: '受注の流れ' }],
  'projects/p1/api-endpoints': [{ id: 'e1', method: 'get', path: '/orders', rolePermissions: [{ roleId: 'r1', allowed: true }] }],
  'projects/p1/table-statuses': [
    { id: 't1', name: 'orders', displayName: '受注', statuses: [{ id: 's1', value: '申請中', order: 0, rolePermissions: [{ roleId: 'r1', operations: ['R'] }] }] },
  ],
};

let writes: { call: string; body: unknown }[];
beforeEach(() => {
  writes = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      const path = url.replace(/^.*\/api\//, '');
      if (init?.method) writes.push({ call: `${init.method} ${path}`, body: init.body ? JSON.parse(String(init.body)) : undefined });
      return new Response(JSON.stringify(data[path] ?? {}));
    }),
  );
});
afterEach(() => vi.unstubAllGlobals());

const open = async (canEdit = true) => {
  render(
    <ReadOnlyProvider value={{ canEdit, level: canEdit ? 'EDIT' : 'VIEW', loading: false }}>
      <CrudMatrixPage />
    </ReadOnlyProvider>,
  );
  await screen.findByRole('table');
  return within(screen.getByRole('banner'));
};

describe('CRUD表', () => {
  it('見方の切り替えは上の帯にあり、機能の一覧は表の下ではなく切り替えて見る', async () => {
    const bar = await open();
    expect(bar.getByRole('button', { name: '機能の洗い出し' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.queryByText('営業が受注を参照する')).toBeNull();
    await userEvent.click(bar.getByRole('button', { name: '機能一覧 2件' }));
    expect(screen.queryByRole('table')).toBeNull();
    expect(screen.getAllByRole('listitem').map((li) => li.textContent)).toContain('R営業が受注を参照する');

    await userEvent.click(bar.getByRole('button', { name: 'ロール×CRUD' }));
    await userEvent.click(bar.getByRole('button', { name: '権限チェック 2件' }));
    expect(screen.getByText(/外部ロール「取引先」が書き換え/)).toBeInTheDocument();
  });

  it('数字キーで見方を切り替え、「?」で使い方を開く', async () => {
    await open();
    fireEvent.keyDown(document.body, { key: '3' });
    expect(screen.getByRole('columnheader', { name: '受注の流れ' })).toBeInTheDocument();
    fireEvent.keyDown(document.body, { key: '/', shiftKey: true });
    expect(await screen.findByRole('dialog', { name: 'CRUD表の使い方' })).toBeInTheDocument();
  });

  it('ステータスの表は1枚にまとまり、マスを押して許可する操作を選べる', async () => {
    const bar = await open();
    await userEvent.click(bar.getByRole('button', { name: 'ステータス×ロール' }));
    await userEvent.click(await screen.findByRole('button', { name: '申請中：営業' }));
    await userEvent.click(await screen.findByRole('menuitemcheckbox', { name: '承認' }));
    await waitFor(() =>
      expect(writes).toContainEqual({ call: 'PUT statuses/s1/roles/r1', body: { operations: ['R', '承認'] } }),
    );
    await userEvent.keyboard('{Escape}');
    await userEvent.type(screen.getByLabelText('受注にステータスを追加'), '承認済{Enter}');
    await waitFor(() => expect(writes).toContainEqual({ call: 'POST tables/t1/statuses', body: { value: '承認済' } }));
  });

  it('マスを押すと、テーブル×ロールの操作を編集できる', async () => {
    await open();
    await userEvent.click(screen.getByRole('button', { name: '受注：営業' }));
    expect(await screen.findByRole('dialog', { name: 'CRUD権限を編集' })).toBeInTheDocument();
  });

  it('閲覧だけの人は、表は見えるが、マスを押すボタンも追加欄も出ない', async () => {
    const bar = await open(false);
    expect(screen.queryByRole('button', { name: '受注：営業' })).toBeNull();
    expect(within(screen.getByRole('table')).getByTitle('参照')).toBeInTheDocument();
    await userEvent.click(bar.getByRole('button', { name: 'API×ロール' }));
    expect(await screen.findByTitle('許可')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '/orders：営業' })).toBeNull();
    await userEvent.click(bar.getByRole('button', { name: 'ステータス×ロール' }));
    expect(await screen.findByText('申請中')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '申請中：営業' })).toBeNull();
    expect(screen.queryByLabelText('受注にステータスを追加')).toBeNull();
  });
});
