import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

vi.mock('next/navigation', () => ({ useParams: () => ({ token: 't1' }) }));
vi.mock('@/lib/share-view', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/share-view')>()),
  fetchSharedView: async () => ({
    id: 'tree', projectId: 'p', pattern: 'WHY', name: '見本の課題ツリー', rootQuestion: 'なぜ遅いか', projectName: '見本',
    nodes: [1, 2, 3, 4, 5, 6, 7, 8].map((i) => ({ id: `n${i}`, parentId: null, depth: 0, order: i, label: `理由${i}`, kind: 'CAUSE', verification: 'NA', recommendation: 'NA', evidence: null })),
  }),
}));
import SharedIssueTreePage from './page';

const zoom = () => Number(screen.getByRole('button', { name: /倍率/ }).textContent?.replace('%', ''));
beforeEach(() => {
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue({ left: 0, top: 0, width: 800, height: 400, right: 800, bottom: 400, x: 0, y: 0, toJSON: () => '' });
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

it('共有された課題ツリーは、全体が入る大きさで開き、拡大バーで大きさを変えられる', async () => {
  render(<SharedIssueTreePage />);
  await screen.findByText('理由8');
  await waitFor(() => expect(zoom()).toBeLessThan(100));
  const fitted = zoom();
  // 高さ400pxに8段は入らないので、縮めて開く
  fireEvent.click(screen.getByRole('button', { name: '拡大' }));
  expect(zoom()).toBeGreaterThan(fitted);
  fireEvent.click(screen.getByRole('button', { name: '全体表示' }));
  expect(zoom()).toBe(fitted);
});
