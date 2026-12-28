/** 一度に返す大きさ。Vercel の関数が返せる大きさ（約4.5MB）に収める */
const CHUNK = 4 * 1024 * 1024;

/**
 * Range の指定を、1区間・4MB までに整える（動画の頭出しなど。続きはブラウザが取りに来る）。
 * 指定なし・複数区間・読めない指定は undefined（全体を返す）。
 */
export function cleanRange(header: string | undefined): string | undefined {
  const match = /^bytes=(\d*)-(\d*)$/.exec(header?.trim() ?? '');
  if (!match || (!match[1] && !match[2])) return undefined;
  if (!match[1]) return Number(match[2]) > 0 ? `bytes=-${Math.min(Number(match[2]), CHUNK)}` : undefined;
  const start = Number(match[1]);
  const end = match[2] ? Number(match[2]) : Infinity;
  return end < start ? undefined : `bytes=${start}-${Math.min(end, start + CHUNK - 1)}`;
}

/** cleanRange で整えた指定を、大きさの分かっているファイルに当てはめる。 */
export function fitRange(
  range: string | undefined,
  size: number,
): { start: number; end: number } | 'bad-range' | null {
  const match = /^bytes=(\d*)-(\d*)$/.exec(range ?? '');
  if (!match) return null;
  if (!match[1]) return size === 0 ? 'bad-range' : { start: Math.max(0, size - Number(match[2])), end: size - 1 };
  const start = Number(match[1]);
  return start >= size ? 'bad-range' : { start, end: Math.min(Number(match[2]), size - 1) };
}
