// 表の列の幅（ユーザー単位）。
//
// 保存先は UserSetting.settings JSON の `tableColumns:<表の名前>` キー。
// 端末にも控えを置き、次に開いたときに最初からその幅で出す。
// サーバーの値は、ダッシュボードの枠が起動時に読む設定から hydrateTableWidths で受け取る。

const API_URL = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:5021';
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
    // 端末の控えが使えないときは、もとの幅で出す
  }
  cache.set(tableId, saved);
  return saved;
}

export const noTableWidths = (): TableWidths => EMPTY;

export function subscribeTableWidths(listener: () => void): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

function keep(tableId: string, widths: TableWidths) {
  cache.set(tableId, widths);
  try {
    if (Object.keys(widths).length > 0) localStorage.setItem(PREFIX + tableId, JSON.stringify(widths));
    else localStorage.removeItem(PREFIX + tableId);
  } catch {
    // 控えを置けなくても、開いている間は効く
  }
}

/** 幅を保存する。空を渡すと、もとの幅に戻る。 */
export function saveTableWidths(tableId: string, widths: TableWidths) {
  keep(tableId, clean(widths));
  listeners.forEach((notify) => notify());
  const token = localStorage.getItem('accessToken');
  fetch(`${API_URL}/api/user-settings/preferences`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify({ settings: { [PREFIX + tableId]: cache.get(tableId) } }),
  }).catch((err) => console.error('Failed to save table widths:', err));
}

/** サーバーの設定にある幅を取り込む（ほかの端末で変えた幅が効く）。 */
export function hydrateTableWidths(settings: unknown) {
  if (!settings || typeof settings !== 'object') return;
  let changed = false;
  for (const [key, value] of Object.entries(settings)) {
    if (!key.startsWith(PREFIX)) continue;
    const id = key.slice(PREFIX.length);
    const next = clean(value);
    if (JSON.stringify(getTableWidths(id)) === JSON.stringify(next)) continue;
    keep(id, next);
    changed = true;
  }
  if (changed) listeners.forEach((notify) => notify());
}

/** テスト用。 */
export function resetTableWidths() {
  cache.clear();
}
