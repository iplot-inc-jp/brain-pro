import { describe, expect, it } from 'vitest';
import { choosePoint, formatPeriod, parsePeriod, periodText, toUnit } from './period';

describe('時期の文字', () => {
  it.each([
    ['2026/04', { unit: 'month', from: '2026/04', to: '2026/04' }],
    ['2026年4月', { unit: 'month', from: '2026/04', to: '2026/04' }],
    ['2026/04〜2026/06', { unit: 'month', from: '2026/04', to: '2026/06' }],
    ['２０２６年４月～６月', { unit: 'month', from: '2026/04', to: '2026/06' }],
    ['2026-04-01 ~ 2026-04-30', { unit: 'day', from: '2026/04/01', to: '2026/04/30' }],
    ['2026/4/1〜4/30', { unit: 'day', from: '2026/04/01', to: '2026/04/30' }],
    ['2026年11月〜2月', { unit: 'month', from: '2026/11', to: '2027/02' }],
    ['2026年4月から6月まで', { unit: 'month', from: '2026/04', to: '2026/06' }],
    ['2026年4月から', { unit: 'month', from: '2026/04', to: '' }],
    ['〜2027/03', { unit: 'month', from: '', to: '2027/03' }],
    ['2027年3月末まで', { unit: 'month', from: '', to: '2027/03' }],
  ])('%s を読む', (text, period) => {
    expect(parsePeriod(text)).toEqual(period);
  });

  it.each(['', '稼働の3か月後', '稼働から3か月', '2026/13', '2026/02/30', '4月', '2026/06〜2026/04', '2026年度', '2026/04〜2026/04/30'])('「%s」は、日付として読まない', (text) => {
    expect(parsePeriod(text)).toBeNull();
  });

  it('そろえた形にする。読めない文は、そのまま残す', () => {
    expect(periodText('2026年4月〜6月')).toBe('2026/04〜2026/06');
    expect(periodText('2026年4月から')).toBe('2026/04〜');
    expect(periodText('2027年3月まで')).toBe('〜2027/03');
    expect(periodText(' 稼働の3か月後 ')).toBe('稼働の3か月後');
    expect(formatPeriod({ unit: 'day', from: '2026/04/01', to: '2026/04/01' })).toBe('2026/04/01');
  });
});

describe('カレンダーでの選び方', () => {
  it('1回目で時点、2回目で期間になる。順番は、あとから直す', () => {
    const one = choosePoint(null, 'month', '2026/06');
    expect(one).toEqual({ unit: 'month', from: '2026/06', to: '2026/06' });
    expect(choosePoint('2026/06', 'month', '2026/04')).toEqual({ unit: 'month', from: '2026/04', to: '2026/06' });
  });

  it('月と日を切り替えると、同じ範囲を指す', () => {
    expect(toUnit({ unit: 'month', from: '2026/02', to: '2026/06' }, 'day')).toEqual({ unit: 'day', from: '2026/02/01', to: '2026/06/30' });
    expect(toUnit({ unit: 'day', from: '2026/04/10', to: '' }, 'month')).toEqual({ unit: 'month', from: '2026/04', to: '' });
  });
});
