/** 金額（円）と、「1,800万円」のような文字の行き来。 */

const UNITS = { 億: 100_000_000, 万: 10_000 } as const;

/** 空なら null、金額として読めなければ undefined */
export function parseYen(text: string): number | null | undefined {
  const plain = text.normalize('NFKC').replace(/[\s,、¥約]/g, '').replace(/円$/, '');
  if (!text.trim()) return null;
  const match = /^(?:(\d+(?:\.\d+)?)億)?(?:(\d+(?:\.\d+)?)万)?(\d+(?:\.\d+)?)?$/.exec(plain);
  if (!match || !plain) return undefined;
  const [, oku = 0, man = 0, rest = 0] = match;
  return Math.round(Number(oku) * UNITS.億 + Number(man) * UNITS.万 + Number(rest));
}

export function formatYen(yen: number): string {
  if (yen === 0 || yen % UNITS.万 !== 0) return `${yen.toLocaleString('ja-JP')}円`;
  const oku = Math.floor(yen / UNITS.億);
  const man = (yen % UNITS.億) / UNITS.万;
  return `${oku ? `${oku.toLocaleString('ja-JP')}億` : ''}${man ? `${man.toLocaleString('ja-JP')}万` : ''}円`;
}
