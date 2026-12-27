/**
 * 「整形」で工程が動いたときに、付箋・コメント・アイコン・囲みを一緒に動かす計算。
 * React に依存しない純粋関数。
 */

export interface Rect {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface NoteRect extends Rect {
  /** 囲み（SCOPE）。中の工程が全部入るように、位置と大きさの両方を合わせる。 */
  scope?: boolean;
}

export interface NotePatch {
  id: string;
  positionX: number;
  positionY: number;
  width?: number;
  height?: number;
}

/** 付箋・コメント・アイコン・囲みを図に描く大きさ（保存した大きさが無ければ、種類ごとの標準）。 */
export function annotationSizeOf(a: { kind: string; width?: number | null; height?: number | null }): {
  w: number;
  h: number;
} {
  const [w, h] = a.kind === 'ICON' ? [40, 40] : a.kind === 'SCOPE' ? [320, 200] : [200, 96];
  return { w: a.width && a.width > 0 ? a.width : w, h: a.height && a.height > 0 ? a.height : h };
}

export interface Point {
  x: number;
  y: number;
}

const SCOPE_MIN_PAD = 12;

const center = (r: Rect): Point => ({ x: r.x + r.width / 2, y: r.y + r.height / 2 });

/** 2 つの四角のすき間（重なっていれば 0）。 */
const gap = (a: Rect, b: Rect): number =>
  Math.hypot(
    Math.max(0, a.x - (b.x + b.width), b.x - (a.x + a.width)),
    Math.max(0, a.y - (b.y + b.height), b.y - (a.y + a.height)),
  );

const bounds = (rects: Rect[]) => ({
  left: Math.min(...rects.map((r) => r.x)),
  top: Math.min(...rects.map((r) => r.y)),
  right: Math.max(...rects.map((r) => r.x + r.width)),
  bottom: Math.max(...rects.map((r) => r.y + r.height)),
});

/**
 * 工程が before から after（左上座標）へ動いたとき、注釈の移動先を返す。
 * 付箋などは一番近い工程と同じだけ動かし、囲みは中に入っていた工程に合わせ直す。
 * 動かない注釈は返さない。
 */
export function notesFollowingNodes(
  notes: NoteRect[],
  before: Rect[],
  after: ReadonlyMap<string, Point>,
): NotePatch[] {
  const nodes = before.filter((n) => after.has(n.id));
  if (nodes.length === 0) return [];
  const moved = (n: Rect): Rect => ({ ...n, ...after.get(n.id)! });
  const out: NotePatch[] = [];

  for (const note of notes) {
    if (note.scope) {
      const members = nodes.filter((n) => {
        const c = center(n);
        return c.x >= note.x && c.x <= note.x + note.width && c.y >= note.y && c.y <= note.y + note.height;
      });
      if (members.length > 0) {
        const o = bounds(members);
        const n = bounds(members.map(moved));
        if (o.left === n.left && o.top === n.top && o.right === n.right && o.bottom === n.bottom) continue;
        const left = n.left - Math.max(SCOPE_MIN_PAD, o.left - note.x);
        const top = n.top - Math.max(SCOPE_MIN_PAD, o.top - note.y);
        out.push({
          id: note.id,
          positionX: Math.round(left),
          positionY: Math.round(top),
          width: Math.round(n.right + Math.max(SCOPE_MIN_PAD, note.x + note.width - o.right) - left),
          height: Math.round(n.bottom + Math.max(SCOPE_MIN_PAD, note.y + note.height - o.bottom) - top),
        });
        continue;
      }
    }
    const c = center(note);
    const far = (n: Rect) => Math.hypot(center(n).x - c.x, center(n).y - c.y);
    const nearest = nodes.reduce((best, n) => {
      const d = gap(note, n) - gap(note, best);
      return d < 0 || (d === 0 && far(n) < far(best)) ? n : best;
    });
    const to = after.get(nearest.id)!;
    const dx = to.x - nearest.x;
    const dy = to.y - nearest.y;
    if (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5) continue;
    out.push({ id: note.id, positionX: Math.round(note.x + dx), positionY: Math.round(note.y + dy) });
  }
  return out;
}

const overlaps = (a: Rect, b: Rect) =>
  a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

/**
 * 注釈が工程に重なるときに、一番短い動きで工程の外へ出した左上座標を返す。
 * 重なっていなければそのままの座標。
 */
export function clearOfNodes(note: Rect, nodes: Rect[], margin = 10): Point {
  let cur = note;
  for (let i = 0; i < 4; i++) {
    const hit = nodes.find((n) => overlaps(cur, n));
    if (!hit) break;
    const moves = [
      { x: hit.x + hit.width + margin, y: cur.y },
      { x: hit.x - cur.width - margin, y: cur.y },
      { x: cur.x, y: hit.y + hit.height + margin },
      { x: cur.x, y: hit.y - cur.height - margin },
    ].sort((a, b) => Math.hypot(a.x - cur.x, a.y - cur.y) - Math.hypot(b.x - cur.x, b.y - cur.y));
    // 逃げた先でまた別の工程に重なる向きは、ほかに空きがあれば選ばない
    const to = moves.find((m) => !nodes.some((n) => overlaps({ ...cur, ...m }, n))) ?? moves[0];
    cur = { ...cur, ...to };
  }
  return { x: cur.x, y: cur.y };
}

/** 注釈がどれかの工程に重なっているか。 */
export const isOnNode = (note: Rect, nodes: Rect[]): boolean => nodes.some((n) => overlaps(note, n));
