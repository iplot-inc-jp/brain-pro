import { describe, expect, it } from 'vitest';
import { chainGaps, likelyTasks, movableUnder } from './issue-tree-tasks';
import type { IssueNodeKind } from './issue-tree-patterns';

const node = (id: string, parentId: string | null, kind: IssueNodeKind, extra: { recommendation?: 'ADOPT' | 'HOLD' | 'REJECT' | 'NA'; verification?: string } = {}) => ({
  id, parentId, kind, label: id, recommendation: extra.recommendation ?? 'NA' as const, verification: extra.verification ?? 'NA',
});

describe('原因 → 打ち手 → タスク の抜け', () => {
  const nodes = [
    node('問い', null, 'ISSUE'),
    node('原因A', '問い', 'CAUSE'),
    node('原因A1', '原因A', 'CAUSE'),
    node('打ち手A1', '原因A1', 'COUNTERMEASURE'),
    node('行動A1', '打ち手A1', 'ACTION'),
    node('原因B', '問い', 'CAUSE'),
    node('原因B1', '原因B', 'CAUSE'),
    node('打ち手B', '原因B', 'OPTION'),
    node('原因C', '問い', 'CAUSE'),
    node('原因C1', '原因C', 'CAUSE'),
    node('原因D', '問い', 'CAUSE', { verification: 'REJECTED' }),
    node('見送り', '原因C', 'OPTION', { recommendation: 'REJECT' }),
  ];

  it('いちばん下の原因のうち、自分にも上の原因にも打ち手が無いものを出す。否定した原因と、見送った打ち手は数えない', () => {
    expect(chainGaps(nodes, {}).causes).toEqual(['原因C1']);
  });

  it('いちばん下の打ち手のうち、自分にも上の打ち手にもタスクが無いものを出す', () => {
    expect(chainGaps(nodes, {}).actions).toEqual(['行動A1', '打ち手B']);
    expect(chainGaps(nodes, { 打ち手A1: 1 }).actions).toEqual(['打ち手B']);
    expect(chainGaps(nodes, { 行動A1: 1, 打ち手B: 2 }).actions).toEqual([]);
  });

  it('保留・見送りの打ち手の下の行動は、タスクが無くてよい', () => {
    expect(chainGaps([...nodes, node('見送りの行動', '見送り', 'ACTION')], { 行動A1: 1, 打ち手B: 1 }).actions).toEqual([]);
  });

  it('親子が輪になった壊れたデータでも止まる', () => {
    expect(chainGaps([node('x', 'y', 'CAUSE'), node('y', 'x', 'CAUSE')], {}).causes).toEqual([]);
  });
});

describe('もうあるタスクを探す', () => {
  const tasks = [
    { id: 't1', title: '1-1 朝会の録音・要約・週報の下書き' },
    { id: 't2', title: '3-2 店舗別のマスタ' },
    { id: 't3', title: '2-4 献立・調理手順の類似検索' },
    { id: 't4', title: '3-1 手順書' },
    { id: 't5', title: '3-3 担当者の判定' },
    { id: 't6', title: '3-10 出力' },
  ];
  const found = (label: string) => likelyTasks(label, tasks).map((t) => t.id);
  it('番号が書いてあれば、その番号で始まるタスクを全部選ぶ。「〜」は間も含む', () => {
    expect(found('手順と基準を全店共通にする(3-1〜3-3)')).toEqual(['t2', 't4', 't5']);
    expect(found('注文に要望を引き継ぐ(1-1・2-4)')).toEqual(['t1', 't3']);
  });
  it('言い回しが近いものを選ぶ', () => {
    expect(found('朝会の要約・週報の下書き。録音は任意')).toEqual(['t1']);
    expect(found('献立・調理手順の類似検索(9-9)')).toEqual(['t3']);
  });
  it('近いものが無ければ、選ばない', () => {
    expect(found('顧客のデータベースを、部門をまたいで共有する')).toEqual([]);
    expect(found('')).toEqual([]);
  });
});

it('つなぎ先には、自分と自分の下を出さない', () => {
  const nodes = [node('a', null, 'ISSUE'), node('b', 'a', 'CAUSE'), node('c', 'b', 'OPTION'), node('d', 'a', 'CAUSE')];
  expect(movableUnder('b', nodes).map((n) => n.id)).toEqual(['a', 'd']);
});
