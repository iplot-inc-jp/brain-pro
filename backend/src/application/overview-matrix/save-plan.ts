import { randomUUID } from 'crypto';

interface Item {
  id: string;
  label: string;
  order: number;
  sourceType: string;
  sourceId: string | null;
}
interface Axis {
  id: string;
  axisIndex: number;
  name: string;
  side: string;
}
interface CellBody {
  rowItemId: string;
  colItemId: string;
  layerItemId: string | null;
  value: string | null;
  note: string | null;
  isApplicable: boolean;
  reason: string | null;
}

/** いま保存されている表 */
export interface SavedMatrix {
  axes: (Axis & { items: Item[] })[];
  cells: (CellBody & { id: string })[];
}

/** 画面から丸ごと送られてくる表。省かれた値は並び順などで補う */
export interface SentMatrix {
  axes: { axisIndex?: number; name: string; side?: string; items?: { id?: string; label: string; order?: number; sourceType?: string; sourceId?: string | null }[] }[];
  cells: (Pick<CellBody, 'rowItemId' | 'colItemId'> & Partial<Omit<CellBody, 'rowItemId' | 'colItemId'>>)[];
}

export interface Writes<Row> {
  create: Row[];
  update: { id: string; data: Partial<Row> }[];
  remove: string[];
}

const none = <Row>(): Writes<Row> => ({ create: [], update: [], remove: [] });

/** 違う項目だけを取り出す */
function changed<Row extends object>(before: Row, after: Row): Partial<Row> | null {
  const keys = (Object.keys(after) as (keyof Row)[]).filter((key) => before[key] !== after[key]);
  return keys.length > 0 ? (Object.fromEntries(keys.map((key) => [key, after[key]])) as Partial<Row>) : null;
}

const place = (cell: Pick<CellBody, 'rowItemId' | 'colItemId'> & { layerItemId?: string | null }) =>
  [cell.rowItemId, cell.colItemId, cell.layerItemId ?? ''].join('|');

/**
 * 丸ごと送られてきた表と、保存されている表を比べて、変わったところだけを書く。
 * 全部を消して作り直すと、1マス直しただけで操作履歴が表1枚ぶんになり、同時に開いている人の分も消えやすい。
 */
export function planMatrixSave(saved: SavedMatrix, sent: SentMatrix) {
  const axes = none<Axis>();
  const items = none<Item & { axisId: string }>();
  const cells = none<CellBody>();

  const oldAxes = new Map(saved.axes.map((axis) => [axis.axisIndex, axis]));
  const oldItems = new Map(saved.axes.flatMap((axis) => axis.items.map((item) => [item.id, { ...item, axisId: axis.id }] as const)));
  sent.axes.forEach((axis, index) => {
    const axisIndex = axis.axisIndex ?? index;
    const old = oldAxes.get(axisIndex);
    oldAxes.delete(axisIndex);
    const next: Axis = { id: old?.id ?? randomUUID(), axisIndex, name: axis.name, side: axis.side ?? 'COL' };
    if (!old) axes.create.push(next);
    else {
      const data = changed<Axis>(old, next);
      if (data) axes.update.push({ id: old.id, data });
    }
    (axis.items ?? []).forEach((item, order) => {
      const row = {
        id: item.id ?? randomUUID(),
        axisId: next.id,
        label: item.label,
        order: item.order ?? order,
        sourceType: item.sourceType ?? 'FREE',
        sourceId: item.sourceId ?? null,
      };
      const was = oldItems.get(row.id);
      oldItems.delete(row.id);
      if (!was) items.create.push(row);
      else {
        const data = changed(was, row);
        if (data) items.update.push({ id: row.id, data });
      }
    });
  });
  axes.remove = Array.from(oldAxes.values(), (axis) => axis.id);
  items.remove = Array.from(oldItems.keys());

  const oldCells = new Map<string, (CellBody & { id: string })[]>();
  for (const cell of saved.cells) oldCells.set(place(cell), [...(oldCells.get(place(cell)) ?? []), cell]);
  for (const cell of sent.cells) {
    const row: CellBody = {
      rowItemId: cell.rowItemId,
      colItemId: cell.colItemId,
      layerItemId: cell.layerItemId ?? null,
      value: cell.value ?? null,
      note: cell.note ?? null,
      isApplicable: cell.isApplicable ?? true,
      reason: cell.reason ?? null,
    };
    const was = oldCells.get(place(cell))?.shift();
    if (!was) cells.create.push(row);
    else {
      const data = changed<CellBody>(was, row);
      if (data) cells.update.push({ id: was.id, data });
    }
  }
  cells.remove = Array.from(oldCells.values()).flatMap((rest) => rest.map((cell) => cell.id));
  return { axes, items, cells };
}
