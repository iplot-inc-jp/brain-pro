import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { ReadOnlyProvider } from '@/components/read-only-context';
import { CanvasPage, CanvasToolbar } from './canvas-page';
import { HeaderMenuAction } from './header-menu';
import { HowToPanel } from './how-to-panel';

describe('CanvasPage', () => {
  it('図のツールバーを、題名と同じ帯に出す', () => {
    render(
      <CanvasPage title="受注の流れ" backHref="/flows" backLabel="フロー一覧" tabs={<button>個別定義</button>}>
        <div data-testid="canvas">
          <CanvasToolbar>
            <button>整形</button>
          </CanvasToolbar>
        </div>
      </CanvasPage>,
    );
    const bar = screen.getByRole('banner');
    expect(within(bar).getByRole('heading', { name: '受注の流れ' })).toBeTruthy();
    expect(within(bar).getByRole('link', { name: 'フロー一覧' })).toBeTruthy();
    expect(within(bar).getByRole('button', { name: '個別定義' })).toBeTruthy();
    expect(within(bar).getByRole('button', { name: '整形' })).toBeTruthy();
    expect(within(screen.getByTestId('canvas')).queryByRole('button', { name: '整形' })).toBeNull();
  });

  it('全画面のあいだは、帯が隠れるのでツールバーを図の側に出す', () => {
    render(
      <CanvasPage title="受注の流れ">
        <div data-testid="canvas">
          <CanvasToolbar inline>
            <button>整形</button>
          </CanvasToolbar>
        </div>
      </CanvasPage>,
    );
    expect(within(screen.getByTestId('canvas')).getByRole('button', { name: '整形' })).toBeTruthy();
  });

  it('図を隠しているあいだ（ほかのタブ）は、図のツールバーも隠す', () => {
    render(
      <CanvasPage title="受注の流れ" hideToolbar>
        <CanvasToolbar>
          <button>整形</button>
        </CanvasToolbar>
      </CanvasPage>,
    );
    expect(screen.getByText('整形').closest('.hidden')).toBeTruthy();
  });

  it('図の中の操作も帯のメニューに入る。図の中の使い方ボタンは、その場に残る', async () => {
    render(
      <CanvasPage title="受注の流れ">
        <HeaderMenuAction label="画像で保存（PNG）" onSelect={() => {}} />
        <HowToPanel steps={['a']} />
      </CanvasPage>,
    );
    expect(screen.getByRole('button', { name: '操作方法' })).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'その他の操作' }));
    expect(await screen.findByRole('menuitem', { name: '画像で保存（PNG）' })).toBeTruthy();
  });

  it('編集できない人には、帯に「閲覧専用」と出す', () => {
    render(
      <ReadOnlyProvider value={{ canEdit: false, level: 'VIEW', loading: false }}>
        <CanvasPage title="受注の流れ">図</CanvasPage>
      </ReadOnlyProvider>,
    );
    expect(screen.getByText('閲覧専用')).toBeTruthy();
  });

  it('枠の外（共有ページなど）では、ツールバーをその場に出す', () => {
    render(
      <CanvasToolbar>
        <button>整形</button>
      </CanvasToolbar>,
    );
    expect(screen.getByRole('button', { name: '整形' })).toBeTruthy();
  });
});
