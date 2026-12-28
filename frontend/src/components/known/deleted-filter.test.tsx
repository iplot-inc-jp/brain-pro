import { useEffect } from 'react';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PageHistoryBody, PageHistoryProvider } from '@/components/history/page-history';
import { ReadOnlyProvider } from '@/components/read-only-context';
import { DeletedRows, DeletedSection, DeletedToggle, useDeletedItems } from './deleted-filter';

vi.mock('next/navigation', () => ({ usePathname: () => '/dashboard/projects/p1/risk-management' }));

const gone = (id: string, name: string, details: object[] = []) => ({ model: 'risk', id, name, status: '2026-12-20に人が削除', deletedAt: '2026-12-20T01:00:00Z', byPerson: true, details });
let items: object[];
let failing: boolean;
let sent: string[];
let opened: number;
beforeEach(() => {
  items = [gone('r1', '担当が辞める', [{ label: '担当', value: '佐藤' }, { label: '対応策', value: '予備の人を決めておく' }]), gone('r2', '予算が足りない')];
  failing = false;
  sent = [];
  opened = 0;
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit = {}) => {
    const { pathname, search } = new URL(String(url));
    sent.push(`${init.method ?? 'GET'} ${pathname.split('/p1/')[1]}${search}${init.body ? ` ${String(init.body)}` : ''}`);
    if (failing) return Response.json({ message: '通信できません' }, { status: 500 });
    if (init.method === 'POST') {
      items = items.slice(1);
      return Response.json({ restored: { model: 'risk', id: 'r1', label: '「担当が辞める」' } });
    }
    return Response.json({ items });
  }));
});
afterEach(() => vi.unstubAllGlobals());

function Page({ query = '', list = false, group }: { query?: string; list?: boolean; group?: string }) {
  useEffect(() => void (opened += 1), []);
  return list ? <DeletedSection projectId="p1" models={['risk']} query={query} group={group} /> : <Table query={query} />;
}
function Table({ query }: { query: string }) {
  const deleted = useDeletedItems('p1', ['risk']);
  return (
    <>
      <DeletedToggle deleted={deleted} />
      <table>
        <tbody>
          <tr><td>納期が遅れる</td></tr>
          <DeletedRows deleted={deleted} colSpan={3} query={query} />
        </tbody>
      </table>
    </>
  );
}
const show = (props = {}, canEdit = true) =>
  render(
    <ReadOnlyProvider value={{ canEdit, level: canEdit ? 'EDIT' : 'VIEW', loading: false }}>
      <PageHistoryProvider projectId="p1" canEdit={canEdit}>
        <PageHistoryBody><Page {...props} /></PageHistoryBody>
      </PageHistoryProvider>
    </ReadOnlyProvider>,
  );
const toggle = () => screen.getByRole('checkbox', { name: '削除済みを除く' });

describe('絞込「削除済みを除く」', () => {
  it('はじめは除いていて、読みにも行かない。外すと、同じ表に中身と一緒に並ぶ', async () => {
    show();
    expect(toggle()).toBeChecked();
    expect(sent).toEqual([]);
    await userEvent.click(toggle());
    const row = within((await screen.findByText('担当が辞める')).closest('tr') as HTMLElement);
    expect(row.getByText('2026-12-20に人が削除')).toBeTruthy();
    expect(row.getByText('予備の人を決めておく')).toBeTruthy();
    expect(sent).toEqual(['GET deleted-items?model=risk']);
    await userEvent.click(toggle());
    expect(screen.queryByText('担当が辞める')).toBeNull();
    expect(screen.getByText('納期が遅れる')).toBeTruthy();
  });

  it('行から復元すると、ページを読み直す。絞込は外したまま', async () => {
    show();
    await userEvent.click(toggle());
    await userEvent.click(await screen.findByRole('button', { name: '「担当が辞める」を復元' }));
    await waitFor(() => expect(opened).toBe(2));
    expect(sent[1]).toBe('POST deleted-items/restore {"model":"risk","id":"r1"}');
    expect(toggle()).not.toBeChecked();
    await waitFor(() => expect(screen.queryByText('担当が辞める')).toBeNull());
    expect(screen.getByText('予算が足りない')).toBeTruthy();
  });

  it('ページの検索語で、名前と中身を絞る', async () => {
    show({ query: '予備' });
    await userEvent.click(toggle());
    await screen.findByText('担当が辞める');
    expect(screen.queryByText('予算が足りない')).toBeNull();
  });

  it('閲覧だけの人には、復元のボタンを出さない', async () => {
    show({}, false);
    await userEvent.click(toggle());
    await screen.findByText('担当が辞める');
    expect(screen.queryByRole('button', { name: /復元/ })).toBeNull();
  });

  it('同じ種類が別のページにも分かれているときは、そのページの分だけを出す', async () => {
    items = [{ ...gone('k1', '欠品率'), group: 'BUSINESS' }, { ...gone('k2', '認識精度'), group: 'AI_QUALITY' }];
    show({ list: true, group: 'BUSINESS' });
    await userEvent.click(toggle());
    const list = within(await screen.findByRole('region', { name: '削除済み' }));
    expect(await list.findByText('欠品率')).toBeTruthy();
    expect(list.getByText('削除済み 1件')).toBeTruthy();
    expect(list.queryByText('認識精度')).toBeNull();
  });

  it('一覧の形でも出せる。無ければそう伝え、読めなければ理由を出す', async () => {
    items = [];
    const { unmount } = show({ list: true });
    expect(screen.queryByRole('region')).toBeNull();
    await userEvent.click(toggle());
    expect(await screen.findByText('削除済みの項目はありません。')).toBeTruthy();
    unmount();
    failing = true;
    show({ list: true });
    await userEvent.click(toggle());
    expect((await screen.findByRole('alert')).textContent).toContain('通信できません');
  });
});
