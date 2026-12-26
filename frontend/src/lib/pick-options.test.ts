import { describe, expect, it } from 'vitest';
import { flowOptions, objectOptions, stakeholderOptions, treeOptions } from './pick-options';

describe('選ぶ欄の候補', () => {
  it('人は、所属と役割でも探せる', () => {
    expect(stakeholderOptions([{ id: 's1', name: '山田', affiliation: '営業部', role: '部長' }, { id: 's2', name: '佐藤' }])).toEqual([
      { value: 's1', label: '山田', full: '山田（営業部）', sub: '営業部 / 部長' },
      { value: 's2', label: '佐藤', full: '佐藤', sub: null },
    ]);
  });

  it('オブジェクトは、ひもづくテーブルの名前でも探せる', () => {
    expect(objectOptions([{ id: 'o1', name: '受注', tables: [{ name: 'orders', displayName: '受注表' }, { name: 'order_lines', displayName: null }] }])[0].sub).toBe('受注表、order_lines');
  });

  it('子は親のすぐ下に字下げし、親の名前を添える。親が一覧にないものは一番上に出す', () => {
    const rows = [
      { id: 'c', name: '子', parentId: 'a' },
      { id: 'a', name: '親', parentId: null },
      { id: 'x', name: '迷子', parentId: 'なし' },
    ];
    expect(treeOptions(rows).map((o) => [o.value, o.depth, o.sub])).toEqual([['a', 0, null], ['c', 1, '親'], ['x', 0, null]]);
  });

  it('業務フローは ASIS、TOBE の順に並べる', () => {
    expect(flowOptions([{ id: 't', name: '新', kind: 'TOBE' }, { id: 'a', name: '今', kind: 'ASIS' }]).map((o) => [o.value, o.sub])).toEqual([['a', 'ASIS'], ['t', 'TOBE']]);
  });
});
