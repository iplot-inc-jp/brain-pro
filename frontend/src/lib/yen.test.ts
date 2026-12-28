import { describe, expect, it } from 'vitest';
import { formatYen, parseYen } from './yen';

describe('金額の文字', () => {
  it.each([
    ['1,800万円', 18_000_000],
    ['１８００万', 18_000_000],
    ['1億2,000万円', 120_000_000],
    ['1.5億円', 150_000_000],
    ['¥240,000', 240_000],
    ['0', 0],
    ['約 700 万円', 7_000_000],
  ])('%s を読む', (text, yen) => expect(parseYen(text)).toBe(yen));

  it('空なら null、金額でない文は undefined', () => {
    expect(parseYen('  ')).toBeNull();
    for (const text of ['未定', '100〜200万円', '-5万円', '万円']) expect(parseYen(text)).toBeUndefined();
  });

  it('読みやすい単位で出し、出した文字をもう一度読める', () => {
    for (const [yen, text] of [[18_000_000, '1,800万円'], [120_000_000, '1億2,000万円'], [200_000_000, '2億円'], [1_234_567, '1,234,567円'], [0, '0円']] as const) {
      expect(formatYen(yen)).toBe(text);
      expect(parseYen(text)).toBe(yen);
    }
  });
});
