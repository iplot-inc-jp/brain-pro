import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { HowToPanel } from './how-to-panel';
import { ManualButton } from './manual-dialog';
import { HeaderMenuAction } from './header-menu';
import { PageHeader } from './page-header';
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
    for (const name of ['操作方法', 'マニュアルを見る', '共有', 'エクスポート', 'インポート']) {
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
    expect(screen.getByRole('menuitem', { name: 'マニュアルを見る' })).toBeTruthy();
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
