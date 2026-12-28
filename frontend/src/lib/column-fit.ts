/** 表の右に空白を作らないための、列の幅の計算。available は表を入れている枠の幅（分からなければ 0）。 */

const sum = (widths: readonly number[]) => widths.reduce((total, width) => total + width, 0);

/** 合計が枠より狭いとき、余りをいちばん広い列に足す。 */
export function fillWidths(widths: readonly number[], available: number): number[] {
  const rest = Math.floor(available) - sum(widths);
  const widest = widths.indexOf(Math.max(...widths));
  return widths.map((width, i) => (rest > 0 && i === widest ? width + rest : width));
}

/**
 * at の列を width にしたあとの、全部の列の幅。
 * 表が枠より狭くなるときは、足りない分を右どなりの列が受け取る。境目はマウスの位置のままで、右の端は動かない。
 */
export function dragWidths(start: readonly number[], at: number, width: number, available: number): number[] {
  const next = start.map((now, i) => (i === at ? width : now));
  const rest = Math.floor(available) - sum(next);
  if (rest > 0) next[Math.min(at + 1, next.length - 1)] += rest;
  return next;
}
