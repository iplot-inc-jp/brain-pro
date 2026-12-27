import { contentOf, informationMapOf, sortNodes, type FlowSource, type NodeSource } from './flow-content';

const roles = {
  sales: { id: 'sales', name: '営業', type: 'HUMAN', system: null },
  buyer: { id: 'buyer', name: '購買', type: 'HUMAN', system: null },
  ai: { id: 'ai', name: '生成AI', type: 'SYSTEM', system: null },
  core: { id: 'core', name: '基幹(夜間)', type: 'SYSTEM', system: { name: '基幹システム' } },
};
const info = (id: string, name: string, category = 'INFORMATION', files = 0) => ({ id, name, category, _count: { attachments: files } });
const memo = info('memo', '商談メモ');
const report = info('report', '日報', 'DOCUMENT', 2);
const link = (direction: 'INPUT' | 'OUTPUT', informationType: ReturnType<typeof info>) => ({ id: `${direction}-${informationType.id}`, direction, informationType });
const node = (id: string, over: Partial<NodeSource> = {}): NodeSource => ({
  id, label: id, type: 'PROCESS', order: 0, description: null, role: null, informationLinks: [], links: [], screens: [], crudMappings: [], ...over,
});
const flow = (over: Partial<FlowSource> = {}): FlowSource => ({
  id: 'f1', name: '商談', kind: 'TOBE', parentId: null, nodes: [], edges: [], incomingLinks: [], assignees: [], ...over,
});

describe('sortNodes', () => {
  it('矢印の順に並べる。分かれ道では order の小さいほうを先に、図の順番の番号が逆でも矢印に従う', () => {
    const nodes = [node('c', { order: 1 }), node('b', { order: 5 }), node('a', { order: 9 }), node('d', { order: 0 })];
    const edges = [['a', 'b'], ['a', 'c'], ['b', 'd'], ['c', 'd']].map(([sourceNodeId, targetNodeId]) => ({ sourceNodeId, targetNodeId }));
    expect(sortNodes(nodes, edges).map((n) => n.id)).toEqual(['a', 'c', 'b', 'd']);
  });
  it('戻る矢印（差し戻し）があっても、止まらずに全部並べる', () => {
    const nodes = [node('start', { order: 0 }), node('write', { order: 1 }), node('check', { order: 2 }), node('end', { order: 3 })];
    const edges = [['start', 'write'], ['write', 'check'], ['check', 'write'], ['check', 'end']].map(([sourceNodeId, targetNodeId]) => ({ sourceNodeId, targetNodeId }));
    expect(sortNodes(nodes, edges).map((n) => n.id)).toEqual(['start', 'write', 'check', 'end']);
  });
});

describe('contentOf', () => {
  it('工程を番号順に並べ、担当・入出力・画面・説明を持たせる（開始と終了は工程に数えない）', () => {
    const content = contentOf(flow({
      nodes: [
        node('s', { type: 'START', label: '商談の予定', role: roles.sales }),
        node('a', { label: '録音する', order: 1, role: roles.sales, description: 'スマホで録る', informationLinks: [link('OUTPUT', memo)], screens: [{ slug: '/memo', label: 'メモ' }] }),
        node('b', { label: '日報にする', order: 2, role: roles.ai, informationLinks: [link('INPUT', memo), link('OUTPUT', report)] }),
        node('e', { type: 'END', label: '完了', order: 3 }),
      ],
    }));
    expect(content.trigger).toBe('商談の予定');
    expect(content.steps.map((s) => [s.no, s.label, s.role?.name, s.inputs.map((i) => i.name), s.outputs.map((i) => i.name)])).toEqual([
      [1, '録音する', '営業', [], ['商談メモ']],
      [2, '日報にする', '生成AI', ['商談メモ'], ['日報']],
    ]);
    expect(content.steps[0]).toMatchObject({ nodeId: 'a', description: 'スマホで録る', screens: [{ slug: '/memo', label: 'メモ' }] });
    expect(content.steps[1].outputs[0]).toEqual({ id: 'report', name: '日報', category: 'DOCUMENT', fileCount: 2 });
  });

  it('全体の INPUT は、このフローの前の工程で作ったものを除く。OUTPUT は作ったもの全部', () => {
    const content = contentOf(flow({
      nodes: [
        node('a', { order: 1, informationLinks: [link('INPUT', info('plan', '計画')), link('OUTPUT', memo)] }),
        node('b', { order: 2, informationLinks: [link('INPUT', memo), link('INPUT', info('plan', '計画')), link('OUTPUT', report)] }),
      ],
    }));
    expect(content.inputs.map((i) => i.name)).toEqual(['計画']);
    expect(content.outputs.map((i) => i.name)).toEqual(['商談メモ', '日報']);
  });

  it('担当は、工程の多い人の役割から。システムは、つないだシステムの名前で出す', () => {
    const content = contentOf(flow({
      nodes: [
        node('a', { order: 1, role: roles.sales }), node('b', { order: 2, role: roles.buyer }), node('c', { order: 3, role: roles.buyer }),
        node('d', { order: 4, role: roles.core }), node('e', { order: 5, role: roles.ai }),
      ],
    }));
    expect(content.owners).toEqual([{ roleId: 'buyer', name: '購買' }, { roleId: 'sales', name: '営業' }]);
    expect(content.systems).toEqual(['基幹システム', '生成AI']);
  });

  it('前後の業務フローを、自分のリンクと、ほかのフローから来るリンクの両方から出す', () => {
    const content = contentOf(flow({
      nodes: [node('a', { links: [{ direction: 'OUTPUT', targetFlow: { id: 'f2', name: '設計' } }, { direction: 'INPUT', targetFlow: { id: 'f0', name: '引合' } }] })],
      incomingLinks: [
        { direction: 'OUTPUT', node: { flow: { id: 'f9', name: '訪問計画' } } },
        { direction: 'INPUT', node: { flow: { id: 'f2', name: '設計' } } },
      ],
    }));
    expect(content.previousFlows).toEqual([{ flowId: 'f0', name: '引合' }, { flowId: 'f9', name: '訪問計画' }]);
    expect(content.nextFlows).toEqual([{ flowId: 'f2', name: '設計' }]);
  });

  it('工程が無ければ、空で返す', () => {
    expect(contentOf(flow())).toEqual({ trigger: null, owners: [], systems: [], inputs: [], outputs: [], previousFlows: [], nextFlows: [], people: [], steps: [] });
  });
});

describe('informationMapOf', () => {
  const making = flow({
    nodes: [
      node('a', { label: '下書き', order: 1, role: roles.ai, informationLinks: [link('OUTPUT', report)] }),
      node('b', { label: '確かめる', order: 2, role: roles.sales, informationLinks: [link('INPUT', report), link('OUTPUT', report)] }),
      node('c', { label: 'メモを見る', order: 3, role: roles.sales, informationLinks: [link('INPUT', memo)] }),
    ],
  });

  it('はじめて出す工程が「作成」、すでにあるものを出す工程が「更新」、受け取る工程が「参照」になる', () => {
    const map = informationMapOf(making, []);
    expect(map.cols).toEqual([{ roleId: 'ai', name: '生成AI', type: 'SYSTEM' }, { roleId: 'sales', name: '営業', type: 'HUMAN' }]);
    expect(map.rows.map((row) => [row.name, row.cells.map((c) => [c.roleId, c.tags])])).toEqual([
      ['日報', [['ai', ['C']], ['sales', ['R', 'U']]]],
      ['商談メモ', [['sales', ['R']]]],
    ]);
    expect(map.rows[0].cells[1].from).toEqual([{ no: 2, label: '確かめる', tag: 'R' }, { no: 2, label: '確かめる', tag: 'U' }]);
  });

  it('同じ種類（現状・これから）のほかの業務フローで、作っているか使っているかを出す', () => {
    const other = (id: string, kind: 'ASIS' | 'TOBE', direction: 'INPUT' | 'OUTPUT') =>
      flow({ id, name: id, kind, nodes: [node(`${id}-n`, { role: roles.buyer, informationLinks: [link(direction, report)] })] });
    const map = informationMapOf(making, [making, other('請求', 'TOBE', 'INPUT'), other('見積', 'TOBE', 'OUTPUT'), other('昔のやり方', 'ASIS', 'OUTPUT')]);
    expect(map.rows[0].elsewhere).toEqual([
      { flowId: '請求', name: '請求', tags: ['R'], sameWork: false },
      { flowId: '見積', name: '見積', tags: ['C'], sameWork: false },
    ]);
  });

  it('全体の図と、その中の詳しい図は、同じ仕事を描いたものとして印を付ける', () => {
    const outputs = (id: string, parentId: string | null) =>
      flow({ id, name: id, parentId, nodes: [node(`${id}-n`, { role: roles.buyer, informationLinks: [link('OUTPUT', report)] })] });
    const own = { ...making, parentId: '全体' };
    const map = informationMapOf(own, [own, outputs('全体', null), outputs('となり', '全体'), outputs('さらに詳しく', 'f1')]);
    expect(map.rows[0].elsewhere.map((e) => [e.name, e.sameWork])).toEqual([['全体', true], ['となり', false], ['さらに詳しく', true]]);
  });

  it('CRUD表に登録したテーブルも行になる。情報とつないだテーブルは、その情報の行にまとめる', () => {
    const crud = (operation: string, table: object) => ({ operation, role: roles.sales, column: { table } }) as NodeSource['crudMappings'][number];
    const orders = { id: 't1', name: 'orders', displayName: '受注台帳', informationTypeId: null };
    const map = informationMapOf(flow({
      nodes: [node('a', { label: '登録', role: roles.sales, informationLinks: [link('INPUT', report)], crudMappings: [
        crud('CREATE', orders), crud('CREATE', orders), crud('DELETE', orders), crud('UPDATE', { ...orders, id: 't2', name: 'reports', informationTypeId: 'report' }),
      ] })],
    }), []);
    expect(map.rows.map((r) => [r.kind, r.id, r.name, r.cells[0].tags])).toEqual([['INFORMATION', 'report', '日報', ['R', 'U']], ['TABLE', 't1', '受注台帳', ['C', 'D']]]);
  });

  it('分かれ道のどちらで作っても「作成」。前の工程で作ったものだけを「更新」とみなす', () => {
    const out = [link('OUTPUT', memo)];
    const map = informationMapOf(flow({
      nodes: [
        node('q', { type: 'DECISION', order: 0, role: roles.sales }),
        node('record', { order: 1, role: roles.sales, informationLinks: out }),
        node('type', { order: 2, role: roles.buyer, informationLinks: out }),
        node('fix', { order: 3, role: roles.ai, informationLinks: out }),
      ],
      edges: [['q', 'record'], ['q', 'type'], ['record', 'fix'], ['type', 'fix'], ['fix', 'record']].map(([sourceNodeId, targetNodeId]) => ({ sourceNodeId, targetNodeId })),
    }), []);
    expect(map.rows[0].cells.map((c) => [c.roleId, c.tags])).toEqual([['sales', ['C']], ['buyer', ['C']], ['ai', ['U']]]);
  });

  it('INPUT/OUTPUT と同じ名前のテーブルは、別の行にせず1行にまとめる', () => {
    const map = informationMapOf(flow({
      nodes: [node('a', { role: roles.ai, informationLinks: [link('OUTPUT', report)], crudMappings: [
        { operation: 'READ', role: roles.sales, column: { table: { id: 't9', name: 'daily_reports', displayName: ' 日報', informationTypeId: null } } },
      ] })],
    }), []);
    expect(map.rows.map((r) => [r.kind, r.name, r.cells.map((c) => c.tags)])).toEqual([['INFORMATION', '日報', [['C'], ['R']]]]);
  });

  it('担当の決まっていない工程は、担当なしの列にまとめる', () => {
    const map = informationMapOf(flow({ nodes: [node('a', { informationLinks: [link('OUTPUT', memo)] })] }), []);
    expect(map.cols).toEqual([{ roleId: null, name: '担当なし', type: 'OTHER' }]);
  });
});
