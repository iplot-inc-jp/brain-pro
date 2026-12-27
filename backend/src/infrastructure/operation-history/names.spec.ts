import type { Row } from './changes';
import { mergeChanges } from './changes';
import { describeChanges } from './describe';
import { NAME_USES, followNames, renameIn } from './names';
import { columnsOf, inProject, modelFields, type Db } from './schema';

/** findMany と updateMany だけの、行の入れ物 */
function dbOf(tables: Record<string, Row[]>): Db {
  const matches = (row: Row, where: Record<string, unknown>): boolean =>
    Object.entries(where).every(([key, want]) => {
      if (key === 'AND') return (want as Record<string, unknown>[]).every((part) => matches(row, part));
      if (key === 'projectId') return (row.projectId ?? 'p1') === want;
      const value = row[key];
      if (want && typeof want === 'object') {
        if ('contains' in want) return typeof value === 'string' && value.includes(String(want.contains));
        if ('has' in want) return Array.isArray(value) && value.includes(want.has);
        return true; // 親をたどる条件
      }
      return value === want;
    });
  return new Proxy({}, {
    get: (_, model: string) => ({
      findMany: async ({ where }: { where: Record<string, unknown> }) => (tables[model] ?? []).filter((row) => matches(row, where)).map((row) => ({ ...row })),
      updateMany: async ({ where, data }: { where: { id: string }; data: object }) => {
        (tables[model] ?? []).filter((row) => row.id === where.id).forEach((row) => Object.assign(row, data));
      },
    }),
  }) as unknown as Db;
}
const rename = (model: string, from: string, to: string, key = 'name') => [{ model, id: 'm1', before: { [key]: from }, after: { [key]: to } }];

describe('マスタの名前を変えると、使っている所も変わる', () => {
  it('1つの名前・「、」で並べた名前・名前の配列の、どれも置き換える', () => {
    expect(renameIn('佐藤', '佐藤', '佐藤 花子')).toBe('佐藤 花子');
    expect(renameIn('田中、佐藤、鈴木', '佐藤', '佐藤 花子')).toBe('田中、佐藤 花子、鈴木');
    expect(renameIn(['営業', '設計'], '設計', '設計部')).toEqual(['営業', '設計部']);
  });

  it('かっこの中や「・」で並べた名前も置き換える', () => {
    expect(renameIn('A社(佐藤、田中)、B社', '佐藤', '佐藤 花子')).toBe('A社(佐藤 花子、田中)、B社');
    expect(renameIn('営業・設計', '設計', '設計部')).toBe('営業・設計部');
    expect(renameIn('鈴木(一郎)、田中', '鈴木(一郎)', '鈴木 一郎')).toBe('鈴木 一郎、田中');
  });

  it('敬称が付いていても同じ人とみて直す。新しい名前に敬称があれば重ねない', () => {
    expect(renameIn('A社(佐藤さん、田中さん)', '佐藤', '佐藤 花子')).toBe('A社(佐藤 花子さん、田中さん)');
    expect(renameIn('佐藤さん、田中', '佐藤', '佐藤様')).toBe('佐藤様、田中');
    expect(renameIn('佐藤さん', '佐藤様', '鈴木様')).toBe('佐藤さん');
  });

  it('名前の一部が同じだけのものは変えない', () => {
    expect(renameIn('佐藤工業、田中', '佐藤', '佐藤 花子')).toBe('佐藤工業、田中');
    expect(renameIn('東工場 営業', '営業', '営業部')).toBe('東工場 営業');
  });

  it('同じ人になった名前は、2つ並べない', () => {
    expect(renameIn('佐藤、佐藤 花子', '佐藤', '佐藤 花子')).toBe('佐藤 花子');
    expect(renameIn(['設計', '設計部'], '設計', '設計部')).toEqual(['設計部']);
  });

  it('人の名前を変えると、タスクの担当と会議の出席者も変わり、変えた行を返す', async () => {
    const tables: Record<string, Row[]> = {
      stakeholder: [{ id: 'm1', name: '佐藤 花子' }],
      task: [{ id: 't1', assigneeName: '佐藤' }, { id: 't2', assigneeName: '田中' }, { id: 't3', assigneeName: '佐藤', projectId: 'p2' }],
      meetingOccurrence: [{ id: 'o1', attendees: '田中、佐藤' }],
      meeting: [{ id: 'k1', minutesOwner: '佐藤', decisionMaker: '佐藤' }],
    };
    const followed = await followNames(dbOf(tables), 'p1', rename('stakeholder', '佐藤', '佐藤 花子'));
    expect(tables.task.map((t) => t.assigneeName)).toEqual(['佐藤 花子', '田中', '佐藤']);
    expect(tables.meetingOccurrence[0].attendees).toBe('田中、佐藤 花子');
    expect(followed).toContainEqual({ model: 'task', id: 't1', before: { assigneeName: '佐藤' }, after: { assigneeName: '佐藤 花子' }, followed: true });
    // 1行の2つの欄は、1つの変更にまとめる
    expect(followed.filter((c) => c.model === 'meeting')).toEqual([
      { model: 'meeting', id: 'k1', before: { minutesOwner: '佐藤', decisionMaker: '佐藤' }, after: { minutesOwner: '佐藤 花子', decisionMaker: '佐藤 花子' }, followed: true },
    ]);
  });

  it('同じ名前のものがまだ残っているときと、名前を空にしたときは、使っている所を変えない', async () => {
    const task = [{ id: 't1', assigneeName: '佐藤' }];
    expect(await followNames(dbOf({ stakeholder: [{ id: 'm2', name: '佐藤' }], task }), 'p1', rename('stakeholder', '佐藤', '鈴木'))).toEqual([]);
    expect(await followNames(dbOf({ task }), 'p1', rename('stakeholder', '佐藤', ''))).toEqual([]);
    expect(task[0].assigneeName).toBe('佐藤');
  });

  it('ほかの項目を変えただけなら、何もしない', async () => {
    expect(await followNames(dbOf({}), 'p1', [{ model: 'stakeholder', id: 'm1', before: { role: 'a' }, after: { role: 'b' } }])).toEqual([]);
  });

  it('履歴の文は、変えた本人の操作だけを言い、一緒に変わった数を添える', () => {
    const own = rename('stakeholder', '佐藤', '佐藤 花子');
    const all = mergeChanges(own, [
      { model: 'task', id: 't1', before: { assigneeName: '佐藤' }, after: { assigneeName: '佐藤 花子' }, followed: true },
      { model: 'task', id: 't2', before: { assigneeName: '佐藤' }, after: { assigneeName: '佐藤 花子' }, followed: true },
    ]);
    expect(describeChanges(all, new Map())).toBe('「佐藤」を「佐藤 花子」に変更（使っている2か所も変更）');
  });

  it('書いてある表と欄は、どれも本当にあり、プロジェクトで絞れる', () => {
    for (const [master, { key, used }] of Object.entries(NAME_USES)) {
      expect(columnsOf(master)).toContain(key);
      for (const [model, field] of used) {
        const found = modelFields(model).find((f) => f.name === field);
        expect([model, field, found?.type]).toEqual([model, field, 'String']);
        expect(() => inProject(model, 'p1')).not.toThrow();
      }
    }
  });
});
