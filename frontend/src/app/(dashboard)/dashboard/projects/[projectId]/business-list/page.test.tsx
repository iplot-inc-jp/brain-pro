import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import * as businessList from '@/lib/business-list';
import { listStakeholders } from '@/lib/stakeholders';
import BusinessListPage from './page';

const access = vi.hoisted(() => ({ canEdit: true }));
vi.mock('next/navigation', () => ({ useParams: () => ({ projectId: 'p1' }), useRouter: () => ({ push: vi.fn() }) }));
vi.mock('@/components/read-only-context', () => ({ useReadOnly: () => ({ canEdit: access.canEdit, readOnly: !access.canEdit }) }));
vi.mock('@/lib/stakeholders', async (original) => ({ ...((await original()) as object), listStakeholders: vi.fn() }));
vi.mock('@/lib/business-list', async (original) => ({
  ...((await original()) as object),
  listProjectFlows: vi.fn(),
  listGapItemsRaw: vi.fn(),
  setFlowStakeholders: vi.fn(),
}));

const api = vi.mocked(businessList);

beforeEach(() => {
  vi.clearAllMocks();
  access.canEdit = true;
  api.listProjectFlows.mockResolvedValue([
    { id: 'f1', name: '受注', kind: 'ASIS', assignees: [{ stakeholderId: 's1', name: '佐藤', order: 0 }] },
  ]);
  api.listGapItemsRaw.mockResolvedValue([]);
  api.setFlowStakeholders.mockResolvedValue({ assignees: [{ stakeholderId: 's1', name: '佐藤', order: 0 }, { stakeholderId: 's2', name: '鈴木', order: 1 }] });
  vi.mocked(listStakeholders).mockResolvedValue([{ id: 's1', name: '佐藤' }, { id: 's2', name: '鈴木' }] as never);
});

describe('業務一覧の担当者', () => {
  it('まとめて選んで、1回で保存する', async () => {
    render(<BusinessListPage />);
    fireEvent.click(await screen.findByRole('button', { name: '受注の担当者を選ぶ' }));
    const dialog = within(screen.getByRole('dialog'));
    fireEvent.click(dialog.getByRole('option', { name: '鈴木' }));
    expect(api.setFlowStakeholders).not.toHaveBeenCalled();
    fireEvent.click(dialog.getByRole('button', { name: /決定/ }));
    await waitFor(() => expect(api.setFlowStakeholders.mock.calls).toEqual([['f1', ['s1', 's2']]]));
    expect(await screen.findByRole('button', { name: '鈴木を外す' })).toBeEnabled();
  });

  it('閲覧だけの人には、名前だけを見せる', async () => {
    access.canEdit = false;
    render(<BusinessListPage />);
    expect(await screen.findByText('佐藤')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /担当者を選ぶ|外す/ })).toBeNull();
  });
});
