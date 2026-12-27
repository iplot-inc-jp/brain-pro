import type { Row, RowChange, Snapshot } from './changes';
import { referencesOf } from './schema';

/** 大きな取り込みで、関係する id を集めすぎないための上限 */
const MAX_CHANGES = 500;

/**
 * 変えた行と、その行が指している相手の id。1件だけの画面（タスクの詳細など）で、その件の操作を選ぶのに使う。
 * 持ち主（消すと一緒に消える相手）は、CRUD → 列 → テーブル のようにさかのぼる。
 */
export function touchesOf(changes: RowChange[], snapshots: Snapshot[]): string[] {
  const rows = new Map<string, Row>();
  for (const snapshot of snapshots) {
    for (const [model, list] of Object.entries(snapshot)) for (const row of list) rows.set(`${model}:${row.id}`, row);
  }
  const ids = new Set<string>();
  const climb = (model: string, row: Record<string, unknown>, first: boolean) => {
    for (const { key, to, optional } of referencesOf(model)) {
      const id = row[key];
      if (to === 'project' || typeof id !== 'string' || (!first && optional)) continue;
      const known = ids.has(id);
      ids.add(id);
      const parent = rows.get(`${to}:${id}`);
      if (!optional && parent && !known) climb(to, parent, false);
    }
  };
  for (const change of changes.slice(0, MAX_CHANGES)) {
    ids.add(change.id);
    climb(change.model, { ...rows.get(`${change.model}:${change.id}`), ...change.before, ...change.after }, true);
  }
  return Array.from(ids);
}
