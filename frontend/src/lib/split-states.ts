/** 1つの欄にまとめて書いた文章を、いくつかに分ける。 */

export const BULLET = /^\s*(?:[・･•●○◯■□▪◆◇▶*-]|[0-9０-９]+[.．)）、]|[①-⑳])\s*/;

/** 箇条書きの1つずつ。印の無い行は、印のある行の続きとみなす。 */
function linesOf(text: string): string[] {
  const lines = text.split('\n').filter((line) => line.trim());
  if (!lines.some((line) => BULLET.test(line))) return lines.map((line) => line.trim());
  return lines.reduce<string[]>((items, line) => {
    if (BULLET.test(line) || items.length === 0) return [...items, line.replace(BULLET, '').trim()];
    return [...items.slice(0, -1), `${items[items.length - 1]}\n${line.trim()}`];
  }, []);
}

/** 文の1つずつ。かっこの中の「。」では切らない。 */
export const sentencesOf = (text: string): string[] =>
  Array.from(text.matchAll(/(?:[（「『【][^）」』】]*[）」』】]|[^。])+。?/g), ([sentence]) => sentence.trim()).filter(Boolean);

/** 1つの文章を分ける。箇条書きか改行があればそれで、無ければ文ごと。 */
export function splitItems(text: string): string[] {
  const lines = linesOf(text);
  return lines.length > 1 ? lines : lines.flatMap(sentencesOf);
}

export type States = Record<'asis' | 'tobe' | 'gap', string>;

/** 1行の ASIS・TOBE・GAP を、上から順に組にして分ける。分けるものが無ければ null。 */
export function splitStates({ asis, tobe, gap }: States): States[] | null {
  const lines = [asis, tobe, gap].map(linesOf);
  const parts = lines.some((items) => items.length > 1) ? lines : lines.map((items) => items.flatMap(sentencesOf));
  const count = Math.max(...parts.map((items) => items.length));
  if (count < 2) return null;
  return Array.from({ length: count }, (_, i) => ({ asis: parts[0][i] ?? '', tobe: parts[1][i] ?? '', gap: parts[2][i] ?? '' }));
}
