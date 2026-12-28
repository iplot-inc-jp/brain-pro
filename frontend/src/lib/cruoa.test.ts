import { describe, expect, it } from 'vitest';
import { addLine, addRole, mergeMap, removeColumn, removeLine, toggleTag, type FlowMap, type ManualMap } from './cruoa';

const cell = (roleId: string, tags: FlowMap['rows'][number]['cells'][number]['tags']) => ({ roleId, tags, from: tags.map((tag) => ({ no: 1, label: '録音する', tag })) });
const row = (id: string, name: string, cells: FlowMap['rows'][number]['cells'], elsewhere: FlowMap['rows'][number]['elsewhere'] = []) =>
  ({ kind: 'INFORMATION' as const, id, name, category: 'INFORMATION' as const, fileCount: 0, cells, elsewhere });
const flow: FlowMap = {
  cols: [{ roleId: 'sales', name: '営業', type: 'HUMAN' }, { roleId: 'ai', name: '生成AI', type: 'SYSTEM' }],
  rows: [row('memo', '商談記録', [cell('sales', ['C']), cell('ai', ['R'])])],
};
const empty: ManualMap = { cols: [], rows: [], cells: [] };
const masters = {
  types: [{ id: 'memo', name: '商談記録', category: 'INFORMATION' as const, attachmentCount: 0 }, { id: 'plan', name: '計画', category: 'DOCUMENT' as const, attachmentCount: 2 }],
  roles: [{ id: 'sales', name: '営業', type: 'HUMAN' }, { id: 'boss', name: '課長', type: 'HUMAN' }],
};
const ids = () => { let n = 0; return () => `id${++n}`; };
const shape = (map: ReturnType<typeof mergeMap>) =>
  map.lines.map((line) => [line.name, Object.fromEntries(map.columns.flatMap((c) => (line.cells[c.key]?.length ? [[c.name, line.cells[c.key].map((t) => t.tag + (t.fromFlow ? '' : '*')).join('')]] : [])))]);

describe('情報の地図', () => {
  it('フロー図から分かる行・列・印を、手で足したものと1つの表にする', () => {
    const manual: ManualMap = {
      cols: [{ id: 'c1', label: '課長（旧）', roleId: 'boss', order: 0 }, { id: 'c2', label: '営業', roleId: 'sales', order: 1 }],
      rows: [{ id: 'r1', info: '商談記録', informationTypeId: null, order: 0 }, { id: 'r2', info: '古い名前', informationTypeId: 'plan', order: 1 }],
      cells: [{ rowId: 'r1', colId: 'c1', value: 'A' }, { rowId: 'r1', colId: 'c2', value: 'C/O' }, { rowId: 'r2', colId: 'c1', value: 'R' }],
    };
    const map = mergeMap(flow, manual, masters);
    expect(map.columns.map((c) => c.name)).toEqual(['営業', '生成AI', '課長']);
    expect(shape(map)).toEqual([
      ['商談記録', { 営業: 'CO*', 生成AI: 'R', 課長: 'A*' }],
      ['計画', { 課長: 'R*' }],
    ]);
    expect(map.lines[1]).toMatchObject({ kind: 'INFORMATION', category: 'DOCUMENT', fileCount: 2, fromFlow: false });
  });

  it('印を足すと、必要な行と列だけを保存する形にし、外して空になったら残さない', () => {
    const map = mergeMap(flow, empty, masters);
    const added = toggleTag(empty, map.lines[0], map.columns[0], 'A', ids());
    expect(added).toEqual({
      cols: [{ id: 'id2', label: '営業', roleId: 'sales', order: 0 }],
      rows: [{ id: 'id1', info: '商談記録', informationTypeId: 'memo', order: 0 }],
      cells: [{ rowId: 'id1', colId: 'id2', value: 'A' }],
    });
    const again = mergeMap(flow, added, masters);
    expect(toggleTag(added, again.lines[0], again.columns[0], 'A', ids())).toEqual(empty);
  });

  it('マスタから行と列を足し、外せる。図から出ている行と列は消えない', () => {
    let manual = addLine(empty, masters.types[1], ids());
    manual = addRole(manual, masters.roles[1], () => 'col');
    const map = mergeMap(flow, manual, masters);
    expect(map.lines.map((l) => l.name)).toEqual(['商談記録', '計画']);
    expect(map.columns.map((c) => c.name)).toEqual(['営業', '生成AI', '課長']);
    // 足した行は、印を外して空になっても残す（足したばかりの行が消えないように）
    const marked = toggleTag(manual, map.lines[1], map.columns[2], 'R', ids());
    const back = mergeMap(flow, marked, masters);
    expect(toggleTag(marked, back.lines[1], back.columns[2], 'R', ids())).toEqual(manual);
    expect(removeColumn(removeLine(marked, back.lines[1]), back.columns[2])).toEqual(empty);
  });

  it('マスタに無い、名前だけの行も残して見せる', () => {
    const map = mergeMap(flow, { ...empty, rows: [{ id: 'r', info: '口頭の連絡', informationTypeId: null, order: 0 }] }, masters);
    expect(map.lines[1]).toMatchObject({ kind: 'TEXT', name: '口頭の連絡', category: null });
  });

  const check = (cells: FlowMap['rows'][number]['cells'], elsewhere: FlowMap['rows'][number]['elsewhere'] = []) =>
    mergeMap({ ...flow, rows: [row('memo', '商談記録', cells, elsewhere)] }, empty, masters).lines[0].checks;
  const other = (tags: ('C' | 'R')[], sameWork = false) => ({ flowId: 'x', name: '見積', tags, sameWork });

  it('2か所で作っているものを知らせる。全体の図と詳しい図の両方にあるだけなら、知らせない', () => {
    expect(check([cell('sales', ['C']), cell('ai', ['C', 'R'])])[0]).toContain('営業・生成AIが');
    expect(check([cell('sales', ['C', 'R'])], [other(['C'])])[0]).toContain('「見積」');
    expect(check([cell('sales', ['C', 'R'])], [other(['C'], true)])).toEqual([]);
  });
  it('作ったあと使う工程が無いもの、どこで作るか分からないものを知らせる', () => {
    expect(check([cell('sales', ['C'])])[0]).toContain('使用する工程');
    expect(check([cell('sales', ['C'])], [other(['R'])])).toEqual([]);
    expect(check([cell('sales', ['R'])])[0]).toContain('作成する工程');
    expect(check([cell('sales', ['R'])], [other(['C'], true)])).toEqual([]);
  });
});
