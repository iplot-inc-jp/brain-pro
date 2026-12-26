import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SidebarFavoritesContext } from '@/lib/sidebar-favorites';
import { MeetingDocsTree, useMeetingDocsTree } from './meeting-docs-tree';

beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn(async (url: string) => new Response(JSON.stringify(
    url.endsWith('/meeting-occurrences')
      ? [
          { id: 'o1', meetingId: 'm1', title: '第1回', heldAt: '2026-11-10T01:00:00.000Z' },
          { id: 'o2', meetingId: 'm1', title: '第2回', heldAt: '2026-12-10T01:00:00.000Z' },
        ]
      : url.endsWith('/meeting-documents')
        ? [{ id: 'd1', meetingId: 'm1', occurrenceId: 'o2', title: '配布資料', kind: 'FILE' }, { id: 'd2', meetingId: 'm1', occurrenceId: null, title: '年間の予定', kind: 'FILE' }]
        : [{ id: 'm1', name: '定例会', order: 0 }, { id: 'm2', name: '見学', order: 1 }],
  ))));
});
afterEach(() => vi.unstubAllGlobals());

function Sidebar(over: object) {
  const data = useMeetingDocsTree('p1');
  return <MeetingDocsTree projectId="p1" data={data} pathname="/x" currentDoc={null} currentOcc={null} currentGtab={null} onNavigate={() => {}} {...over} />;
}
const show = (over: object = {}) => render(
  <SidebarFavoritesContext.Provider value={{ favorites: [], loaded: false, isFavorite: () => false, toggleFavorite: () => {} }}>
    <Sidebar {...over} />
  </SidebarFavoritesContext.Provider>,
);

describe('サイドメニューの会議別ドキュメント', () => {
  it('会議体に開いた回数が出て、開くと新しい順に会議が並び、その回の資料もぶら下がる', async () => {
    show();
    const node = await screen.findByRole('button', { name: /定例会/ });
    await waitFor(() => expect(node).toHaveTextContent('2回'));
    fireEvent.click(node);
    const links = screen.getAllByRole('link').map((a) => [a.textContent, a.getAttribute('href')]);
    expect(links).toEqual([
      ['12/10第2回', '/dashboard/projects/p1/meeting-documents?occ=o2'],
      ['配布資料', '/dashboard/projects/p1/meeting-documents?doc=d1'],
      ['11/10第1回', '/dashboard/projects/p1/meeting-documents?occ=o1'],
      ['年間の予定', '/dashboard/projects/p1/meeting-documents?doc=d2'],
    ]);
  });

  it('開いている会議のある会議体は、はじめから開く', async () => {
    show({ pathname: '/dashboard/projects/p1/meeting-documents', currentOcc: 'o1' });
    expect(await screen.findByRole('link', { name: /第1回/ })).toHaveAttribute('aria-current', 'page');
  });

  it('まだ開いていない会議体は、そう分かる', async () => {
    show();
    const node = await screen.findByRole('button', { name: /見学/ });
    fireEvent.click(node);
    expect(within(node.parentElement!).getByText('まだ開いていません')).toBeInTheDocument();
  });
});
