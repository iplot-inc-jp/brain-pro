import { touchesOf } from './touches';
import { diffSnapshots, mergeChanges, planRestore, type Snapshot, isTyping } from './changes';

const node = (id: string, over: Record<string, unknown> = {}) => ({
  id,
  label: id,
  positionX: 0,
  updatedAt: '2026-01-01T00:00:00.000Z',
  ...over,
});

describe('diffSnapshots', () => {
  it('変わった項目だけを、前と後で持つ', () => {
    const before: Snapshot = { dfdNode: [node('a'), node('b')] };
    const after: Snapshot = { dfdNode: [node('a', { positionX: 40 }), node('b')] };
    expect(diffSnapshots(before, after)).toEqual([
      { model: 'dfdNode', id: 'a', before: { positionX: 0 }, after: { positionX: 40 } },
    ]);
  });

  it('更新日時だけの違いは変更とみなさない', () => {
    const before: Snapshot = { dfdNode: [node('a')] };
    const after: Snapshot = { dfdNode: [node('a', { updatedAt: '2026-02-02T00:00:00.000Z' })] };
    expect(diffSnapshots(before, after)).toEqual([]);
  });

  it('増えた行と消えた行は、行まるごとを持つ', () => {
    const before: Snapshot = { dfdNode: [node('a')], dfdFlow: [] };
    const after: Snapshot = { dfdNode: [], dfdFlow: [node('f')] };
    expect(diffSnapshots(before, after)).toEqual([
      { model: 'dfdNode', id: 'a', before: node('a'), after: null },
      { model: 'dfdFlow', id: 'f', before: null, after: node('f') },
    ]);
  });

  it('入れ子の値は中身で比べる', () => {
    const before: Snapshot = { issueNode: [node('a', { metadata: { x: 1, y: 2 } })] };
    const same: Snapshot = { issueNode: [node('a', { metadata: { y: 2, x: 1 } })] };
    expect(diffSnapshots(before, same)).toEqual([]);
  });
});

describe('planRestore', () => {
  it('変えた項目を前の値に戻す', () => {
    const changes = [{ model: 'dfdNode', id: 'a', before: { positionX: 0 }, after: { positionX: 40 } }];
    const plan = planRestore(changes, { dfdNode: [node('a', { positionX: 40 })] }, 'undo');
    expect(plan).toEqual({
      create: [],
      update: [{ model: 'dfdNode', id: 'a', data: { positionX: 0 } }],
      remove: [],
      kept: 0,
    });
  });

  it('そのあと別の人が変えた項目は上書きせず、残した数を返す', () => {
    const changes = [
      { model: 'dfdNode', id: 'a', before: { positionX: 0, label: 'A' }, after: { positionX: 40, label: 'B' } },
    ];
    const plan = planRestore(changes, { dfdNode: [node('a', { positionX: 99, label: 'B' })] }, 'undo');
    expect(plan.update).toEqual([{ model: 'dfdNode', id: 'a', data: { label: 'A' } }]);
    expect(plan.kept).toBe(1);
  });

  it('足したものは消し、消したものは同じ id で戻す', () => {
    const changes = [
      { model: 'dfdNode', id: 'new', before: null, after: node('new') },
      { model: 'dfdNode', id: 'old', before: node('old'), after: null },
    ];
    const plan = planRestore(changes, { dfdNode: [node('new')] }, 'undo');
    expect(plan.remove).toEqual([{ model: 'dfdNode', id: 'new' }]);
    expect(plan.create).toEqual([{ model: 'dfdNode', id: 'old', data: node('old') }]);
  });

  it('やり直しは逆向きに当てる', () => {
    const changes = [{ model: 'dfdNode', id: 'a', before: { positionX: 0 }, after: { positionX: 40 } }];
    const plan = planRestore(changes, { dfdNode: [node('a')] }, 'redo');
    expect(plan.update).toEqual([{ model: 'dfdNode', id: 'a', data: { positionX: 40 } }]);
  });

  it('もう無いものを消したり、もうあるものを作り直したりしない', () => {
    const changes = [
      { model: 'dfdNode', id: 'gone', before: null, after: node('gone') },
      { model: 'dfdNode', id: 'back', before: node('back'), after: null },
    ];
    expect(planRestore(changes, { dfdNode: [node('back')] }, 'undo')).toEqual({
      create: [],
      update: [],
      remove: [],
      kept: 0,
    });
  });
});

describe('mergeChanges', () => {
  const change = (id: string, before: Record<string, unknown> | null, after: Record<string, unknown> | null) => ({
    model: 'dfdNode',
    id,
    before,
    after,
  });

  it('続けて送られた変更を、最初の前と最後の後にまとめる', () => {
    expect(mergeChanges([change('a', { x: 0 }, { x: 1 })], [change('a', { x: 1, y: 0 }, { x: 2, y: 5 })])).toEqual([
      change('a', { x: 0, y: 0 }, { x: 2, y: 5 }),
    ]);
  });

  it('作ってから直したものは、直したあとの形で作ったことにする', () => {
    expect(mergeChanges([change('a', null, { id: 'a', x: 0 })], [change('a', { x: 0 }, { x: 3 })])).toEqual([
      change('a', null, { id: 'a', x: 3 }),
    ]);
  });

  it('作ってすぐ消したものは残さない', () => {
    expect(mergeChanges([change('a', null, { id: 'a' })], [change('a', { id: 'a' }, null)])).toEqual([]);
  });

  it('直してから消したものは、直す前の形で戻せるようにする', () => {
    expect(mergeChanges([change('a', { x: 0 }, { x: 1 })], [change('a', { id: 'a', x: 1, y: 7 }, null)])).toEqual([
      change('a', { id: 'a', x: 0, y: 7 }, null),
    ]);
  });

  it('同時に送られて同じ変更が2回記録されても、1回分にする', () => {
    const moved = change('a', { x: 0 }, { x: 1 });
    expect(mergeChanges([moved], [moved, change('b', { x: 5 }, { x: 6 })])).toEqual([moved, change('b', { x: 5 }, { x: 6 })]);
    const created = change('c', null, { id: 'c' });
    expect(mergeChanges([created], [created])).toEqual([created]);
  });

  it('元の値に戻った項目は残さない', () => {
    expect(mergeChanges([change('a', { x: 0 }, { x: 1 })], [change('a', { x: 1 }, { x: 0 })])).toEqual([]);
  });
});

describe('isTyping', () => {
  const edit = (before: string, after: string, key = 'body') => [{ model: 'task', id: 'a', before: { [key]: before }, after: { [key]: after } }];
  it('同じ欄の文章を書き足しているあいだは、1つの操作の続き', () => {
    expect(isTyping(edit('', '打ち合わせの内容'), edit('打ち合わせの内容', '打ち合わせの内容をまとめる'))).toBe(true);
  });
  it('別の欄・別の行・書き直し・日付や選択肢は、別の操作', () => {
    expect(isTyping(edit('', 'あいうえおかき'), edit('', 'あいうえおかきく', 'title'))).toBe(false);
    expect(isTyping(edit('', 'あいうえおかき'), [{ ...edit('', 'あいうえおかきく')[0], id: 'b' }])).toBe(false);
    expect(isTyping(edit('', 'あいうえおかき'), edit('あいうえおかき', '全然ちがう文章にした'))).toBe(false);
    expect(isTyping(edit('OPEN', 'CLOSED'), edit('CLOSED', 'CLOSED2'))).toBe(false);
  });
});

describe('touchesOf', () => {
  const rows = {
    table: [{ id: 't', projectId: 'p', name: 'm_item' }],
    column: [{ id: 'c', tableId: 't', name: 'code' }],
    crudMapping: [{ id: 'm', columnId: 'c', roleId: 'r', flowId: null }],
    task: [{ id: 'a', projectId: 'p', parentId: 'b' }, { id: 'b', projectId: 'p', parentId: 'z' }],
  };
  const added = (model: string, id: string) => ({ model, id, before: null, after: rows[model as 'task'].find((row) => row.id === id)! });
  it('変えた行と、指している相手。持ち主は何段でもさかのぼる', () => {
    expect(touchesOf([added('crudMapping', 'm')], [rows]).sort()).toEqual(['c', 'm', 'r', 't']);
  });
  it('持ち主ではない相手は、1段だけ', () => {
    expect(touchesOf([added('task', 'a')], [rows]).sort()).toEqual(['a', 'b']);
  });
});
