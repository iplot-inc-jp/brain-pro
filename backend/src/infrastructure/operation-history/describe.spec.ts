import { describeChanges } from './describe';
import type { RowChange } from './changes';

const made = (model: string, id: string, row: Record<string, unknown>): RowChange => ({ model, id, before: null, after: { id, ...row } });
const gone = (model: string, id: string, row: Record<string, unknown>): RowChange => ({ model, id, before: { id, ...row }, after: null });
const edited = (model: string, id: string, before: Record<string, unknown>, after: Record<string, unknown>): RowChange => ({ model, id, before, after });

describe('describeChanges', () => {
  const names = new Map([['a', '見積'], ['b', '受注']]);

  it('足したものを名前で言う', () => {
    expect(describeChanges([made('dfdNode', 'n', { label: '出荷' })], names)).toBe('「出荷」を追加');
  });

  it('消したときは、道連れの線ではなく本体を言う', () => {
    const changes = [gone('dfdFlow', 'f', { dataItem: '伝票' }), gone('dfdNode', 'a', { label: '見積' })];
    expect(describeChanges(changes, names)).toBe('「見積」を削除');
  });

  it('動かしただけなら数で言う', () => {
    const one = edited('dfdNode', 'a', { positionX: 0 }, { positionX: 9 });
    const two = edited('dfdNode', 'b', { positionY: 0 }, { positionY: 9 });
    expect(describeChanges([one], names)).toBe('「見積」を移動');
    expect(describeChanges([one, two], names)).toBe('2個を移動');
  });

  it('名前の変更は前と後を言う', () => {
    expect(describeChanges([edited('dfdNode', 'a', { label: '見積' }, { label: '概算見積' })], names)).toBe(
      '「見積」を「概算見積」に変更',
    );
  });

  it('線を引いたときは線と言う', () => {
    expect(describeChanges([made('dfdFlow', 'f', { dataItem: '' })], names)).toBe('線を追加');
  });

  it('長い名前は途中で切る', () => {
    const label = 'あ'.repeat(40);
    expect(describeChanges([made('issueNode', 'n', { label })], names)).toBe(`「${'あ'.repeat(20)}…」を追加`);
  });

  it('いろいろ混ざったら内訳を数で言う', () => {
    const changes = [
      made('dfdNode', 'x', { label: 'X' }),
      made('dfdNode', 'y', { label: 'Y' }),
      gone('dfdNode', 'a', { label: '見積' }),
    ];
    expect(describeChanges(changes, names)).toBe('2個を追加、1個を削除');
  });

  it('そのほかの項目は「を編集」', () => {
    expect(describeChanges([edited('dfdNode', 'a', { number: null }, { number: '1' })], names)).toBe('「見積」を編集');
  });

  it('DFD のデータストアと一緒に変わったオブジェクトは、二重に数えない', () => {
    const changes = [made('dataObject', 'o', { name: '台帳' }), made('dfdNode', 'n', { label: '台帳' })];
    expect(describeChanges(changes, names)).toBe('「台帳」を追加');
  });

  it('一覧の1件は、変えた項目の名前まで言う', () => {
    expect(describeChanges([edited('task', 'a', { dueDate: null }, { dueDate: '2026-12-28' })], names)).toBe('「見積」の期限を変更');
    expect(describeChanges([edited('meetingOccurrence', 'a', { minutes: '' }, { minutes: 'x' })], names)).toBe('「見積」の議事録を変更');
  });

  it('名前の無いものは、何なのかを言う', () => {
    expect(describeChanges([made('taskComment', 'c', { body: '確認しました', taskId: 'a' })], names)).toBe('コメントを追加');
    expect(describeChanges([edited('projectCharter', 'c', { purpose: '' }, { purpose: 'x' })], names)).toBe('背景・目的を編集');
    expect(describeChanges([gone('crudMapping', 'c', {}), gone('crudMapping', 'd', {})], names)).toBe('CRUDの対応を2件削除');
  });

  it('消したものに付いて消えたものは、数えない', () => {
    const changes = [
      gone('task', 'a', { title: '見積' }),
      gone('task', 'k', { title: '子', parentId: 'a' }),
      gone('taskComment', 'c', { taskId: 'k' }),
      edited('gapItem', 'g', { taskId: 'a' }, { taskId: null }),
    ];
    expect(describeChanges(changes, names)).toBe('「見積」を削除');
  });
});
