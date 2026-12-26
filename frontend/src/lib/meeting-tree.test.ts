import { describe, expect, it } from 'vitest';
import { meetingTree } from './meeting-tree';

const held = (id: string, meetingId: string | null, day: string | null) => ({ id, meetingId, title: id, heldAt: day && `2026-${day}T01:00:00.000Z` });
const doc = (id: string, meetingId: string, occurrenceId: string | null) => ({ id, meetingId, occurrenceId, title: id });
const names = (tree: ReturnType<typeof meetingTree>) =>
  tree.map((b) => [b.meeting?.name ?? null, b.held.map((h) => [h.occurrence.id, ...h.docs.map((d) => d.id)]), b.loose.map((d) => d.id)]);

describe('meetingTree', () => {
  it('会議体の順に、開いた会議を新しい順に並べ、資料をその回の下に置く', () => {
    const tree = meetingTree(
      [{ id: 'm2', name: '見学', order: 2 }, { id: 'm1', name: '定例', order: 1 }],
      [held('o1', 'm1', '11-10'), held('o2', 'm1', '12-10'), held('o3', 'm1', null)],
      [doc('d1', 'm1', 'o1'), doc('d2', 'm1', null)],
    );
    expect(names(tree)).toEqual([
      ['定例', [['o2'], ['o1', 'd1'], ['o3']], ['d2']],
      ['見学', [], []],
    ]);
  });

  it('会議体の無い会議は、最後にまとめる', () => {
    expect(names(meetingTree([{ id: 'm1', name: '定例' }], [held('o1', null, '12-01'), held('o2', 'gone', '12-02')], []))).toEqual([
      ['定例', [], []],
      [null, [['o2'], ['o1']], []],
    ]);
  });

  it('会議の会議体があとから変わっても、資料は一覧から消えない', () => {
    const tree = meetingTree([{ id: 'm1', name: '定例' }, { id: 'm2', name: '見学' }], [held('o1', 'm2', '12-01')], [doc('d1', 'm1', 'o1')]);
    expect(names(tree)).toEqual(expect.arrayContaining([['定例', [], ['d1']], ['見学', [['o1']], []]]));
  });
});
