/**
 * 時期（いつからいつまで）。画面では文字で持ち、日付として読めるものだけ、そろえた形にする。
 *   月  2026/04　2026/04〜2026/06　2026/04〜（開始だけ）　〜2026/06（終了だけ）
 *   日  2026/04/01　2026/04/01〜2026/04/30
 * 「稼働の3か月後」のような文は、そのまま残す。
 */
export type PeriodUnit = 'month' | 'day';
/** from と to は、そろえた形（2026/04 か 2026/04/01）。決まっていない側は ''、時点なら同じ値 */
export interface Period {
  unit: PeriodUnit;
  from: string;
  to: string;
}

const two = (n: number) => String(n).padStart(2, '0');
export const monthPoint = (year: number, month: number) => `${year}/${two(month)}`;
export const lastDay = (year: number, month: number) => new Date(year, month, 0).getDate();

/** 片側を読む。年や月が無いときは、開始の側（base）から補う */
function readPoint(text: string, base?: string): string | null {
  const [baseYear, baseMonth] = (base ?? '').split('/').map(Number);
  const full = /^(\d{4})[年/.-](\d{1,2})(?:月|(?:[月/.-](\d{1,2})日?))?末?$/.exec(text);
  const short = !full && base ? /^(\d{1,2})(?:月|(?:[月/.-](\d{1,2})日?))末?$/.exec(text) : null;
  if (!full && !short) return null;
  const month = Number(full ? full[2] : short![1]);
  const day = full ? full[3] : short![2];
  // 11月〜2月 のように、月が戻るときは翌年
  const year = full ? Number(full[1]) : baseYear + (month < baseMonth ? 1 : 0);
  if (month < 1 || month > 12) return null;
  if (day === undefined) return monthPoint(year, month);
  return Number(day) >= 1 && Number(day) <= lastDay(year, month) ? `${monthPoint(year, month)}/${two(Number(day))}` : null;
}

const unitOf = (point: string): PeriodUnit => (point.length > 7 ? 'day' : 'month');

/** 日付として読めなければ null */
export function parsePeriod(text: string): Period | null {
  const plain = text.normalize('NFKC').replace(/\s+/g, '').replace(/[〜~–]/g, '~');
  const [head, tail, ...rest] = plain
    .replace(/から|以降$/, '~')
    .replace(/^(.+)まで$/, (_, point: string) => (point.includes('~') ? point : `~${point}`))
    .split('~');
  if (rest.length > 0 || (!head && !tail)) return null;
  const from = head ? readPoint(head) : '';
  if (from === null) return null;
  if (tail === undefined) return { unit: unitOf(from), from, to: from };
  const to = tail ? readPoint(tail, from) : '';
  if (to === null) return null;
  if (from && to && (unitOf(from) !== unitOf(to) || from > to)) return null;
  return { unit: unitOf(from || to), from, to };
}

export const formatPeriod = ({ from, to }: Period): string => (from === to ? from : `${from}〜${to}`);

/** そろえた形の文字。日付として読めない文は、そのまま */
export function periodText(text: string): string {
  const period = parsePeriod(text);
  return period ? formatPeriod(period) : text.trim();
}

/** カレンダーで1つ選ぶ。start は、1回目に選んだ所（無ければ、これが1回目） */
export function choosePoint(start: string | null, unit: PeriodUnit, point: string): Period {
  const [from, to] = [start ?? point, point].sort();
  return { unit, from, to };
}

/** 単位を変える。月から日へは、月初から月末までにする */
export function toUnit({ unit, from, to }: Period, next: PeriodUnit): Period {
  if (unit === next) return { unit, from, to };
  if (next === 'month') return { unit: next, from: from.slice(0, 7), to: to.slice(0, 7) };
  const [year, month] = to.split('/').map(Number);
  return { unit: next, from: from && `${from}/01`, to: to && `${to}/${two(lastDay(year, month))}` };
}
