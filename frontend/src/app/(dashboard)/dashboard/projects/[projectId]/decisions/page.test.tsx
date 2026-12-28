import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ReadOnlyProvider } from '@/components/read-only-context';
import type { Decision } from '@/lib/decisions';
import DecisionsPage from './page';

const api = vi.hoisted(() => ({ list: vi.fn(), create: vi.fn(), update: vi.fn(), remove: vi.fn() }));
const nav = vi.hoisted(() => ({ id: null as string | null, push: vi.fn() }));
vi.mock('next/navigation', () => ({
  useParams: () => ({ projectId: 'p1' }),
  usePathname: () => '/decisions',
  useRouter: () => ({ push: nav.push }),
  useSearchParams: () => ({ get: () => nav.id }),
}));
vi.mock('@/components/io/FeatureSectionIo', () => ({ FeatureSectionIo: () => null }));
vi.mock('@/lib/meeting-occurrences', () => ({ listMeetingOccurrences: async () => [] }));
vi.mock('@/lib/decisions', async (original) => ({ ...(await original<typeof import('@/lib/decisions')>()), decisionApi: api }));

const decision = (over: Partial<Decision>): Decision => ({
  id: 'd', projectId: 'p1', title: '', detail: null, reason: null, rejected: null, decidedBy: null, decidedAt: null, meetingOccurrenceId: null,
  status: 'ACTIVE', supersedesId: null, inquiryId: null, requirementCodes: [], screenCodes: [], externalRef: null, source: null, confidence: null,
  order: 0, createdAt: '', updatedAt: '', meeting: null, inquiry: null, supersedes: null, supersededBy: [], ...over,
});
const link = (d: Decision) => ({ id: d.id, title: d.title, status: d.status, decidedAt: d.decidedAt });
const A = decision({ id: 'a', title: '締め時間は17時', status: 'SUPERSEDED', decidedAt: '2026-03-01', requirementCodes: ['REQ-1'] });
const B = decision({ id: 'b', title: '締め時間は16時', decidedAt: '2026-04-10', supersedesId: 'a', supersedes: link(A), reason: '出荷に間に合わない' });
A.supersededBy = [link(B)];

const show = async (id: string | null, canEdit = true) => {
  nav.id = id;
  render(
    <ReadOnlyProvider value={{ canEdit, level: canEdit ? 'EDIT' : 'VIEW', loading: false }}>
      <DecisionsPage />
    </ReadOnlyProvider>,
  );
  await waitFor(() => expect(screen.getAllByTestId('decision-row').length).toBeGreaterThan(0));
};

beforeEach(() => {
  vi.clearAllMocks();
  api.list.mockResolvedValue([B, A]);
});
afterEach(cleanup);

describe('決定の記録のページ', () => {
  it('状態と言葉で絞る', async () => {
    await show(null);
    fireEvent.click(screen.getByRole('tab', { name: /有効 ?1/ }));
    expect(screen.getAllByTestId('decision-row')).toHaveLength(1);
    fireEvent.change(screen.getByLabelText('検索'), { target: { value: '電話' } });
    expect(screen.getByText('条件に合う決定がありません。')).toBeTruthy();
  });

  it('前の決定・次の決定へたどれる', async () => {
    await show('a');
    const dialog = within(screen.getByRole('dialog'));
    expect(dialog.getByText(/この決定は置き換えられています/)).toBeTruthy();
    expect(dialog.queryByRole('button', { name: '新しい決定で置き換え' })).toBeNull();
    const chain = within(dialog.getByRole('region', { name: '決定の変遷' })).getAllByRole('button');
    expect(chain.map((b) => b.textContent)).toEqual(['置き換え済み2026/3/1締め時間は17時', '有効2026/4/10締め時間は16時']);
    fireEvent.click(chain[1]);
    expect(nav.push).toHaveBeenCalledWith('/decisions?id=b', { scroll: false });
  });

  it('置き換えると、前の決定をつないで送る。番号は引き継ぐ', async () => {
    const only = decision({ ...A, status: 'ACTIVE', supersededBy: [] });
    api.list.mockResolvedValue([only]);
    api.create.mockResolvedValue(B);
    await show('a');
    fireEvent.click(screen.getByRole('button', { name: '新しい決定で置き換え' }));
    fireEvent.change(screen.getByPlaceholderText(/注文の締め時間は16時にする/), { target: { value: '締め時間は16時' } });
    fireEvent.click(screen.getByRole('button', { name: '保存' }));
    await waitFor(() => expect(api.create).toHaveBeenCalled());
    expect(api.create.mock.calls[0][1]).toMatchObject({ title: '締め時間は16時', supersedesId: 'a', status: 'ACTIVE', requirementCodes: ['REQ-1'] });
    await waitFor(() => expect(nav.push).toHaveBeenCalledWith('/decisions?id=b', { scroll: false }));
  });

  it('閲覧だけの人は、見られるが直せない', async () => {
    await show('b', false);
    expect(screen.getAllByText('出荷に間に合わない').length).toBeGreaterThan(0);
    for (const name of ['追加', '編集', '削除', '新しい決定で置き換え']) expect(screen.queryByRole('button', { name })).toBeNull();
  });

  it('消された決定のリンクで来たら、そのことを知らせる', async () => {
    await show('nai');
    expect((await screen.findByRole('alert')).textContent).toContain('見つかりませんでした');
  });
});
