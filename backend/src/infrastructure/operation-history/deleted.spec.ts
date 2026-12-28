import { deletedCopies, originalId, originalValues } from './deleted';
import { columnsOf } from './schema';
import { DELETED_MARKS } from '../persistence/prisma/soft-delete';

const whole = (model: string, data: Record<string, unknown>) => ({
  model,
  id: String(data.id),
  data: {
    ...Object.fromEntries(columnsOf(model).filter((key) => !(DELETED_MARKS as readonly string[]).includes(key)).map((key) => [key, null])),
    ...data,
  },
});
const at = new Date('2026-12-28T03:00:00Z');
const copy = (lost: ReturnType<typeof whole>[], made: { model: string; data: Record<string, unknown> }[] = [], by: string | null = 'u1') =>
  deletedCopies(lost, made, { at, by });

describe('削除した行の控え', () => {
  it('元と別の id を付け、いつ・だれが消したかを残す', () => {
    const [row] = copy([whole('risk', { id: 'r1', projectId: 'p', event: '納期の遅れ' })]);
    expect(row.model).toBe('risk');
    expect(row.id).not.toBe('r1');
    expect(originalId(row.id)).toBe('r1');
    expect(row.data).toMatchObject({ id: row.id, projectId: 'p', event: '納期の遅れ', isDeleted: true, deletedAt: at, deletedById: 'u1' });
  });

  it('一緒に消えた行どうしのつながりは保つ', () => {
    const rows = copy([whole('task', { id: 'a', projectId: 'p', title: '親' }), whole('task', { id: 'b', projectId: 'p', title: '子', parentId: 'a', riskId: 'r' })]);
    expect(rows[1].data).toMatchObject({ parentId: rows[0].id, riskId: 'r' });
  });

  it('同じ名前を2つ持てない列は、作り直しの邪魔にならない値に変え、元の値を読み出せる', () => {
    const [role] = copy([whole('role', { id: 'x', projectId: 'p', name: '営業' })]);
    expect(role.data.name).not.toBe('営業');
    expect(originalValues('role', role.data)).toMatchObject({ id: 'x', name: '営業' });
    const [twice] = copy([whole('role', { id: 'y', projectId: 'p', name: '営業' })]);
    expect(twice.data.name).not.toBe(role.data.name);
    const [task] = copy([whole('task', { id: 't', projectId: 'p', title: '見積', sourceKey: null })]);
    expect(task.data).toMatchObject({ title: '見積', sourceKey: null });
  });

  it('同じ操作で同じ名前のものを作り直したとき（入れ替え）は、削除とみなさない', () => {
    const lost = [whole('issueNode', { id: 'n1', treeId: 't', label: '在庫が多い' }), whole('issueNode', { id: 'n2', treeId: 't', label: '発注が早い' })];
    expect(copy(lost, [{ model: 'issueNode', data: { label: '在庫が多い' } }]).map((row) => row.data.label)).toEqual(['発注が早い']);
  });

  it('残さない表の行と、一部の列しか分からない行は対象にしない', () => {
    expect(copy([whole('taskComment', { id: 'c', body: 'x' })])).toEqual([]);
    expect(copy([{ model: 'risk', id: 'r', data: { id: 'r', categoryId: null } }])).toEqual([]);
  });

  it('前に消していた行が、親と一緒に消えたときは、前の日時と人のまま残す', () => {
    const before = new Date('2026-12-01T00:00:00Z').toISOString();
    const [parent] = copy([whole('task', { id: 'a', projectId: 'p', title: '親' })]);
    const child = whole('task', { id: `b${parent.id.slice(1)}`, projectId: 'p', title: '子', parentId: 'a' });
    const rows = copy([whole('task', { id: 'a', projectId: 'p', title: '親' }), { ...child, data: { ...child.data, isDeleted: true, deletedAt: before, deletedById: 'u9' } }]);
    expect(rows[1]).toMatchObject({ id: child.id, data: { parentId: parent.id, deletedAt: before, deletedById: 'u9' } });
  });
});
