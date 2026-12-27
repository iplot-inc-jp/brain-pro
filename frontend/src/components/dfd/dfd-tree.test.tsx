import { act, fireEvent, render, screen } from '@testing-library/react';
import { Share2 } from 'lucide-react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DfdSummary } from '@/lib/dfd';
import { SidebarFavoritesContext } from '@/lib/sidebar-favorites';
import { DfdTree, tellDfdList } from './dfd-tree';

const base = '/dashboard/projects/p1/dfd';
const main: DfdSummary = { id: 'd0', kind: 'MAIN', title: '全体', flowId: null, flowName: null, nodeCount: 3 };
const extra: DfdSummary = { id: 'd1', kind: 'EXTRA', title: '基幹まわり', flowId: null, flowName: null, nodeCount: 0 };
const flow: DfdSummary = { id: 'd2', kind: 'FLOW', title: '受注の図', flowId: 'f1', flowName: '受注', nodeCount: 1 };
let fetched: ReturnType<typeof vi.fn>;
beforeEach(() => {
  fetched = vi.fn(async () => new Response(JSON.stringify([main, extra, flow])));
  vi.stubGlobal('fetch', fetched);
});
afterEach(() => vi.unstubAllGlobals());

const show = (over: Partial<Parameters<typeof DfdTree>[0]> = {}) =>
  render(
    <SidebarFavoritesContext.Provider value={{ favorites: [], loaded: false, isFavorite: () => false, toggleFavorite: () => {} }}>
      <DfdTree projectId="p1" item={{ name: 'DFD', href: base, icon: Share2 }} active={false} flowId={null} diagramId={null} onNavigate={() => {}} {...over} />
    </SidebarFavoritesContext.Provider>,
  );
const links = () => screen.getAllByRole('link').map((a) => [a.textContent, a.getAttribute('href')]);

describe('サイドメニューのDFD', () => {
  it('閉じているあいだは読みに行かず、開くとフォルダのように図が並ぶ', async () => {
    show();
    expect(fetched).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'DFDの図を開く' }));
    expect(await screen.findByRole('link', { name: 'プロジェクト全体' })).toHaveAttribute('href', base);
    expect(links()).toEqual([['DFD', base], ['プロジェクト全体', base], ['基幹まわり', `${base}?diagram=d1`]]);
    fireEvent.click(screen.getByRole('button', { name: /業務フローごとの図/ }));
    expect(links().slice(-1)).toEqual([['受注', `${base}?flow=f1`]]);
  });

  it('DFDを見ているときは、はじめから開き、いまの図に印が付く。業務フローの図なら、そのフォルダも開く', async () => {
    show({ active: true, flowId: 'f1' });
    expect(await screen.findByRole('link', { name: '受注' })).toHaveAttribute('aria-current', 'page');
    expect(screen.getByRole('link', { name: 'プロジェクト全体' })).not.toHaveAttribute('aria-current');
  });

  it('DFDを見ているときは、長いメニューでもDFDの所まで動かして見せる', async () => {
    const scroll = vi.fn();
    const original = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = scroll;
    try {
      const { unmount } = show();
      fireEvent.click(screen.getByRole('button', { name: 'DFDの図を開く' }));
      await screen.findByRole('link', { name: '基幹まわり' });
      expect(scroll).not.toHaveBeenCalled();
      unmount();
      show({ active: true });
      await screen.findByRole('link', { name: '基幹まわり' });
      // 開いた直後は、上のメニューが後から増えて下へずれるので、真ん中に置く
      expect(scroll).toHaveBeenLastCalledWith({ block: 'center' });
    } finally {
      Element.prototype.scrollIntoView = original;
    }
  });

  it('DFDの画面で図を足すと、サイドメニューにもすぐ出る', async () => {
    show({ active: true });
    await screen.findByRole('link', { name: '基幹まわり' });
    act(() => tellDfdList('p1', [main, extra, { ...extra, id: 'd9', title: '新しい図' }]));
    expect(screen.getByRole('link', { name: '新しい図' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /業務フローごとの図/ })).toBeNull();
    act(() => tellDfdList('ほかのプロジェクト', []));
    expect(screen.getByRole('link', { name: '新しい図' })).toBeInTheDocument();
  });

  it('読めなかったら、もう一度読める', async () => {
    fetched.mockResolvedValueOnce(new Response('{}', { status: 500 }));
    show({ active: true });
    fireEvent.click(await screen.findByRole('button', { name: /もう一度読む/ }));
    expect(await screen.findByRole('link', { name: '基幹まわり' })).toBeInTheDocument();
  });
});
