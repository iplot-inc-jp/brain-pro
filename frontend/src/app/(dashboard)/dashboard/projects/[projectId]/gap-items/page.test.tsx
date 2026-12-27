import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { ReadOnlyProvider } from '@/components/read-only-context';
import { pick } from '@/components/ui/pick-field.fixture';
import GapItemsPage from './page';

vi.mock('next/navigation', () => ({
  useParams: () => ({ projectId: 'p1' }),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => '/',
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock('@/components/io/FeatureSectionIo', () => ({ FeatureSectionIo: () => null }));
vi.mock('./_components/analysis-tab', () => ({ AnalysisTab: () => null }));
vi.mock('./_components/ledger-tab', () => ({ LedgerTab: () => null }));
vi.mock('@/lib/stakeholders', () => ({ listStakeholders: async () => [{ id: 's1', name: '佐藤' }] }));
vi.mock('@/lib/masters', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/masters')>()),
  subProjectApi: { list: async () => [{ id: 'd1', name: '受注', parentId: null, order: 0 }, { id: 'd2', name: '出荷', parentId: null, order: 1 }] },
}));

const gap = {
  id: 'g1', projectId: 'p1', businessArea: '転記', subProjectId: 'd1', asisDescription: '', tobeDescription: '', gapDescription: '',
  priority: 'MEDIUM', ownerName: null, status: 'OPEN', outOfScope: false, order: 0, issueTreeId: null,
};
const sent: { method: string; url: string; body: any }[] = [];

beforeEach(async () => {
  sent.length = 0;
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    if (init?.method) sent.push({ method: init.method, url, body: JSON.parse(String(init.body)) });
    const data = init?.method ? gap : url.includes('/business-flows/project/') ? [{ id: 'f1', name: '出荷の流れ', kind: 'ASIS', subProjectId: 'd2' }] : url.includes('/gap-items') ? [gap] : {};
    return { ok: true, status: 200, json: async () => data };
  }));
  render(
    <ReadOnlyProvider value={{ canEdit: true, level: 'EDIT', loading: false }}>
      <GapItemsPage />
    </ReadOnlyProvider>,
  );
  await screen.findByDisplayValue('転記');
});

it('領域と担当は、マスタから選ぶとすぐ保存する', async () => {
  await screen.findByRole('button', { name: /受注$/ });
  await pick('担当', '佐藤');
  await waitFor(() => expect(sent.at(-1)?.body).toEqual({ ownerName: '佐藤' }));
  fireEvent.click(screen.getByRole('button', { name: /受注$/ }));
  fireEvent.click(await screen.findByRole('option', { name: /出荷/ }));
  await waitFor(() => expect(sent.at(-1)?.body).toEqual({ subProjectId: 'd2' }));
});

it('対象業務のフローを選ぶと、領域も入る', async () => {
  fireEvent.click(screen.getByRole('button', { name: 'GAP追加' }));
  await pick('対象業務', /出荷の流れ/);
  fireEvent.click(screen.getByRole('button', { name: '追加' }));
  await waitFor(() => expect(sent.at(-1)).toMatchObject({ method: 'POST', body: { businessArea: '出荷の流れ', subProjectId: 'd2' } }));
});
