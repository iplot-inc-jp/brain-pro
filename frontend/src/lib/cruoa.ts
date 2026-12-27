// 情報の地図。どの情報を、だれが作り、使い、直すか。
//
// 行・列・印の大半は、サーバーがフロー図と CRUD 表から組み立てて返す（fromFlow）。
// 保存するのは、図から分からないことを手で足した分（cols / rows / cells）だけ。

import type { InformationCategory, InformationType } from './dfd';

export const API_URL =
  process.env.NEXT_PUBLIC_API_URL || 'http://localhost:5021';

function getHeaders(): Record<string, string> {
  const token =
    typeof window !== 'undefined' ? localStorage.getItem('accessToken') : null;
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (token) headers['Authorization'] = `Bearer ${token}`;
  return headers;
}

// ---------------------------------------------------------------------------
// 型
// ---------------------------------------------------------------------------

/** C=作成 R=参照 U=更新 D=削除 O=出力 A=承認。O と A は図から分からないので、手で足す */
export type MapTag = 'C' | 'R' | 'U' | 'D' | 'O' | 'A';
export const TAG_LABEL: Record<MapTag, string> = { C: '作成', R: '参照', U: '更新', D: '削除', O: '出力', A: '承認' };
/** 手で足せる印 */
export const MANUAL_TAGS: MapTag[] = ['C', 'R', 'U', 'O', 'A'];
const TAG_ORDER: MapTag[] = ['C', 'R', 'U', 'D', 'O', 'A'];

export interface CruoaCol {
  id: string;
  label: string | null;
  roleId: string | null;
  order: number;
}
export interface CruoaRow {
  id: string;
  info: string | null;
  /** INPUT/OUTPUT（共通マスタ）の項目。名前だけの行は null */
  informationTypeId: string | null;
  order: number;
}
export interface CruoaCell {
  rowId: string;
  colId: string;
  /** 「C/A」の形 */
  value: string | null;
}
/** 手で足した分 */
export interface ManualMap {
  cols: CruoaCol[];
  rows: CruoaRow[];
  cells: CruoaCell[];
}
/** フロー図と CRUD 表から分かる分 */
export interface FlowMap {
  cols: { roleId: string | null; name: string; type: string }[];
  rows: {
    kind: 'INFORMATION' | 'TABLE';
    id: string;
    name: string;
    category: InformationCategory | null;
    fileCount: number;
    cells: { roleId: string | null; tags: MapTag[]; from: { no: number | null; label: string; tag: MapTag }[] }[];
    elsewhere: { flowId: string; name: string; tags: MapTag[]; sameWork: boolean }[];
  }[];
}

// ---------------------------------------------------------------------------
// CRUOA API
// ---------------------------------------------------------------------------

export const cruoaApi = {
  async get(flowId: string): Promise<ManualMap & { fromFlow: FlowMap }> {
    const res = await fetch(
      `${API_URL}/api/business-flows/${flowId}/cruoa`,
      { headers: getHeaders() },
    );
    if (!res.ok) throw new Error('情報の地図の読み込みに失敗しました');
    return res.json();
  },

  async save(flowId: string, manual: ManualMap): Promise<unknown> {
    const res = await fetch(
      `${API_URL}/api/business-flows/${flowId}/cruoa`,
      {
        method: 'PUT',
        headers: getHeaders(),
        body: JSON.stringify(manual),
      },
    );
    if (!res.ok) throw new Error('情報の地図の保存に失敗しました');
    return res.json();
  },
};

// ---------------------------------------------------------------------------
// 図から分かる分と、手で足した分を1つの表にする
// ---------------------------------------------------------------------------

export interface MapColumn {
  key: string;
  name: string;
  type: string | null;
  roleId: string | null;
  fromFlow: boolean;
  /** 手で足した分のうち、この列に当たるもの */
  manualIds: string[];
}
export interface MapMark {
  tag: MapTag;
  fromFlow: boolean;
  /** どの工程からそう言えるか */
  steps: string[];
}
export interface MapLine {
  key: string;
  kind: 'INFORMATION' | 'TABLE' | 'TEXT';
  name: string;
  /** マスタの項目（kind が INFORMATION のとき） */
  informationTypeId: string | null;
  category: InformationCategory | null;
  fileCount: number;
  fromFlow: boolean;
  manualIds: string[];
  cells: Record<string, MapMark[]>;
  elsewhere: FlowMap['rows'][number]['elsewhere'];
  /** 確かめたほうがよいこと */
  checks: string[];
}
type TypeLike = Pick<InformationType, 'id' | 'name' | 'category' | 'attachmentCount'>;
interface RoleLike {
  id: string;
  name: string;
  type?: string | null;
}

const same = (a: string | null | undefined, b: string | null | undefined) => !!a?.trim() && a.trim() === b?.trim();
const parseTags = (value: string | null | undefined) => TAG_ORDER.filter((tag) => (value ?? '').toUpperCase().split('/').some((part) => part.trim() === tag));
const inOrder = <T extends { order: number }>(items: T[]) => [...items].sort((a, b) => a.order - b.order);

export function mergeMap(flow: FlowMap, manual: ManualMap, masters: { types: readonly TypeLike[]; roles: readonly RoleLike[] }): { columns: MapColumn[]; lines: MapLine[] } {
  const columns: MapColumn[] = flow.cols.map((col) => ({ ...col, key: `flow:${col.roleId}`, fromFlow: true, manualIds: [] }));
  for (const col of inOrder(manual.cols)) {
    const role = masters.roles.find((one) => one.id === col.roleId);
    const name = role?.name ?? col.label ?? '';
    const found = columns.find((one) => (col.roleId && one.roleId === col.roleId) || (!role && same(one.name, name)));
    if (found) found.manualIds.push(col.id);
    else columns.push({ key: col.id, name, type: role?.type ?? null, roleId: role?.id ?? null, fromFlow: false, manualIds: [col.id] });
  }

  const lines: MapLine[] = flow.rows.map((row) => ({
    key: `${row.kind}:${row.id}`,
    kind: row.kind,
    name: row.name,
    informationTypeId: row.kind === 'INFORMATION' ? row.id : null,
    category: row.category,
    fileCount: row.fileCount,
    fromFlow: true,
    manualIds: [],
    elsewhere: row.elsewhere,
    checks: [],
    cells: Object.fromEntries(
      row.cells.map((cell) => [
        `flow:${cell.roleId}`,
        cell.tags.map((tag) => ({
          tag,
          fromFlow: true,
          steps: cell.from.filter((from) => from.tag === tag).map((from) => (from.no === null ? from.label : `${from.no}. ${from.label}`)),
        })),
      ]),
    ),
  }));
  for (const row of inOrder(manual.rows)) {
    const type = masters.types.find((one) => one.id === row.informationTypeId);
    const name = type?.name ?? row.info ?? '';
    let line = lines.find((one) => (type ? one.informationTypeId === type.id : same(one.name, name)));
    if (!line) {
      line = {
        key: row.id, kind: type ? 'INFORMATION' : 'TEXT', name, informationTypeId: type?.id ?? null, category: type?.category ?? null,
        fileCount: type?.attachmentCount ?? 0, fromFlow: false, manualIds: [], elsewhere: [], checks: [], cells: {},
      };
      lines.push(line);
    }
    line.manualIds.push(row.id);
  }
  for (const cell of manual.cells) {
    const line = lines.find((one) => one.manualIds.includes(cell.rowId));
    const column = columns.find((one) => one.manualIds.includes(cell.colId));
    if (!line || !column) continue;
    const marks = line.cells[column.key] ?? [];
    const added = parseTags(cell.value).filter((tag) => !marks.some((mark) => mark.tag === tag));
    line.cells[column.key] = [...marks, ...added.map((tag) => ({ tag, fromFlow: false, steps: [] }))].sort((a, b) => TAG_ORDER.indexOf(a.tag) - TAG_ORDER.indexOf(b.tag));
  }
  for (const line of lines) line.checks = checksOf(line, columns);
  return { columns, lines };
}

function checksOf(line: MapLine, columns: MapColumn[]): string[] {
  const has = (tags: MapTag[]) => Object.values(line.cells).some((marks) => marks.some((mark) => tags.includes(mark.tag)));
  const elsewhere = (tags: MapTag[], sameWork = true) => line.elsewhere.filter((one) => (sameWork || !one.sameWork) && one.tags.some((tag) => tags.includes(tag)));
  const makers = columns.filter((column) => line.cells[column.key]?.some((mark) => mark.tag === 'C')).map((column) => column.name);
  const othersMaking = elsewhere(['C'], false).map((one) => `「${one.name}」`);

  const checks: string[] = [];
  if (makers.length > 1) checks.push(`${makers.join('・')}が、それぞれ作成しています。同じ内容を2回入力していませんか。`);
  if (makers.length > 0 && othersMaking.length > 0) checks.push(`${othersMaking.join('')}でも作成しています。同じ内容を2回入力していませんか。`);
  if (has(['C', 'U']) && !has(['R', 'O', 'A']) && elsewhere(['R', 'U']).length === 0) checks.push('作ったあとに使う工程が、どの業務フローにもありません。');
  if (line.kind === 'INFORMATION' && has(['R']) && makers.length === 0 && elsewhere(['C']).length === 0) checks.push('どこで作るのかが、どの業務フローにもありません。');
  return checks;
}

const renumber = ({ cols, rows, cells }: ManualMap): ManualMap => ({
  cols: inOrder(cols).map((col, order) => ({ ...col, order })),
  rows: inOrder(rows).map((row, order) => ({ ...row, order })),
  cells: cells.filter((cell) => cell.value && cols.some((col) => col.id === cell.colId) && rows.some((row) => row.id === cell.rowId)),
});

/** 印を足す・外す。図から出ている行と列は、手で足した印が無くなったら保存から外す */
export function toggleTag(manual: ManualMap, line: MapLine, column: MapColumn, tag: MapTag, newId: () => string = () => crypto.randomUUID()): ManualMap {
  const { cols, rows } = manual;
  const row = rows.find((one) => line.manualIds.includes(one.id)) ?? { id: newId(), info: line.name, informationTypeId: line.informationTypeId, order: rows.length };
  const col = cols.find((one) => column.manualIds.includes(one.id)) ?? { id: newId(), label: column.name, roleId: column.roleId, order: cols.length };
  const here = (cell: CruoaCell) => line.manualIds.includes(cell.rowId) && column.manualIds.includes(cell.colId);
  const now = new Set(manual.cells.filter(here).flatMap((cell) => parseTags(cell.value)));
  if (!now.delete(tag)) now.add(tag);
  const cells = manual.cells.filter((cell) => !here(cell));
  if (now.size > 0) cells.push({ rowId: row.id, colId: col.id, value: TAG_ORDER.filter((one) => now.has(one)).join('/') });
  return renumber({
    cols: [...cols.filter((one) => one !== col), col].filter((one) => one !== col || !column.fromFlow || cells.some((cell) => cell.colId === one.id)),
    rows: [...rows.filter((one) => one !== row), row].filter((one) => one !== row || !line.fromFlow || cells.some((cell) => cell.rowId === one.id)),
    cells,
  });
}

export const addLine = (manual: ManualMap, type: Pick<TypeLike, 'id' | 'name'>, newId: () => string = () => crypto.randomUUID()): ManualMap =>
  renumber({ ...manual, rows: [...manual.rows, { id: newId(), info: type.name, informationTypeId: type.id, order: manual.rows.length }] });
export const addRole = (manual: ManualMap, role: RoleLike, newId: () => string = () => crypto.randomUUID()): ManualMap =>
  renumber({ ...manual, cols: [...manual.cols, { id: newId(), label: role.name, roleId: role.id, order: manual.cols.length }] });
export const removeLine = (manual: ManualMap, line: MapLine): ManualMap =>
  renumber({ ...manual, rows: manual.rows.filter((row) => !line.manualIds.includes(row.id)) });
export const removeColumn = (manual: ManualMap, column: MapColumn): ManualMap =>
  renumber({ ...manual, cols: manual.cols.filter((col) => !column.manualIds.includes(col.id)) });
/** 名前だけの行を、マスタの項目とつなぐ */
export const linkLine = (manual: ManualMap, line: MapLine, type: Pick<TypeLike, 'id' | 'name'>): ManualMap => ({
  ...manual,
  rows: manual.rows.map((row) => (line.manualIds.includes(row.id) ? { ...row, info: type.name, informationTypeId: type.id } : row)),
});
