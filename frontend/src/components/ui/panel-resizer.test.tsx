import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { PanelResizer } from './panel-resizer';

const width = () => screen.getByTestId('panel').style.getPropertyValue('--panel-w');
const setup = () => render(<aside data-testid="panel"><PanelResizer /></aside>);
const handle = () => screen.getByRole('separator', { name: 'パネルの幅' });
beforeEach(() => { localStorage.clear(); window.innerWidth = 1440; });
afterEach(cleanup);

describe('右の編集パネルの幅', () => {
  it('左端をつかんで広げられ、次に開いた時も同じ幅になる', () => {
    setup();
    expect(width()).toBe('320px');
    fireEvent.pointerDown(handle(), { clientX: 1000, button: 0 });
    fireEvent.pointerMove(window, { clientX: 880 });
    fireEvent.pointerUp(window);
    fireEvent.pointerMove(window, { clientX: 500 });
    expect(width()).toBe('440px');
    cleanup();
    setup();
    expect(width()).toBe('440px');
  });

  it('狭すぎ・広すぎにはならない。矢印キーでも変わり、ダブルクリックで元に戻る', () => {
    setup();
    fireEvent.pointerDown(handle(), { clientX: 1000, button: 0 });
    fireEvent.pointerMove(window, { clientX: -900 });
    fireEvent.pointerUp(window);
    expect(width()).toBe('648px'); // 画面の45%まで（図を残す）
    fireEvent.doubleClick(handle());
    expect(width()).toBe('320px');
    fireEvent.keyDown(handle(), { key: 'ArrowLeft' });
    expect(width()).toBe('344px');
    for (let i = 0; i < 9; i++) fireEvent.keyDown(handle(), { key: 'ArrowRight' });
    expect(width()).toBe('280px');
  });
});
