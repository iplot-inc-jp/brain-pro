import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { dragColumn } from './column-drag';

// jsdom には大きさが無いので、幅400pxの枠の中に、横へ長い表があることにする。
let frames: FrameRequestCallback[] = [];
let box: HTMLDivElement;
let table: HTMLTableElement;
let widths: number[];
const last = () => widths[widths.length - 1];
const frame = () => frames.splice(0).forEach((run) => run(0));
const point = (type: string, clientX: number) => window.dispatchEvent(new MouseEvent(type, { clientX }));

beforeEach(() => {
  frames = [];
  widths = [];
  vi.stubGlobal('requestAnimationFrame', (run: FrameRequestCallback) => frames.push(run));
  vi.stubGlobal('cancelAnimationFrame', () => (frames = []));
  box = document.createElement('div');
  box.style.overflowX = 'auto';
  box.getBoundingClientRect = () => ({ left: 0, right: 400 }) as DOMRect;
  table = document.createElement('table');
  box.append(table);
  document.body.append(box);
});
afterEach(() => {
  box.remove();
  vi.unstubAllGlobals();
});
const start = (startX: number, onEnd = vi.fn()) => {
  dragColumn({ within: table, startX, from: 100, min: 48, onWidth: (width) => widths.push(width), onEnd });
  return onEnd;
};

describe('列の境目のドラッグ', () => {
  it('動かした分だけ幅が変わり、離すと最後の幅を伝える', () => {
    const onEnd = start(200);
    point('pointermove', 230);
    expect(last()).toBe(130);
    point('pointerup', 230);
    expect(onEnd).toHaveBeenCalledWith(130);
    point('pointermove', 300);
    expect(last()).toBe(130);
  });

  it('つかんだまま横へスクロールすると、その分も幅に足す', () => {
    start(200);
    point('pointermove', 230);
    box.scrollLeft = 50;
    box.dispatchEvent(new Event('scroll'));
    expect(last()).toBe(180);
  });

  it('右端まで引くと、表が横へ流れながら、離すまで広がり続ける', () => {
    start(200);
    point('pointermove', 398);
    const reached = last();
    frame();
    frame();
    expect(last()).toBeGreaterThan(reached);
    expect(box.scrollLeft).toBe(last() - reached);
    point('pointerup', 398);
    const final = last();
    frame();
    expect(last()).toBe(final);
  });

  it('右端の近くをつかんだだけでは、広がらない', () => {
    start(395);
    frame();
    expect(widths).toEqual([]);
  });

  it('狭めて表が短くなり、スクロールの位置が詰まっても、狭まり続けない', () => {
    box.scrollLeft = 300;
    dragColumn({
      within: table, startX: 200, from: 100, min: 48, onEnd: () => {},
      onWidth: (width) => {
        widths.push(width);
        box.scrollLeft = 270; // 表が30px短くなり、ブラウザが位置を詰めた
      },
    });
    point('pointermove', 170);
    box.dispatchEvent(new Event('scroll'));
    expect(last()).toBe(70);
  });
});
