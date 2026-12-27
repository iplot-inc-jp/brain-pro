import { describe, expect, it } from 'vitest';
import { clearOfNodes, isOnNode, notesFollowingNodes } from './flow-notes-follow';

const node = (id: string, x: number, y: number) => ({ id, x, y, width: 156, height: 52 });
const before = [node('check', 460, 170), node('calc', 860, 170), node('fax', 1260, 170)];
const after = new Map([
  ['check', { x: 622, y: 200 }],
  ['calc', { x: 1174, y: 200 }],
  ['fax', { x: 1726, y: 200 }],
]);

describe('notesFollowingNodes（整形で付箋を工程に付いて行かせる）', () => {
  it('付箋は一番近い工程と同じだけ動き、別の工程に重ならない', () => {
    const notes = [
      { id: 'n1', x: 460, y: 246, width: 200, height: 96 },
      { id: 'n2', x: 1260, y: 246, width: 200, height: 96 },
    ];
    expect(notesFollowingNodes(notes, before, after)).toEqual([
      { id: 'n1', positionX: 622, positionY: 276 },
      { id: 'n2', positionX: 1726, positionY: 276 },
    ]);
  });

  it('近さは中心ではなく、すき間で決める（横に長い付箋でも真上の工程に付く）', () => {
    const wide = { id: 'w', x: 460, y: 230, width: 390, height: 60 };
    expect(notesFollowingNodes([wide], before, after)[0].positionX).toBe(460 + 162);
  });

  it('囲みは、中に入っていた工程が全部入る大きさに直す', () => {
    const scope = { id: 's', x: 440, y: 150, width: 600, height: 100, scope: true };
    expect(notesFollowingNodes([scope], before, after)).toEqual([
      { id: 's', positionX: 602, positionY: 180, width: 752, height: 100 },
    ]);
  });

  it('工程が動かなければ何もしない', () => {
    const still = new Map(before.map((n) => [n.id, { x: n.x, y: n.y }]));
    const notes = [
      { id: 'n1', x: 460, y: 246, width: 200, height: 96 },
      { id: 's', x: 440, y: 150, width: 600, height: 100, scope: true },
    ];
    expect(notesFollowingNodes(notes, before, still)).toEqual([]);
    expect(notesFollowingNodes(notes, [], new Map())).toEqual([]);
  });
});

describe('clearOfNodes（縦横を切り替えたときに付箋を工程の外へ出す）', () => {
  const step = node('fax', 100, 100);
  const note = { id: 'n', x: 220, y: 90, width: 200, height: 96 };

  it('重なっていたら、近い側へ工程の外まで動かす', () => {
    expect(clearOfNodes(note, [step])).toEqual({ x: 266, y: 90 });
    expect(isOnNode({ ...note, ...clearOfNodes(note, [step]) }, [step])).toBe(false);
  });

  it('逃げた先に別の工程があれば、空いている側へ出す', () => {
    const to = clearOfNodes(note, [step, node('next', 300, 100)]);
    expect(isOnNode({ ...note, ...to }, [step, node('next', 300, 100)])).toBe(false);
  });

  it('重なっていなければ動かさない', () => {
    expect(clearOfNodes({ ...note, x: 400 }, [step])).toEqual({ x: 400, y: 90 });
  });
});
