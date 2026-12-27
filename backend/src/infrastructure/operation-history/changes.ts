/**
 * 図の操作履歴の中心部分（DB に触れない）。
 * 操作の前後の行を比べて違いだけを残し、その違いから「戻す」「やり直す」ための書き込みを組み立てる。
 */
export type Row = { id: string } & Record<string, unknown>;
/** Prisma のモデル名（camelCase）→ その図に属する行 */
export type Snapshot = Record<string, Row[]>;

export interface RowChange {
  model: string;
  id: string;
  /** 前の値。行ができた操作では null、値を変えた操作では変わった項目だけ */
  before: Record<string, unknown> | null;
  /** 後の値。行が消えた操作では null、値を変えた操作では変わった項目だけ */
  after: Record<string, unknown> | null;
  /** 本人が直した行ではなく、マスタの名前を変えたのに合わせて変わった行 */
  followed?: true;
}

export type Direction = 'undo' | 'redo';

export interface RestorePlan {
  create: { model: string; id: string; data: Record<string, unknown> }[];
  update: { model: string; id: string; data: Record<string, unknown> }[];
  remove: { model: string; id: string }[];
  /** そのあと別の操作で変わっていたため、触らずに残した項目の数 */
  kept: number;
}

const IGNORED = new Set(['updatedAt']);

function same(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const left = a as Record<string, unknown>;
  const right = b as Record<string, unknown>;
  const keys = Object.keys(left);
  return keys.length === Object.keys(right).length && keys.every((key) => key in right && same(left[key], right[key]));
}

export function diffSnapshots(before: Snapshot, after: Snapshot): RowChange[] {
  const changes: RowChange[] = [];
  for (const model of Array.from(new Set([...Object.keys(before), ...Object.keys(after)]))) {
    const now = new Map((after[model] ?? []).map((row) => [row.id, row]));
    const seen = new Set<string>();
    for (const row of before[model] ?? []) {
      seen.add(row.id);
      const next = now.get(row.id);
      if (!next) {
        changes.push({ model, id: row.id, before: row, after: null });
        continue;
      }
      const keys = Object.keys({ ...row, ...next }).filter((key) => !IGNORED.has(key) && !same(row[key], next[key]));
      if (keys.length === 0) continue;
      const pick = (from: Row) => Object.fromEntries(keys.map((key) => [key, from[key] ?? null]));
      changes.push({ model, id: row.id, before: pick(row), after: pick(next) });
    }
    for (const row of after[model] ?? []) {
      if (!seen.has(row.id)) changes.push({ model, id: row.id, before: null, after: row });
    }
  }
  return changes;
}

export function planRestore(changes: RowChange[], current: Snapshot, direction: Direction): RestorePlan {
  const plan: RestorePlan = { create: [], update: [], remove: [], kept: 0 };
  const rows = new Map<string, Row>();
  for (const [model, list] of Object.entries(current)) for (const row of list) rows.set(`${model}:${row.id}`, row);

  for (const { model, id, before, after } of changes) {
    const [from, to] = direction === 'undo' ? [after, before] : [before, after];
    const row = rows.get(`${model}:${id}`);
    if (to === null) {
      if (row) plan.remove.push({ model, id });
    } else if (from === null) {
      if (!row) plan.create.push({ model, id, data: to });
    } else if (row) {
      const data: Record<string, unknown> = {};
      for (const key of Object.keys(to)) {
        if (same(row[key] ?? null, from[key])) data[key] = to[key];
        else if (!same(row[key] ?? null, to[key])) plan.kept += 1;
      }
      if (Object.keys(data).length > 0) plan.update.push({ model, id, data });
    }
  }
  return plan;
}

/** 1つの操作が何回かに分けて送られたとき、最初の前と最後の後だけを残して1つにまとめる。 */
export function mergeChanges(earlier: RowChange[], later: RowChange[]): RowChange[] {
  const merged = new Map<string, RowChange>();
  for (const change of earlier) merged.set(`${change.model}:${change.id}`, change);
  for (const next of later) {
    const key = `${next.model}:${next.id}`;
    const prev = merged.get(key);
    merged.set(key, prev ? mergeOne(prev, next) : next);
  }
  return Array.from(merged.values()).flatMap(withoutUnchanged);
}

function mergeOne(prev: RowChange, next: RowChange): RowChange {
  const row = { model: prev.model, id: prev.id, ...(prev.followed && next.followed ? { followed: true as const } : {}) };
  if (prev.before === null) return { ...row, before: null, after: next.after && { ...prev.after, ...next.after } };
  if (next.after === null) return { ...row, before: { ...next.before, ...prev.before }, after: null };
  if (prev.after === null) return { ...row, before: prev.before, after: next.after };
  return { ...row, before: { ...next.before, ...prev.before }, after: { ...prev.after, ...next.after } };
}

function withoutUnchanged(change: RowChange): RowChange[] {
  const { before, after } = change;
  if (before === null || after === null) return before === after ? [] : [change];
  const keys = Object.keys(after).filter((key) => !IGNORED.has(key) && !same(before[key] ?? null, after[key] ?? null));
  if (keys.length === 0) return [];
  const pick = (from: Record<string, unknown>) => Object.fromEntries(keys.map((key) => [key, from[key] ?? null]));
  return [{ ...change, before: pick(before), after: pick(after) }];
}

const TYPED_MIN = 6;

/** 同じ欄の文章を、少し書いては自動保存している途中か。1文字ごとの操作に分けないため */
export function isTyping(before: RowChange[], now: RowChange[]): boolean {
  const [earlier, later] = [before, now].map((changes) => changes.filter((change) => !change.followed));
  if (earlier.length !== 1 || later.length !== 1) return false;
  const [a, b] = [earlier[0], later[0]];
  if (a.model !== b.model || a.id !== b.id || !a.after || !b.after || !a.before || !b.before) return false;
  const keys = Object.keys(b.after);
  if (keys.length !== 1 || Object.keys(a.after).join() !== keys[0]) return false;
  const [from, to] = [a.after[keys[0]], b.after[keys[0]]];
  if (typeof from !== 'string' || typeof to !== 'string' || Math.max(from.length, to.length) < TYPED_MIN) return false;
  if (/^[A-Z_]+$/.test(from) || /^\d{4}-\d\d-\d\dT/.test(from)) return false;
  let same = 0;
  const shorter = Math.min(from.length, to.length);
  while (same < shorter && from[same] === to[same]) same += 1;
  let tail = 0;
  while (tail < shorter - same && from[from.length - 1 - tail] === to[to.length - 1 - tail]) tail += 1;
  return same + tail >= shorter / 2;
}
