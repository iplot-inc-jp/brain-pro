import { render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import StakeholderManagementPage from './page';

vi.mock('next/navigation', () => ({
  useParams: () => ({ projectId: 'p1' }),
  useRouter: () => ({ replace: vi.fn() }),
  usePathname: () => '/',
  useSearchParams: () => new URLSearchParams('tab=unknown'),
}));
vi.mock('@/components/io/FeatureSectionIo', () => ({ FeatureSectionIo: () => null }));
vi.mock('@/lib/stakeholders', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/stakeholders')>()),
  listStakeholders: async () => [],
}));

it('知らないタブの URL で開いても、最初のタブを出す', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, status: 200, json: async () => [] })));
  render(<StakeholderManagementPage />);
  expect(await screen.findByRole('heading', { name: 'ステークホルダーマネジメント' })).toBeTruthy();
});
