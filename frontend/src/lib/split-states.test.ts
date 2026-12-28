import { describe, expect, it } from 'vitest';
import { splitItems, splitStates } from './split-states';

const cells = (asis = '', tobe = '', gap = '') => ({ asis, tobe, gap });

describe('1行にまとめて書いた ASIS・TOBE・GAP を、行に分ける', () => {
  it('箇条書きと改行は、上から順に組にする', () => {
    expect(splitStates(cells('・紙で数える\n  月末だけ\n・Excelに写す', '1. 画面で見る\n2. 写さない\n3. 毎日数える', '新しい画面'))).toEqual([
      cells('紙で数える\n月末だけ', '画面で見る', '新しい画面'),
      cells('Excelに写す', '写さない'),
      cells('', '毎日数える'),
    ]);
    expect(splitStates(cells('A\n\nB'))).toEqual([cells('A'), cells('B')]);
  });

  it('箇条書きも改行も無ければ、文ごとに分ける。かっこの中の「。」では切らない', () => {
    expect(splitStates(cells('紙で数える。Excelに写す。', '画面で見る（倉庫でも。）。写さない。'))).toEqual([
      cells('紙で数える。', '画面で見る（倉庫でも。）。'),
      cells('Excelに写す。', '写さない。'),
    ]);
  });

  it('どれかに箇条書きがあれば、ほかの文章は切らずに1つとみなす', () => {
    expect(splitStates(cells('・A\n・B', '一つ目の文。二つ目の文。'))).toEqual([cells('A', '一つ目の文。二つ目の文。'), cells('B')]);
  });

  it('1つしかなければ分けない', () => {
    expect(splitStates(cells('・1つだけ', '1つ。'))).toBeNull();
    expect(splitStates(cells())).toBeNull();
  });

  it('1つの文章だけも分けられる', () => {
    expect(splitItems('・調達\n・在庫')).toEqual(['調達', '在庫']);
    expect(splitItems('調達を対象にする。在庫も含む。')).toEqual(['調達を対象にする。', '在庫も含む。']);
    expect(splitItems('  ')).toEqual([]);
  });
});
