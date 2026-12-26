import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ZoomBar } from './ZoomBar';
import { nextZoom, zoomAt } from './view-zoom';

const setup = (zoom = 0.47) => {
  const onZoom = vi.fn(), onFit = vi.fn(), toggle = vi.fn();
  render(<ZoomBar zoom={zoom} onZoom={onZoom} onFit={onFit} fullScreen={{ on: false, toggle }} />);
  return { onZoom, onFit, toggle };
};
// jsdom は大きさを持たないので、見えている図として扱わせる
vi.spyOn(Element.prototype, 'getClientRects').mockReturnValue([{}] as unknown as DOMRectList);
afterEach(cleanup);

describe('図の拡大・縮小', () => {
  it('きりのよい倍率へ1段ずつ動く。端では止まる', () => {
    expect(nextZoom(0.47, 1)).toBe(0.5);
    expect(nextZoom(0.5, 1)).toBe(0.67);
    expect(nextZoom(0.5, -1)).toBe(0.33);
    expect(nextZoom(3, 1)).toBe(3);
    expect(nextZoom(0.05, -1)).toBe(0.05);
  });

  it('指した所を動かさずに拡大する', () => {
    const v = zoomAt({ x: 10, y: 20, k: 1 }, 2, 110, 220);
    expect(v).toEqual({ x: -90, y: -180, k: 2 });
  });

  it('拡大・縮小・全体表示・全画面のボタンと、いまの倍率を出す', async () => {
    const f = setup();
    await userEvent.click(screen.getByRole('button', { name: '拡大' }));
    expect(f.onZoom).toHaveBeenLastCalledWith(0.5);
    await userEvent.click(screen.getByRole('button', { name: '縮小' }));
    expect(f.onZoom).toHaveBeenLastCalledWith(0.33);
    await userEvent.click(screen.getByRole('button', { name: '全体表示' }));
    expect(f.onFit).toHaveBeenCalledTimes(1);
    await userEvent.click(screen.getByRole('button', { name: '全画面' }));
    expect(f.toggle).toHaveBeenCalledTimes(1);
    await userEvent.click(screen.getByRole('button', { name: '倍率 47%' }));
    await userEvent.click(screen.getByRole('menuitem', { name: '150%' }));
    expect(f.onZoom).toHaveBeenLastCalledWith(1.5);
  });

  it('キーでも動く。文字を入れている間や、ほかの操作のキーとの組み合わせでは動かない', () => {
    const f = setup(1);
    fireEvent.keyDown(document.body, { key: '+' });
    expect(f.onZoom).toHaveBeenLastCalledWith(1.25);
    fireEvent.keyDown(document.body, { key: '-' });
    expect(f.onZoom).toHaveBeenLastCalledWith(0.75);
    fireEvent.keyDown(document.body, { key: '0' });
    expect(f.onFit).toHaveBeenCalledTimes(1);
    fireEvent.keyDown(document.body, { key: 'f' });
    expect(f.toggle).toHaveBeenCalledTimes(1);
    f.onZoom.mockClear();
    fireEvent.keyDown(document.body, { key: '-', metaKey: true });
    const input = document.body.appendChild(document.createElement('input'));
    fireEvent.keyDown(input, { key: '-' });
    expect(f.onZoom).not.toHaveBeenCalled();
    input.remove();
  });

  it('全画面を出せない図では、そのボタンを出さない', () => {
    render(<ZoomBar zoom={1} onZoom={() => {}} onFit={() => {}} />);
    expect(screen.queryByRole('button', { name: '全画面' })).toBeNull();
  });
});
