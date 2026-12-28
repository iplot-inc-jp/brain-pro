/**
 * 業務フローの構造チェック（純粋関数）。
 *
 * MCP / AI がフローを組み立てたあと「矢印の向きが逆」「途中で切れている」「分岐に条件が無い」
 * といった誤りを、図を目で見なくても機械的に見つけられるようにする。
 */

export interface FlowCheckNode {
  id: string;
  type: string;
  label: string;
  roleId: string | null;
}

export interface FlowCheckEdge {
  id: string;
  sourceNodeId: string;
  targetNodeId: string;
  label?: string | null;
  condition?: string | null;
}

export type FlowIssueSeverity = 'error' | 'warning' | 'info';

export interface FlowIssue {
  code: string;
  severity: FlowIssueSeverity;
  message: string;
  nodeIds: string[];
  edgeIds: string[];
}

export interface FlowCheckResult {
  /** error が 1 件も無ければ true（warning / info は残っていてよい）。 */
  ok: boolean;
  issues: FlowIssue[];
}

export function checkFlowGraph(nodes: FlowCheckNode[], edges: FlowCheckEdge[]): FlowCheckResult {
  const issues: FlowIssue[] = [];
  const add = (
    code: string,
    severity: FlowIssueSeverity,
    message: string,
    nodeIds: string[] = [],
    edgeIds: string[] = [],
  ) => issues.push({ code, severity, message, nodeIds, edgeIds });
  const finish = () => ({ ok: !issues.some((i) => i.severity === 'error'), issues });

  if (nodes.length === 0) {
    add('EMPTY', 'warning', 'ノードがありません');
    return finish();
  }

  const byId = new Map(nodes.map((n) => [n.id, n]));
  const name = (id: string) => `「${byId.get(id)?.label ?? id}」`;
  const outgoing = new Map<string, FlowCheckEdge[]>(nodes.map((n) => [n.id, []]));
  const incoming = new Map<string, FlowCheckEdge[]>(nodes.map((n) => [n.id, []]));
  const seen = new Set<string>();

  for (const e of edges) {
    const source = byId.get(e.sourceNodeId);
    const target = byId.get(e.targetNodeId);
    if (!source || !target) {
      add('DANGLING_EDGE', 'error', '存在しないノードに接続された矢印があります', [], [e.id]);
      continue;
    }
    if (source.id === target.id) {
      add('SELF_LOOP', 'error', `${name(source.id)} が自分自身に接続されています`, [source.id], [e.id]);
      continue;
    }
    if (target.type === 'START') {
      add(
        'EDGE_INTO_START',
        'error',
        `${name(source.id)} → ${name(target.id)}: 開始ノードに矢印が入っています（向きが逆の可能性）`,
        [source.id, target.id],
        [e.id],
      );
    }
    if (source.type === 'END') {
      add(
        'EDGE_OUT_OF_END',
        'error',
        `${name(source.id)} → ${name(target.id)}: 終了ノードから矢印が出ています（向きが逆の可能性）`,
        [source.id, target.id],
        [e.id],
      );
    }
    const key = `${source.id}>${target.id}>${e.label ?? ''}>${e.condition ?? ''}`;
    if (seen.has(key)) {
      add(
        'DUPLICATE_EDGE',
        'warning',
        `${name(source.id)} → ${name(target.id)} の矢印が重複しています`,
        [source.id, target.id],
        [e.id],
      );
    }
    seen.add(key);
    outgoing.get(source.id)!.push(e);
    incoming.get(target.id)!.push(e);
  }

  const starts = nodes.filter((n) => n.type === 'START');
  if (starts.length === 0) add('NO_START', 'warning', '開始ノード（START）がありません');
  if (!nodes.some((n) => n.type === 'END')) add('NO_END', 'warning', '終了ノード（END）がありません');

  for (const node of nodes) {
    const outs = outgoing.get(node.id)!;
    const ins = incoming.get(node.id)!;
    // データストアは参照先として片側だけつながるのが普通なので、行き止まり等の対象にしない。
    const isStep = node.type !== 'DATA_STORE';
    if (outs.length === 0 && ins.length === 0) {
      if (nodes.length > 1) {
        add('ISOLATED_NODE', 'warning', `${name(node.id)} がどこにも接続されていません`, [node.id]);
      }
    } else if (isStep && outs.length === 0 && node.type !== 'END') {
      add('DEAD_END', 'warning', `${name(node.id)} の次の工程がありません（行き止まり）`, [node.id]);
    } else if (isStep && ins.length === 0 && node.type !== 'START') {
      add(
        'NO_INCOMING',
        'warning',
        `${name(node.id)} の前の工程がありません（矢印の向きが逆の可能性）`,
        [node.id],
      );
    }
    if (node.type === 'DECISION' && outs.length === 1) {
      add('DECISION_SINGLE_BRANCH', 'warning', `分岐 ${name(node.id)} の出口が 1 本しかありません`, [node.id]);
    }
    if (node.type === 'DECISION' && outs.length > 1) {
      const unlabeled = outs.filter((e) => !e.label?.trim() && !e.condition?.trim());
      if (unlabeled.length > 0) {
        add(
          'DECISION_UNLABELED_BRANCH',
          'warning',
          `分岐 ${name(node.id)} に条件が未記入の矢印が ${unlabeled.length} 本あります`,
          [node.id],
          unlabeled.map((e) => e.id),
        );
      }
    }
  }

  // 開始からたどり着けない工程（前工程なしで既に指摘したものは除く＝その下流だけを知らせる）。
  if (starts.length > 0) {
    const reached = new Set(starts.map((s) => s.id));
    const queue = [...reached];
    for (let i = 0; i < queue.length; i++) {
      for (const e of outgoing.get(queue[i])!) {
        if (reached.has(e.targetNodeId)) continue;
        reached.add(e.targetNodeId);
        queue.push(e.targetNodeId);
      }
    }
    const unreachable = nodes.filter(
      (n) => !reached.has(n.id) && n.type !== 'DATA_STORE' && incoming.get(n.id)!.length > 0,
    );
    if (unreachable.length > 0) {
      add(
        'UNREACHABLE',
        'warning',
        `開始から到達できない工程があります: ${unreachable.map((n) => name(n.id)).join('、')}`,
        unreachable.map((n) => n.id),
      );
    }
  }

  const noRole = nodes.filter((n) => !n.roleId);
  if (noRole.length > 0) {
    add(
      'NO_ROLE',
      'info',
      `担当ロール（レーン）が未設定の工程が ${noRole.length} 件あります`,
      noRole.map((n) => n.id),
    );
  }

  return finish();
}
