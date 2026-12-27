// 表の長い文字の見せ方。このブラウザの中（localStorage の `tableText:<表の名前>`）だけに保存する。

/** line = 1行で切り、マウスを乗せると全文。wrap = 折り返して最後まで見せる。file = Excel のファイルのまま */
export type CellText = 'line' | 'wrap' | 'file';

const PREFIX = 'tableText:';
const cache = new Map<string, CellText | null>();
const listeners = new Set<() => void>();

/** まだ選んでいない表は null */
export function getCellText(tableId: string): CellText | null {
  const known = cache.get(tableId);
  if (known !== undefined) return known;
  let saved: string | null = null;
  try {
    saved = localStorage.getItem(PREFIX + tableId);
  } catch {
    // 読めないときは、はじめの見せ方で出す
  }
  const mode = saved === 'line' || saved === 'wrap' || saved === 'file' ? saved : null;
  cache.set(tableId, mode);
  return mode;
}

export function subscribeCellText(listener: () => void): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

export function saveCellText(tableId: string, mode: CellText) {
  cache.set(tableId, mode);
  try {
    localStorage.setItem(PREFIX + tableId, mode);
  } catch {
    // 保存できなくても、開いている間は効く
  }
  listeners.forEach((notify) => notify());
}

// ---- ページの上の帯に、切り替えを1つだけ出す ----

/** いま出ている帯の数と、切り替えを帯に任せている表（表の名前 → はじめの見せ方） */
let bars = 0;
let pageTables: readonly { tableId: string; initial: CellText }[] = [];
const notifyAll = () => listeners.forEach((notify) => notify());

export const hasPageBar = () => bars > 0;
export const getPageTables = () => pageTables;

export function addPageBar(): () => void {
  bars += 1;
  notifyAll();
  return () => {
    bars -= 1;
    notifyAll();
  };
}

export function addPageTable(table: { tableId: string; initial: CellText }): () => void {
  pageTables = [...pageTables, table];
  notifyAll();
  return () => {
    pageTables = pageTables.filter((one) => one !== table);
    notifyAll();
  };
}

/** テスト用。 */
export function resetCellText() {
  cache.clear();
}
