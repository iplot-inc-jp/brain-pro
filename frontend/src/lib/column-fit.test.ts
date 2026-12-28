import { describe, expect, it } from 'vitest';
import { dragWidths, fillWidths } from './column-fit';

describe('表の右に空白を作らない', () => {
  it('列の合計が枠より狭いときは、いちばん広い列に余りを足す', () => {
    expect(fillWidths([100, 300, 80], 1000)).toEqual([100, 820, 80]);
  });
  it('枠より広いとき・枠の幅が分からないときは、そのまま', () => {
    expect(fillWidths([100, 300], 400)).toEqual([100, 300]);
    expect(fillWidths([100, 300], 0)).toEqual([100, 300]);
    expect(fillWidths([], 500)).toEqual([]);
  });
});

describe('境目を動かしたあとの幅', () => {
  it('広げると、表が横へ伸びる', () => {
    expect(dragWidths([100, 300, 100], 0, 160, 500)).toEqual([160, 300, 100]);
  });
  it('狭めた分は、右どなりの列が受け取る（境目はマウスの位置のまま、右の端は動かない）', () => {
    expect(dragWidths([200, 200, 100], 0, 150, 500)).toEqual([150, 250, 100]);
  });
  it('枠からはみ出している分だけは、狭めると表が短くなる', () => {
    expect(dragWidths([200, 300, 100], 0, 50, 500)).toEqual([50, 350, 100]);
  });
  it('右の端の列は、枠より内側まで狭めない', () => {
    expect(dragWidths([200, 200, 100], 2, 60, 500)).toEqual([200, 200, 100]);
    expect(dragWidths([200, 200, 200], 2, 60, 500)).toEqual([200, 200, 100]);
  });
  it('枠の幅が分からないときは、その列だけを変える', () => {
    expect(dragWidths([200, 200], 0, 50, 0)).toEqual([50, 200]);
  });
});
