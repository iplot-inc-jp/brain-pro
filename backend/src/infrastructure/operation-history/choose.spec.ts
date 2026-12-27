import { chooseGoTo, chooseRedo, chooseUndo, parseTargets, scopeOf, visibleOn, type OperationHead } from './choose';

const op = (seq: number, over: Partial<OperationHead> = {}): OperationHead => ({
  id: `op${seq}`,
  seq,
  userId: 'me',
  undoneAt: null,
  undoneById: null,
  ...over,
});
const undone = (minute: number, by = 'me') => ({ undoneAt: new Date(2026, 0, 1, 0, minute), undoneById: by });

describe('chooseUndo', () => {
  it('自分のいちばん新しい操作を選ぶ', () => {
    expect(chooseUndo([op(1), op(2), op(3, { userId: 'other' })], 'me')?.id).toBe('op2');
  });
  it('もう戻した操作はとばす', () => {
    expect(chooseUndo([op(1), op(2, undone(1))], 'me')?.id).toBe('op1');
  });
  it('自分の操作が無ければ何も選ばない', () => {
    expect(chooseUndo([op(1, { userId: 'other' })], 'me')).toBeNull();
  });
});

describe('chooseRedo', () => {
  it('最後に戻した操作からやり直す', () => {
    expect(chooseRedo([op(1), op(2, undone(2)), op(3, undone(1))], 'me')?.id).toBe('op2');
  });
  it('まとめて戻したときは、古い順にやり直す', () => {
    expect(chooseRedo([op(1, undone(5)), op(2, undone(5))], 'me')?.id).toBe('op1');
  });
  it('ほかの人が戻した操作はやり直さない', () => {
    expect(chooseRedo([op(1, undone(1, 'other'))], 'me')).toBeNull();
  });
});

describe('chooseGoTo', () => {
  it('選んだ操作より新しいものを、ほかの人の分も含めて戻す', () => {
    const picked = chooseGoTo([op(1), op(2, { userId: 'other' }), op(3)], 'op1');
    expect(picked).toEqual({ direction: 'undo', ids: ['op2', 'op3'] });
  });
  it('戻してある操作を選ぶと、そこまでやり直す', () => {
    const picked = chooseGoTo([op(1), op(2, undone(2)), op(3, undone(1))], 'op2');
    expect(picked).toEqual({ direction: 'redo', ids: ['op2'] });
  });
  it('いちばん前を選ぶと、残っている操作をすべて戻す', () => {
    expect(chooseGoTo([op(1), op(2)], null)).toEqual({ direction: 'undo', ids: ['op1', 'op2'] });
  });
  it('知らない操作なら null', () => {
    expect(chooseGoTo([op(1)], 'nope')).toBeNull();
  });
});

describe('scopeOf', () => {
  const edit = (model: string, after: Record<string, unknown>) => ({ model, id: 'x', before: {}, after });
  it('テーブルを動かしただけなら ER 図の操作', () => {
    expect(scopeOf('DATA_MODEL', [edit('table', { erPositionX: 1 })])).toBe('ER');
  });
  it('オブジェクトの位置・線・付箋はオブジェクトマップの操作', () => {
    expect(scopeOf('DATA_MODEL', [edit('dataObject', { positionX: 1 }), edit('dataObjectRelation', { label: 'a' })])).toBe('OBJECT_MAP');
  });
  it('オブジェクトの名前とテーブルの紐付けは両方の図の操作', () => {
    expect(scopeOf('DATA_MODEL', [edit('dataObject', { name: 'a' })])).toBeNull();
    expect(scopeOf('DATA_MODEL', [edit('table', { dataObjectId: 'a' })])).toBeNull();
    expect(scopeOf('DATA_MODEL', [{ model: 'dataObject', id: 'x', before: null, after: { positionX: 0 } }])).toBeNull();
  });
  it('ほかの図では分けない', () => {
    expect(scopeOf('DFD', [edit('dfdNode', { positionX: 1 })])).toBeNull();
  });
});

describe('scopeOf 図の設定', () => {
  it('図の名前や置き場所だけを変えた操作は、一覧の画面でも見える', () => {
    const rename = { model: 'businessFlow', id: 'x', before: { name: 'a' }, after: { name: 'b' } };
    expect(scopeOf('FLOW', [rename])).toBe('SETTINGS');
    expect(scopeOf('FLOW', [rename, { model: 'flowNode', id: 'n', before: {}, after: {} }])).toBeNull();
  });
});

describe('scopeOf 個別定義', () => {
  it('業務フローの個別定義だけを変えた操作は、業務定義シートでも見える', () => {
    expect(scopeOf('FLOW', [{ model: 'flowDefinition', id: 'x', before: { purpose: 'a' }, after: { purpose: 'b' } }])).toBe('DEFINITION');
    expect(visibleOn('p', parseTargets('DEFINITION'))).toEqual({ projectId: 'p', OR: [{ kind: 'FLOW', scope: 'DEFINITION' }] });
  });
});

describe('画面に出す操作の範囲', () => {
  it('図はその1枚、分野はプロジェクト全体、詳細の画面はその1件', () => {
    expect(visibleOn('p', parseTargets('FLOW:f1,TASK,TASK:t1'))).toEqual({
      projectId: 'p',
      OR: [
        { kind: 'FLOW', OR: [{ targetId: 'f1' }, { touches: { has: 'f1' } }] },
        { kind: 'TASK' },
        { kind: 'TASK', OR: [{ targetId: 't1' }, { touches: { has: 't1' } }] },
      ],
    });
  });
  it('フローの一覧では、図の中の操作は出さず、名前や置き場所の変更だけを出す', () => {
    expect(visibleOn('p', parseTargets('FLOW_LIST'))).toEqual({
      projectId: 'p',
      OR: [{ kind: 'FLOW_LIST' }, { kind: 'FLOW', scope: 'SETTINGS' }],
    });
  });
  it('オブジェクトマップと ER 図は、同じデータを見える操作で分ける', () => {
    expect(visibleOn('p', parseTargets('ER'))).toEqual({
      projectId: 'p',
      OR: [{ kind: 'DATA_MODEL', OR: [{ scope: 'ER' }, { scope: null }] }],
    });
  });
  it('決まりに合わない指定は受け取らない', () => {
    expect(() => parseTargets('')).toThrow();
    expect(() => parseTargets('a b')).toThrow();
  });
});
