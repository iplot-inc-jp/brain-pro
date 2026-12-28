import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { HowToPanel } from './how-to-panel';
import { ManualButton } from './manual-dialog';
import { HeaderMenuAction } from './header-menu';
import { PageHeader } from './page-header';
import { ResizableTable } from './resizable-table';
import { Dialog, DialogContent, DialogTitle } from './dialog';
import { ReadOnlyProvider } from '@/components/read-only-context';
import { getCellText, resetCellText } from '@/lib/cell-text';
import { ExportImportButton } from '@/components/io/ExportImportButton';
import { ShareLinkDialog } from '@/components/share/ShareLinkDialog';

const io = (
  <ExportImportButton label="DFD" fileBaseName="dfd" getExport={async () => ({})} onImport={async () => ({})} canEdit />
);

describe('PageHeader の操作', () => {
  it('主な操作だけをボタンで出し、入出力と共有は「その他の操作」にまとめる', async () => {
    render(
      <PageHeader
        title="DFD"
        actions={
          <>
            <button>追加</button>
            <HowToPanel steps={['ドラッグで動かす']} />
            <ManualButton feature="dfd" />
            <ShareLinkDialog projectId="p" kind="DFD" targetId="d" viewerPath="/share/dfd" canEdit />
            {io}
          </>
        }
      />,
    );
    expect(screen.getByRole('button', { name: '追加' })).toBeTruthy();
    for (const name of ['操作方法', 'マニュアルを表示', '共有', 'エクスポート', 'インポート']) {
      expect(screen.queryByRole('button', { name })).toBeNull();
    }
    await userEvent.click(screen.getByRole('button', { name: 'その他の操作' }));
    expect((await screen.findAllByRole('menuitem')).map((el) => el.textContent)).toEqual([
      '共有',
      'エクスポート',
      'インポート',
    ]);
  });

  it('「使い方」から、ページの説明・操作方法・マニュアルを開ける', async () => {
    render(
      <PageHeader
        title="DFD"
        help="データの流れを描く図です"
        actions={
          <>
            <HowToPanel steps={['ドラッグで動かす']} />
            <ManualButton feature="dfd" />
          </>
        }
      />,
    );
    await userEvent.click(screen.getByRole('button', { name: '使い方' }));
    expect(await screen.findByText('データの流れを描く図です')).toBeTruthy();
    expect(screen.getByRole('menuitem', { name: 'マニュアルを表示' })).toBeTruthy();
    await userEvent.click(screen.getByRole('menuitem', { name: '操作方法' }));
    expect(await screen.findByText('ドラッグで動かす')).toBeTruthy();
  });

  it('使い方が1つだけなら、メニューを挟まずに開く', async () => {
    render(<PageHeader title="会議" actions={<HowToPanel steps={['行を押す']} />} />);
    await userEvent.click(screen.getByRole('button', { name: '使い方' }));
    expect(await screen.findByText('行を押す')).toBeTruthy();
  });

  it('まとめる操作が無ければ、メニューのボタンは出さない', () => {
    render(<PageHeader title="会議" actions={<button>追加</button>} />);
    expect(screen.queryByRole('button', { name: '使い方' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'その他の操作' })).toBeNull();
  });

  it('ページ独自の操作もメニューに入り、押すと動く。消えた操作はメニューからも消える', async () => {
    const reload = vi.fn();
    const actions = (busy: boolean, shown: boolean) => (
      <>
        {shown && <HeaderMenuAction label="再読み込み" onSelect={reload} disabled={busy} />}
        <HeaderMenuAction label="一覧へ" href="/list" />
      </>
    );
    const { rerender } = render(<PageHeader title="表" actions={actions(true, true)} />);
    await userEvent.click(screen.getByRole('button', { name: 'その他の操作' }));
    expect((await screen.findByRole('menuitem', { name: '再読み込み' })).getAttribute('aria-disabled')).toBe('true');
    expect(screen.getByRole('menuitem', { name: '一覧へ' }).getAttribute('href')).toBe('/list');

    rerender(<PageHeader title="表" actions={actions(false, true)} />);
    await userEvent.click(screen.getByRole('menuitem', { name: '再読み込み' }));
    await waitFor(() => expect(reload).toHaveBeenCalledTimes(1));

    rerender(<PageHeader title="表" actions={actions(false, false)} />);
    await userEvent.click(screen.getByRole('button', { name: 'その他の操作' }));
    expect(screen.queryByRole('menuitem', { name: '再読み込み' })).toBeNull();
  });

  it('戻る先は、名前つきの矢印で出す', () => {
    render(<PageHeader title="表" backHref="/list" backLabel="一覧へ戻る" />);
    expect(screen.getByRole('link', { name: '一覧へ戻る' }).getAttribute('href')).toBe('/list');
  });
});

describe('ページの上は、1本の帯にまとめる', () => {
  afterEach(() => {
    localStorage.clear();
    resetCellText();
  });
  const bar = () => screen.getByRole('banner');
  const table = (id: string) => (
    <ResizableTable tableId={id} aria-label={id}>
      <thead><tr><th>名前</th></tr></thead>
      <tbody><tr><td>在庫</td></tr></tbody>
    </ResizableTable>
  );

  it('題名・説明・検索などの道具・操作を、同じ帯に並べる', () => {
    render(<PageHeader title="用語集" description="言葉の意味をそろえます" toolbar={<input aria-label="検索" />} actions={<button>追加</button>} />);
    expect(within(bar()).getByRole('heading', { name: '用語集' })).toBeTruthy();
    expect(within(bar()).getByText('言葉の意味をそろえます')).toBeTruthy();
    expect(within(bar()).getByLabelText('検索')).toBeTruthy();
    expect(within(bar()).getByRole('button', { name: '追加' })).toBeTruthy();
  });

  it('1行に入りきらないときは、検索と絞り込みだけを下の行に回す。操作だけの行は作らない', () => {
    let contentRight = 1400;
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      return { right: this.tagName === 'HEADER' ? 1100 : contentRight } as DOMRect;
    });
    render(<PageHeader title="一覧" toolbar={<input aria-label="探す" />} actions={<button>追加</button>} />);
    expect(screen.getByRole('banner')).toHaveAttribute('data-two-rows');
    contentRight = 1000;
    cleanup();
    render(<PageHeader title="一覧" toolbar={<input aria-label="探す" />} actions={<button>追加</button>} />);
    expect(screen.getByRole('banner')).not.toHaveAttribute('data-two-rows');
    vi.restoreAllMocks();
  });

  it('説明を置く場所が狭すぎるときは、1〜2文字だけ見せずに隠す', () => {
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(40);
    render(<PageHeader title="一覧" description="一覧です。" />);
    expect(screen.getByText('一覧です。')).toHaveAttribute('data-tight');
    vi.restoreAllMocks();
  });

  it('説明は幅が狭いと隠れるので、「使い方」からも読める', async () => {
    render(<PageHeader title="用語集" description="言葉の意味をそろえます" />);
    await userEvent.click(screen.getByRole('button', { name: '使い方' }));
    expect(within(await screen.findByRole('menu')).getByText('言葉の意味をそろえます')).toBeTruthy();
  });

  it('長い文字の見せ方は帯に1つだけ出し、ページの表すべてに効く', async () => {
    render(<><PageHeader title="用語集" />{table('a')}{table('b')}</>);
    expect(screen.getAllByRole('group', { name: '長い文字列の表示方法' })).toHaveLength(1);
    await userEvent.click(within(bar()).getByRole('button', { name: '1行' }));
    expect([getCellText('a'), getCellText('b')]).toEqual(['line', 'line']);
    expect(within(bar()).getByRole('button', { name: '1行' }).getAttribute('aria-pressed')).toBe('true');
  });

  it('表の無いページには、長い文字の見せ方を出さない。帯の無い画面とモーダルでは、表の上に出す', () => {
    const { rerender } = render(<PageHeader title="設定" />);
    expect(screen.queryByRole('group', { name: '長い文字列の表示方法' })).toBeNull();
    rerender(<><PageHeader title="設定" /><Dialog open><DialogContent><DialogTitle>一覧</DialogTitle>{table('c')}</DialogContent></Dialog></>);
    expect(within(screen.getByRole('dialog')).getByRole('group', { name: '長い文字列の表示方法' })).toBeTruthy();
    expect(screen.getAllByRole('group', { name: '長い文字列の表示方法', hidden: true })).toHaveLength(1);
    rerender(table('d'));
    expect(screen.getByRole('group', { name: '長い文字列の表示方法' })).toBeTruthy();
  });

  it('編集できない人には、帯に「閲覧専用」と出す', () => {
    render(<ReadOnlyProvider value={{ canEdit: false, level: 'VIEW', loading: false }}><PageHeader title="用語集" /></ReadOnlyProvider>);
    expect(within(bar()).getByText('閲覧専用')).toBeTruthy();
  });
});

describe('ヘッダーの外で使うとき', () => {
  it('これまでどおり、それぞれのボタンを出す', () => {
    render(
      <>
        <HowToPanel steps={['a']} />
        <HeaderMenuAction label="再読み込み" onSelect={() => {}} />
        {io}
      </>,
    );
    for (const name of ['操作方法', '再読み込み', 'エクスポート', 'インポート']) {
      expect(screen.getByRole('button', { name })).toBeTruthy();
    }
    fireEvent.click(screen.getByRole('button', { name: '操作方法' }));
    expect(screen.getByRole('dialog')).toBeTruthy();
  });
});
