import { useEffect, useState } from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { onBeforeRestore } from '@/lib/operation-history';
import { getTableWidths, resetTableWidths, saveTableWidths } from '@/lib/table-widths';
import { PageHistoryBody, PageHistoryControls, PageHistoryProvider, useKeptState, usePageHistory, useRestored } from './page-history';

const path = vi.hoisted(() => ({ now: '/dashboard/projects/p1/tasks' }));
vi.mock('next/navigation', () => ({ usePathname: () => path.now }));
const toast = vi.hoisted(() => vi.fn());
vi.mock('@/components/ui/use-toast', () => ({ toast }));

const op = (id: string, label: string, over = {}) => ({
  id, kind: 'TASK', label, userName: '山田', mine: true, viaApi: false, undone: false, createdAt: '2026-12-28T01:00:00Z', ...over,
});
const state = {
  operations: [op('3', '「見積」を削除', { undone: true }), op('2', '「締め」の期限を変更', { mine: false, userName: '佐藤' }), op('1', '「見積」を追加', { viaApi: true })],
  undo: null,
  redo: null,
};
let restored: object | null;
const calls: Array<[string, unknown]> = [];
beforeEach(() => {
  path.now = '/dashboard/projects/p1/tasks';
  restored = { direction: 'undo', label: '「見積」を追加', count: 1, kept: 0 };
  calls.length = 0;
  toast.mockClear();
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    calls.push([url.split('/operation-history')[1], init?.body ? JSON.parse(String(init.body)) : undefined]);
    return new Response(JSON.stringify({ ...state, restored }), { status: 200 });
  });
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  window.scrollTo = vi.fn();
});
afterEach(() => vi.unstubAllGlobals());

let opened = 0;
function Page({ children }: { children?: React.ReactNode }) {
  useEffect(() => void (opened += 1), []);
  return <div>{children}<input aria-label="名前" defaultValue="見積" /></div>;
}
const show = (page: React.ReactNode = <Page />, canEdit = true) => {
  opened = 0;
  return render(
    <PageHistoryProvider projectId="p1" canEdit={canEdit}>
      <PageHistoryControls />
      <PageHistoryBody>{page}</PageHistoryBody>
    </PageHistoryProvider>,
  );
};
const key = (target: Element | Window, over = {}) => fireEvent.keyDown(target, { key: 'z', metaKey: true, ...over });

describe('図のページの、削除済みの一覧', () => {
  const gone = { model: 'issueNode', id: 'n9', name: '発注が遅い', status: '2026-12-20に人が削除', deletedAt: '2026-12-20T01:00:00Z', byPerson: true, details: [] };
  const open = async () => {
    path.now = '/dashboard/projects/p1/issue-trees/t1';
    show();
    fireEvent.click(screen.getByRole('button', { name: '操作履歴' }));
    fireEvent.click(await screen.findByRole('tab', { name: '削除済み' }));
  };
  const serve = (items: object[]) =>
    vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
      calls.push([url.split('/projects/p1')[1], init?.body ? JSON.parse(String(init.body)) : undefined]);
      if (url.includes('/restore')) return Response.json({ restored: { model: 'issueNode', id: 'n9', label: '「発注が遅い」' } });
      return Response.json(url.includes('/deleted-items') ? { items } : { ...state, restored });
    });

  it('開いている図の分だけを読み、復元すると画面を読み直す', async () => {
    serve([gone]);
    await open();
    fireEvent.click(await screen.findByRole('button', { name: '「発注が遅い」を復元' }));
    await screen.findByText('復元済み');
    expect(calls.map(([url]) => url)).toContain('/deleted-items?model=issueNode&treeId=t1');
    expect(calls).toContainEqual(['/deleted-items/restore', { model: 'issueNode', id: 'n9' }]);
    await waitFor(() => expect(opened).toBe(2));
  });

  it('削除したものが無ければ、そう伝える', async () => {
    serve([]);
    await open();
    expect(await screen.findByText('削除済みの項目はありません。')).toBeTruthy();
  });

  it('表のページには出さない（表の絞込で見る）', async () => {
    show();
    fireEvent.click(screen.getByRole('button', { name: '操作履歴' }));
    await screen.findByText('「見積」を追加');
    expect(screen.queryByRole('tab')).toBeNull();
  });
});

describe('⌘Z', () => {
  it('そのページの範囲で1つ戻し、画面を読み直して、何を戻したかを出す', async () => {
    show();
    key(document.body);
    await waitFor(() => expect(toast).toHaveBeenCalled());
    expect(calls).toEqual([['/undo', { on: 'TASK' }]]);
    expect(opened).toBe(2);
    expect(toast.mock.calls[0][0].title).toBe('「見積」を追加 を元に戻しました');
  });

  it('⌘⇧Z と ⌘Y はやり直す。Windows の Ctrl でも効く', async () => {
    show();
    key(document.body, { shiftKey: true, key: 'Z' });
    await waitFor(() => expect(calls).toHaveLength(1));
    await waitFor(() => expect(toast).toHaveBeenCalledTimes(1));
    key(document.body, { metaKey: false, ctrlKey: true, key: 'y' });
    await waitFor(() => expect(calls.map(([url]) => url)).toEqual(['/redo', '/redo']));
  });

  it('戻すものが無ければ、そう伝えて読み直さない', async () => {
    restored = null;
    show();
    key(document.body);
    await waitFor(() => expect(toast).toHaveBeenCalled());
    expect(toast.mock.calls[0][0].title).toBe('元に戻せる操作はありません');
    expect(opened).toBe(1);
  });

  describe('列の幅', () => {
    let last: { id: string; label: string } | null;
    beforeEach(() => {
      localStorage.clear();
      resetTableWidths();
      last = { id: '1', label: '「見積」を追加' };
      const send = window.fetch;
      vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
        if (!url.includes('?on=')) return send(url, init);
        return new Response(JSON.stringify({ ...state, undo: last }), { status: 200 });
      });
    });
    const settle = () => new Promise((done) => setTimeout(done, 120));

    it('変えた幅を戻し、⌘⇧Z でやり直せる。サーバーの操作は戻さない', async () => {
      show();
      saveTableWidths('t1', { 名前: 200 });
      saveTableWidths('t1', { 名前: 300 });
      await settle();
      key(document.body);
      await waitFor(() => expect(getTableWidths('t1')).toEqual({ 名前: 200 }));
      expect(toast.mock.calls[0][0].title).toBe('列幅の変更を元に戻しました');
      await settle();
      key(document.body);
      await waitFor(() => expect(getTableWidths('t1')).toEqual({}));
      await settle();
      key(document.body, { shiftKey: true });
      await waitFor(() => expect(getTableWidths('t1')).toEqual({ 名前: 200 }));
      expect(calls).toEqual([]);
      expect(opened).toBe(1);
    });

    it('幅を変えたあとに内容を変えたら、内容 → 幅 の順に戻す', async () => {
      show();
      saveTableWidths('t1', { 名前: 200 });
      await settle();
      last = { id: '9', label: '「検収」を追加' };
      key(document.body);
      await waitFor(() => expect(calls.map(([url]) => url)).toEqual(['/undo']));
      expect(getTableWidths('t1')).toEqual({ 名前: 200 });
      last = { id: '1', label: '「見積」を追加' };
      await settle();
      key(document.body);
      await waitFor(() => expect(getTableWidths('t1')).toEqual({}));
    });

    it('ページを移ったら、前のページの幅は戻さない', async () => {
      const { rerender } = show();
      saveTableWidths('t1', { 名前: 200 });
      await settle();
      path.now = '/dashboard/projects/p1/risk-management';
      rerender(<PageHistoryProvider projectId="p1" canEdit><PageHistoryControls /></PageHistoryProvider>);
      key(document.body);
      await waitFor(() => expect(calls.map(([url]) => url)).toEqual(['/undo']));
      expect(getTableWidths('t1')).toEqual({ 名前: 200 });
    });
  });

  it('書いている途中の欄では、その欄の文字を戻すのを優先する', async () => {
    show();
    const field = screen.getByRole('textbox', { name: '名前' });
    field.focus();
    fireEvent.input(field, { target: { value: '見積書' } });
    expect(key(field)).toBe(true);
    fireEvent.input(field, { target: { value: '見積' } });
    expect(key(field, { shiftKey: true })).toBe(true);
    expect(calls).toHaveLength(0);
    expect(key(field)).toBe(false);
    await waitFor(() => expect(calls).toHaveLength(1));
  });

  it('ページの中の部品も読み直し方を伝えているときは、ページの分も部品の分も読み直す', async () => {
    const page = vi.fn(async () => {});
    const part = vi.fn(async () => {});
    function Part() {
      usePageHistory({ refresh: part });
      return null;
    }
    function Whole() {
      usePageHistory({ refresh: page });
      return <Page><Part /></Page>;
    }
    show(<Whole />);
    key(document.body);
    await waitFor(() => expect(toast).toHaveBeenCalled());
    expect(page).toHaveBeenCalledTimes(1);
    expect(part).toHaveBeenCalledTimes(1);
    expect(opened).toBe(1);
  });

  it('表のマス目では、選んでいるだけなら画面の操作を戻し、同じセルに戻る', async () => {
    const refresh = vi.fn(async () => {});
    function Sheet() {
      usePageHistory({ refresh });
      return <textarea aria-label="セル" data-page-undo />;
    }
    show(<Sheet />);
    const cell = screen.getByRole('textbox', { name: 'セル' });
    cell.focus();
    fireEvent.input(cell, { target: { value: 'あ' } });
    key(cell, { shiftKey: true });
    await waitFor(() => expect(refresh).toHaveBeenCalled());
    expect(calls[0][0]).toBe('/redo');
    await waitFor(() => expect(cell).toHaveFocus());
  });

  it('図の横に出る欄の中では、画面の操作を戻す', async () => {
    show(<Page><aside role="dialog" data-side-panel><button type="button">欄</button></aside></Page>);
    key(screen.getByRole('button', { name: '欄' }));
    await waitFor(() => expect(calls).toHaveLength(1));
  });

  it('開いた小窓の中と、ほかが受け取ったキーでは動かない', () => {
    show(<Page><div role="dialog"><button type="button">中</button></div><button type="button" onKeyDown={(e) => e.preventDefault()}>表</button></Page>);
    key(screen.getByRole('button', { name: '中' }));
    key(screen.getByRole('button', { name: '表' }));
    expect(calls).toHaveLength(0);
  });

  it('見るだけの人には出さず、キーも効かない', () => {
    show(<Page />, false);
    key(document.body);
    expect(calls).toHaveLength(0);
    expect(screen.queryByRole('button', { name: /戻す/ })).toBeNull();
  });

  it('待ってから保存する欄があれば、先に送ってから戻す', async () => {
    const off = onBeforeRestore(() => void calls.push(['先に保存', undefined]));
    show();
    key(document.body);
    await waitFor(() => expect(calls.map(([name]) => name)).toEqual(['先に保存', '/undo']));
    off();
  });

  it('開き直しても、絞り込みなどは残る。他のページには持ち越さない', async () => {
    function Filtered() {
      const [filter, setFilter] = useKeptState('filter', 'すべて');
      return <button type="button" onClick={() => setFilter('未着手')}>{filter}</button>;
    }
    const view = (path_: string) => {
      path.now = path_;
      return <PageHistoryProvider projectId="p1" canEdit><PageHistoryBody key={path_}><Page /><Filtered /></PageHistoryBody></PageHistoryProvider>;
    };
    opened = 0;
    const { rerender } = render(view('/dashboard/projects/p1/tasks'));
    fireEvent.click(screen.getByRole('button', { name: 'すべて' }));
    key(document.body);
    await waitFor(() => expect(opened).toBe(2));
    expect(screen.getByRole('button', { name: '未着手' })).toBeInTheDocument();
    rerender(view('/dashboard/projects/p1/screens'));
    expect(screen.getByRole('button', { name: 'すべて' })).toBeInTheDocument();
  });

  it('図のページは、範囲と読み直し方を自分で決められる', async () => {
    const refresh = vi.fn(async () => {});
    function Dfd() {
      const [n] = useState(0);
      usePageHistory({ on: 'DFD:d1,DFD_LIST', refresh });
      return <Page>{n}<p>戻した回数 {useRestored()}</p></Page>;
    }
    show(<Dfd />);
    key(document.body);
    await waitFor(() => expect(refresh).toHaveBeenCalledTimes(1));
    expect(calls[0]).toEqual(['/undo', { on: 'DFD:d1,DFD_LIST' }]);
    expect(await screen.findByText('戻した回数 1')).toBeInTheDocument();
    expect(opened).toBe(1);
  });
});

describe('操作履歴の一覧', () => {
  const open = async () => {
    fireEvent.click(screen.getByRole('button', { name: '操作履歴' }));
    return screen.findByRole('dialog', { name: '操作履歴' });
  };

  it('だれが何をしたかを新しい順に出し、選ぶとその時点に戻す', async () => {
    show();
    const panel = await open();
    const items = await within(panel).findAllByRole('listitem');
    expect(items.map((item) => item.textContent)).toEqual([
      expect.stringContaining('「見積」を削除'),
      expect.stringContaining('佐藤'),
      expect.stringContaining('API・AI'),
      expect.stringContaining('最初の状態'),
    ]);
    fireEvent.click(within(items[0]).getByRole('button'));
    await waitFor(() => expect(calls.at(-1)).toEqual(['/go-to', { on: 'TASK', operationId: '3' }]));
  });

  it('他の人の操作も戻るときは、件数を出して確かめる', async () => {
    show();
    const panel = await open();
    const items = await within(panel).findAllByRole('listitem');
    fireEvent.click(within(items[2]).getByRole('button'));
    expect(calls.filter(([url]) => url === '/go-to')).toHaveLength(0);
    expect(panel).toHaveTextContent('他の人の操作1件も元に戻ります');
    fireEvent.click(within(panel).getByRole('button', { name: '元に戻す' }));
    await waitFor(() => expect(calls.at(-1)).toEqual(['/go-to', { on: 'TASK', operationId: '1' }]));
  });

  it('履歴の無いページでは、ボタンを出さない', () => {
    path.now = '/dashboard/projects/p1/ai-usage';
    show();
    expect(screen.queryByRole('button', { name: '操作履歴' })).toBeNull();
  });
});
