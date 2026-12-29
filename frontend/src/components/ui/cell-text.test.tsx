import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resetCellText } from '@/lib/cell-text';
import { PageTextChoice } from './cell-text';
import { ResizableTable } from './resizable-table';

const LONG = '見積の締めは夜の8時にする。在庫の数もそのときに合わせる';

/** jsdom には大きさが無いので、data-cut の付いた要素だけが切れていることにする */
const size = (key: 'scrollWidth' | 'clientWidth', value: (el: Element) => number) =>
  vi.spyOn(Element.prototype, key, 'get').mockImplementation(function (this: Element) {
    return value(this);
  });
beforeEach(() => {
  localStorage.clear();
  resetCellText();
  vi.useFakeTimers();
  vi.stubGlobal('PointerEvent', MouseEvent);
  size('clientWidth', () => 100);
  size('scrollWidth', (el) => (el.hasAttribute('data-cut') ? 300 : 100));
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const show = (id = 't1') => (
  <ResizableTable tableId={id} aria-label={id}>
    <thead><tr><th>内容</th><th>担当</th><th>メモ</th></tr></thead>
    <tbody>
      <tr>
        <td><p data-cut="" style={{ overflow: 'hidden' }}>{LONG}</p><p>済み</p></td>
        <td>営業</td>
        <td><textarea data-cut="" aria-label="メモ" defaultValue={'1行目\n2行目'} /></td>
      </tr>
    </tbody>
  </ResizableTable>
);
const table = (id = 't1') => screen.getByRole('table', { name: id });
const choice = (name: string) => screen.getByRole('button', { name });
const rest = (el: Element) => {
  fireEvent.pointerOver(el);
  act(() => void vi.advanceTimersByTime(400));
};

describe('表の文字の見せ方', () => {
  it('はじめは折り返して最後まで見せる', () => {
    render(show());
    expect(table()).toHaveAttribute('data-text', 'wrap');
    expect(choice('折り返し')).toHaveAttribute('aria-pressed', 'true');
    expect(choice('1行')).toHaveAttribute('aria-pressed', 'false');
  });

  it('1行を選ぶと、その表だけが変わり、このブラウザが覚える', () => {
    const { unmount } = render(<>{show('t1')}</>);
    fireEvent.click(choice('1行'));
    expect(table()).toHaveAttribute('data-text', 'line');
    expect(localStorage.getItem('tableText:t1')).toBe('line');
    unmount();
    resetCellText();
    render(<>{show('t1')}{show('t2')}</>);
    expect(table('t1')).toHaveAttribute('data-text', 'line');
    expect(table('t2')).toHaveAttribute('data-text', 'wrap');
  });

  it('切れている欄にマウスを乗せると全文が出て、離れると消える', () => {
    render(show());
    rest(screen.getByText(LONG));
    expect(screen.getByRole('tooltip')).toHaveTextContent(LONG);
    fireEvent.pointerLeave(table());
    expect(screen.queryByRole('tooltip')).toBeNull();
  });

  it('書き込む欄は、書いてある文章を改行のまま出す', () => {
    render(show());
    rest(screen.getByRole('textbox', { name: 'メモ' }));
    expect(screen.getByRole('tooltip').textContent).toBe('1行目\n2行目');
  });

  it('全部見えている欄では出さない', () => {
    render(show());
    rest(screen.getByText('営業'));
    expect(screen.queryByRole('tooltip')).toBeNull();
  });

  it('通りすぎただけでは出さず、押したりスクロールしたりすると消える', () => {
    render(show());
    fireEvent.pointerOver(screen.getByText(LONG));
    fireEvent.pointerOver(screen.getByText('営業'));
    act(() => void vi.advanceTimersByTime(400));
    expect(screen.queryByRole('tooltip')).toBeNull();
    rest(screen.getByText(LONG));
    fireEvent.scroll(window);
    expect(screen.queryByRole('tooltip')).toBeNull();
  });
});

describe('ページの上の切り替え', () => {
  it('そのページの表すべてに効く', () => {
    render(<><PageTextChoice />{show('t1')}{show('t2')}</>);
    fireEvent.click(choice('1行'));
    for (const id of ['t1', 't2']) expect(table(id)).toHaveAttribute('data-text', 'line');
    fireEvent.click(choice('折り返し'));
    for (const id of ['t1', 't2']) expect(table(id)).toHaveAttribute('data-text', 'wrap');
  });

  it('1つの表だけ「1行」が残っていて、切り替えの表示と食い違うときは、折り返しにそろえる', () => {
    localStorage.setItem('tableText:t2', 'line');
    render(<><PageTextChoice />{show('t1')}{show('t2')}</>);
    expect(choice('折り返し')).toHaveAttribute('aria-pressed', 'true');
    for (const id of ['t1', 't2']) expect(table(id)).toHaveAttribute('data-text', 'wrap');
  });

  it('どの表も「1行」なら、そのまま1行で出す', () => {
    for (const id of ['t1', 't2']) localStorage.setItem(`tableText:${id}`, 'line');
    render(<><PageTextChoice />{show('t1')}{show('t2')}</>);
    expect(choice('1行')).toHaveAttribute('aria-pressed', 'true');
    expect(table('t2')).toHaveAttribute('data-text', 'line');
  });
});
