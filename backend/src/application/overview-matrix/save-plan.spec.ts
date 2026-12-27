import { planMatrixSave, type SavedMatrix } from './save-plan';

const saved: SavedMatrix = {
  axes: [
    { id: 'row', axisIndex: 0, name: '変更', side: 'ROW', items: [
      { id: 'r1', label: '新規', order: 0, sourceType: 'FREE', sourceId: null },
      { id: 'r2', label: '図面変更', order: 1, sourceType: 'FREE', sourceId: null },
    ] },
    { id: 'col', axisIndex: 1, name: '作業', side: 'COL', items: [{ id: 'c1', label: '金型', order: 0, sourceType: 'FREE', sourceId: null }] },
  ],
  cells: [
    { id: 'x1', rowItemId: 'r1', colItemId: 'c1', layerItemId: null, value: '●', note: null, isApplicable: true, reason: null },
    { id: 'x2', rowItemId: 'r2', colItemId: 'c1', layerItemId: null, value: null, note: null, isApplicable: true, reason: null },
  ],
};
const sent = () => ({
  axes: saved.axes.map((a) => ({ axisIndex: a.axisIndex, name: a.name, side: a.side, items: a.items.map((i) => ({ ...i })) })),
  cells: saved.cells.map(({ id: _id, ...cell }) => ({ ...cell })),
});
const nothing = { create: [], update: [], remove: [] };

describe('planMatrixSave', () => {
  it('何も変えていなければ、何も書かない', () => {
    expect(planMatrixSave(saved, sent())).toEqual({ axes: nothing, items: nothing, cells: nothing });
  });

  it('マスを1つ変えたら、そのマスだけを書く', () => {
    const next = sent();
    next.cells[1].value = '●';
    expect(planMatrixSave(saved, next)).toEqual({ axes: nothing, items: nothing, cells: { ...nothing, update: [{ id: 'x2', data: { value: '●' } }] } });
  });

  it('行を足す・消す・直すと、その行と、付いているマスだけが変わる', () => {
    const next = sent();
    next.axes[0].items = [{ ...next.axes[0].items[0], label: '新しい品' }, { id: 'r3', label: '廃番', order: 1, sourceType: 'FREE', sourceId: null }];
    next.cells = [next.cells[0], { ...next.cells[1], rowItemId: 'r3' }];
    const plan = planMatrixSave(saved, next);
    expect(plan.axes).toEqual(nothing);
    expect(plan.items).toEqual({
      create: [{ id: 'r3', axisId: 'row', label: '廃番', order: 1, sourceType: 'FREE', sourceId: null }],
      update: [{ id: 'r1', data: { label: '新しい品' } }],
      remove: ['r2'],
    });
    expect(plan.cells.create.map((c) => c.rowItemId)).toEqual(['r3']);
    expect(plan.cells.remove).toEqual(['x2']);
  });

  it('3つ目の軸を足すと、軸と項目を作り、軸の番号と項目をつなぐ', () => {
    const next = sent();
    next.axes.push({ axisIndex: 2, name: '時期', side: 'COL', items: [{ id: 'l1', label: '今', order: 0, sourceType: 'FREE', sourceId: null }] });
    const plan = planMatrixSave(saved, next);
    expect(plan.axes.create).toEqual([{ id: expect.any(String), axisIndex: 2, name: '時期', side: 'COL' }]);
    expect(plan.items.create[0].axisId).toBe(plan.axes.create[0].id);
  });

  it('項目を別の軸へ移しても、同じ項目のまま動かす', () => {
    const next = sent();
    const [moved] = next.axes[0].items.splice(1, 1);
    next.axes[1].items.push(moved);
    expect(planMatrixSave(saved, next).items).toEqual({ ...nothing, update: [{ id: 'r2', data: { axisId: 'col' } }] });
  });

  it('番号・並び・種類を省いて送られても、並んだ順で決める', () => {
    const plan = planMatrixSave({ axes: [], cells: [] }, { axes: [{ name: '行', items: [{ label: 'A' }, { label: 'B' }] }], cells: [{ rowItemId: 'a', colItemId: 'b' }] });
    expect(plan.axes.create).toMatchObject([{ axisIndex: 0, side: 'COL' }]);
    expect(plan.items.create).toMatchObject([{ label: 'A', order: 0, sourceType: 'FREE', sourceId: null }, { label: 'B', order: 1 }]);
    expect(plan.cells.create).toEqual([{ rowItemId: 'a', colItemId: 'b', layerItemId: null, value: null, note: null, isApplicable: true, reason: null }]);
  });
});
