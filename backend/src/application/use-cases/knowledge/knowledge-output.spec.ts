import { toKnowledgeGraphOutput, toKnowledgeNodeDetailOutput } from './knowledge-output';

it('グラフには文書とのつながりも入れ、件数はつながりから数える', () => {
  const node = (id: string) => ({ id, type: 'ENTITY', label: id, mentionCount: 9 }) as any;
  const mentions = [{ documentId: 'd1', nodeId: 'a' }, { documentId: 'd2', nodeId: 'a' }];
  const graph = toKnowledgeGraphOutput({ nodes: [node('a'), node('b')], edges: [], documents: [], mentions });
  expect(graph.mentions).toEqual(mentions);
  expect(graph.nodes.map((n) => n.mentionCount)).toEqual([2, 0]);
});

it('1件の詳細でも、件数は出典の数に合わせる', () => {
  const mentions = [{ id: 'm1' }, { id: 'm2' }] as any;
  const detail = toKnowledgeNodeDetailOutput({ node: { id: 'a', mentionCount: 9 } as any, mentions, outRelations: [], inRelations: [] } as any);
  expect(detail.node.mentionCount).toBe(2);
});
