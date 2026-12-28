// 表の列の幅。このブラウザの中（localStorage の `tableColumns:<表の名前>`）だけに保存する。

const PREFIX = 'tableColumns:';

/** 列の名前 → 幅（px）。変えていない表は空。 */
export type TableWidths = Readonly<Record<string, number>>;

const EMPTY: TableWidths = {};
const cache = new Map<string, TableWidths>();
const listeners = new Set<() => void>();

function clean(raw: unknown): TableWidths {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return EMPTY;
  const entries = Object.entries(raw).filter(
    (entry): entry is [string, number] => typeof entry[1] === 'number' && Number.isFinite(entry[1]) && entry[1] > 0,
  );
  return entries.length > 0 ? Object.fromEntries(entries) : EMPTY;
}

export function getTableWidths(tableId: string): TableWidths {
  const known = cache.get(tableId);
  if (known) return known;
  let saved = EMPTY;
  try {
    saved = clean(JSON.parse(localStorage.getItem(PREFIX + tableId) ?? 'null'));
  } catch {
    // 読めないときは、もとの幅で出す
  }
  cache.set(tableId, saved);
  return saved;
}

export const noTableWidths = (): TableWidths => EMPTY;

export function subscribeTableWidths(listener: () => void): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

export interface WidthChange {
  tableId: string;
  before: TableWidths;
  after: TableWidths;
}
const watchers = new Set<(change: WidthChange) => void>();
/** 人が幅を変えたことを知る（⌘Z で戻すため）。返り値で外す */
export function watchWidthChanges(watcher: (change: WidthChange) => void): () => void {
  watchers.add(watcher);
  return () => void watchers.delete(watcher);
}

/** 人が変えた幅を保存する。空を渡すと、もとの幅に戻る。 */
export function saveTableWidths(tableId: string, widths: TableWidths) {
  const before = getTableWidths(tableId);
  putTableWidths(tableId, widths);
  const after = getTableWidths(tableId);
  if (JSON.stringify(before) !== JSON.stringify(after)) watchers.forEach((watch) => watch({ tableId, before, after }));
}

/** 幅を入れるだけで、戻せる操作には数えない（⌘Z で戻すとき） */
export function putTableWidths(tableId: string, widths: TableWidths) {
  const next = clean(widths);
  cache.set(tableId, next);
  try {
    if (Object.keys(next).length > 0) localStorage.setItem(PREFIX + tableId, JSON.stringify(next));
    else localStorage.removeItem(PREFIX + tableId);
  } catch {
    // 保存できなくても、開いている間は効く
  }
  listeners.forEach((notify) => notify());
}

/** テスト用。 */
export function resetTableWidths() {
  cache.clear();
}
