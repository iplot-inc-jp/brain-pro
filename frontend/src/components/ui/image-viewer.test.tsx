import { useState } from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ImageViewer, type ViewerImage } from './image-viewer';

const images: ViewerImage[] = [
  { id: 'a', url: 'https://blob/a.png', title: '一覧', group: '/orders' },
  { id: 'b', url: 'https://blob/b.png', title: '空のとき', group: '/orders' },
  { id: 'c', url: 'https://blob/c.png', title: '登録', group: '/orders/new' },
];

function Host({ onClose = () => {}, list = images }: { onClose?: () => void; list?: ViewerImage[] }) {
  const [index, setIndex] = useState(0);
  return <ImageViewer images={list} index={index} onIndexChange={setIndex} onClose={onClose} />;
}
const shown = () => screen.getByRole('img').getAttribute('src');

afterEach(() => vi.restoreAllMocks());

describe('ImageViewer（全画面の画像）', () => {
  it('← → とボタンで、同じ URL の画像から別の URL の画像へ続けて送れる', () => {
    render(<Host />);
    expect(shown()).toBe('https://blob/a.png');
    expect(screen.getByText('/orders')).toBeTruthy();
    fireEvent.keyDown(window, { key: 'ArrowRight' });
    expect(shown()).toBe('https://blob/b.png');
    fireEvent.click(screen.getByRole('button', { name: '次の画像' }));
    expect(shown()).toBe('https://blob/c.png');
    expect(screen.getByText('/orders/new')).toBeTruthy();
    expect(screen.getByText('3 / 3')).toBeTruthy();
    fireEvent.keyDown(window, { key: 'ArrowRight' });
    expect(shown()).toBe('https://blob/a.png');
    fireEvent.keyDown(window, { key: 'ArrowLeft' });
    expect(shown()).toBe('https://blob/c.png');
  });

  it('Esc は画像だけを閉じ、後ろの画面のキー操作には渡さない', () => {
    const onClose = vi.fn();
    const behind = vi.fn();
    window.addEventListener('keydown', behind);
    render(<Host onClose={onClose} />);
    fireEvent.keyDown(document.body, { key: 'Escape' });
    fireEvent.keyDown(document.body, { key: 'Delete' });
    window.removeEventListener('keydown', behind);
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(behind).not.toHaveBeenCalled();
  });

  it('全体と原寸を切り替えられる', () => {
    render(<Host />);
    expect(screen.getByRole('img').className).toContain('max-h-full');
    fireEvent.click(screen.getByRole('button', { name: '原寸で表示' }));
    expect(screen.getByRole('img').className).toContain('max-w-none');
    fireEvent.click(screen.getByRole('button', { name: '全体を表示' }));
    expect(screen.getByRole('img').className).toContain('max-h-full');
  });

  it('後ろの図のクリックとしては扱わない。余白を押すと閉じる', () => {
    const onClose = vi.fn();
    const behind = vi.fn();
    render(
      <div onClick={behind}>
        <Host onClose={onClose} />
      </div>,
    );
    fireEvent.click(screen.getByRole('img'));
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('dialog'));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(behind).not.toHaveBeenCalled();
  });

  it('1枚だけなら前後のボタンを出さない', () => {
    render(<Host list={images.slice(0, 1)} />);
    expect(screen.queryByRole('button', { name: '次の画像' })).toBeNull();
  });
});
