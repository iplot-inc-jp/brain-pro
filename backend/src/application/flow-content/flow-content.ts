/**
 * フロー図（工程・矢印・担当・入出力・画面・CRUD表）から、業務の定義と情報の地図を組み立てる。
 * 個別定義・業務定義シート・情報の地図・MCP は、どれもここで作ったものを見せる。
 * 名前を写して保存すると、図やマスタを直したときに食い違うので、保存はしない。
 */
interface RoleSource {
  id: string;
  name: string;
  type: string;
  system?: { name: string } | null;
}
interface InformationSource {
  id: string;
  name: string;
  category: string;
  _count: { attachments: number };
}
type Direction = 'INPUT' | 'OUTPUT';

export interface NodeSource {
  id: string;
  label: string;
  type: string;
  order: number;
  description: string | null;
  role: RoleSource | null;
  informationLinks: { id: string; direction: Direction; informationType: InformationSource }[];
  links: { direction: Direction; targetFlow: { id: string; name: string } }[];
  screens: { slug: string; label: string | null }[];
  crudMappings: {
    operation: string;
    role: RoleSource;
    column: { table: { id: string; name: string; displayName: string | null; informationTypeId: string | null } };
  }[];
}
export interface EdgeSource {
  sourceNodeId: string;
  targetNodeId: string;
}
export interface FlowSource {
  id: string;
  name: string;
  kind: string;
  parentId: string | null;
  nodes: NodeSource[];
  edges: EdgeSource[];
  /** ほかの業務フローから、このフローへ向けたリンク */
  incomingLinks: { direction: Direction; node: { flow: { id: string; name: string } } }[];
  assignees: { stakeholder: { name: string } }[];
}

export interface FlowInformation {
  id: string;
  name: string;
  category: string;
  /** 付いている見本などのファイルの数 */
  fileCount: number;
}
export interface FlowStep {
  nodeId: string;
  no: number;
  label: string;
  description: string | null;
  type: string;
  role: { id: string; name: string; type: string } | null;
  inputs: FlowInformation[];
  outputs: FlowInformation[];
  screens: { slug: string; label: string | null }[];
}
interface FlowRef {
  flowId: string;
  name: string;
}
export interface FlowContent {
  /** 何をきっかけに始まるか（開始の名前） */
  trigger: string | null;
  /** 工程の多い順 */
  owners: { roleId: string; name: string }[];
  systems: string[];
  /** 外から受け取るもの（このフローの前の工程で作ったものは除く） */
  inputs: FlowInformation[];
  outputs: FlowInformation[];
  previousFlows: FlowRef[];
  nextFlows: FlowRef[];
  /** 業務フローに付けた担当者 */
  people: string[];
  steps: FlowStep[];
}

const isStart = (node: NodeSource) => node.type === 'START';
const isStep = (node: NodeSource) => node.type !== 'START' && node.type !== 'END';
const uniqueBy = <T>(items: T[], key: (item: T) => string): T[] => Array.from(new Map(items.map((item) => [key(item), item]).reverse() as [string, T][]).values()).reverse();
const informationOf = ({ id, name, category, _count }: InformationSource): FlowInformation => ({ id, name, category, fileCount: _count.attachments });

type Ordered = { id: string; order: number };

/** 前へ戻る矢印（差し戻し）を除く。始まりから番号の小さい順にたどり、いま通っている道の途中へ向かう矢印を、戻りとみなす */
function forwardEdges(nodes: Ordered[], edges: EdgeSource[]): EdgeSource[] {
  const byOrder = [...nodes].sort((a, b) => a.order - b.order);
  const place = new Map(byOrder.map((node, index) => [node.id, index]));
  const next = new Map<string, EdgeSource[]>(nodes.map((node) => [node.id, []]));
  for (const edge of edges) if (place.has(edge.targetNodeId)) next.get(edge.sourceNodeId)?.push(edge);
  next.forEach((list) => list.sort((a, b) => place.get(a.targetNodeId)! - place.get(b.targetNodeId)!));

  const forward: EdgeSource[] = [];
  const state = new Map<string, 'passing' | 'done'>();
  const visit = (id: string) => {
    state.set(id, 'passing');
    for (const edge of next.get(id)!) {
      if (state.get(edge.targetNodeId) === 'passing') continue;
      forward.push(edge);
      if (!state.has(edge.targetNodeId)) visit(edge.targetNodeId);
    }
    state.set(id, 'done');
  };
  const entered = new Set(edges.map((edge) => edge.targetNodeId));
  for (const { id } of [...byOrder.filter((node) => !entered.has(node.id)), ...byOrder]) if (!state.has(id)) visit(id);
  return forward;
}

/** 矢印の順に並べる。分かれ道では番号の小さいほうを先に */
export function sortNodes<Node extends Ordered>(nodes: Node[], edges: EdgeSource[]): Node[] {
  const left = new Map(nodes.map((node) => [node.id, node]));
  const waiting = new Map(nodes.map((node) => [node.id, new Set<string>()]));
  for (const { sourceNodeId, targetNodeId } of forwardEdges(nodes, edges)) waiting.get(targetNodeId)!.add(sourceNodeId);
  const sorted: Node[] = [];
  while (left.size > 0) {
    const ready = Array.from(left.values()).filter((node) => waiting.get(node.id)!.size === 0);
    const next = ready.reduce((a, b) => (b.order < a.order ? b : a));
    sorted.push(next);
    left.delete(next.id);
    waiting.forEach((before) => before.delete(next.id));
  }
  return sorted;
}

/** それぞれの工程より前にある工程。戻る矢印は数えない。矢印の無い図では、並び順で前にあるもの全部 */
function nodesBefore(sorted: { id: string }[], edges: EdgeSource[]): Map<string, Set<string>> {
  const at = new Map(sorted.map((node, index) => [node.id, index]));
  const before = new Map<string, Set<string>>();
  for (const { id } of sorted) {
    const from =
      edges.length === 0
        ? sorted.slice(0, at.get(id)).map((node) => node.id)
        : edges.filter((e) => e.targetNodeId === id && (at.get(e.sourceNodeId) ?? Infinity) < at.get(id)!).map((e) => e.sourceNodeId);
    before.set(id, new Set(from.flatMap((one) => [one, ...(before.get(one) ?? [])])));
  }
  return before;
}

const linked = (node: NodeSource, direction: Direction) =>
  uniqueBy(node.informationLinks.filter((link) => link.direction === direction).map((link) => informationOf(link.informationType)), (i) => i.id);

export function contentOf(flow: FlowSource): FlowContent {
  const nodes = sortNodes(flow.nodes, flow.edges);
  const steps = nodes.filter(isStep);

  const counts = new Map<string, { roleId: string; name: string; steps: number }>();
  for (const { role } of steps) {
    if (!role || role.type === 'SYSTEM') continue;
    const at = counts.get(role.id) ?? { roleId: role.id, name: role.name, steps: 0 };
    at.steps += 1;
    counts.set(role.id, at);
  }

  const made = new Set<string>();
  const inputs: FlowInformation[] = [];
  for (const node of nodes) {
    inputs.push(...linked(node, 'INPUT').filter((i) => !made.has(i.id)));
    linked(node, 'OUTPUT').forEach((i) => made.add(i.id));
  }

  const toRef = ({ id, name }: { id: string; name: string }): FlowRef => ({ flowId: id, name });
  const neighbours = (own: Direction, theirs: Direction) =>
    uniqueBy(
      [
        ...nodes.flatMap((node) => node.links.filter((link) => link.direction === own).map((link) => toRef(link.targetFlow))),
        ...flow.incomingLinks.filter((link) => link.direction === theirs).map((link) => toRef(link.node.flow)),
      ].filter((ref) => ref.flowId !== flow.id),
      (ref) => ref.flowId,
    );

  return {
    trigger: nodes.filter(isStart).map((node) => node.label.trim()).filter(Boolean).join(' / ') || null,
    owners: Array.from(counts.values()).sort((a, b) => b.steps - a.steps).map(({ roleId, name }) => ({ roleId, name })),
    systems: Array.from(new Set(nodes.flatMap(({ role }) => (role?.type === 'SYSTEM' ? [role.system?.name ?? role.name] : [])))),
    inputs: uniqueBy(inputs, (i) => i.id),
    outputs: uniqueBy(nodes.flatMap((node) => linked(node, 'OUTPUT')), (i) => i.id),
    previousFlows: neighbours('INPUT', 'OUTPUT'),
    nextFlows: neighbours('OUTPUT', 'INPUT'),
    people: flow.assignees.map((assignee) => assignee.stakeholder.name),
    steps: steps.map((node, index) => ({
      nodeId: node.id,
      no: index + 1,
      label: node.label,
      description: node.description,
      type: node.type,
      role: node.role && { id: node.role.id, name: node.role.name, type: node.role.type },
      inputs: linked(node, 'INPUT'),
      outputs: linked(node, 'OUTPUT'),
      screens: node.screens.map(({ slug, label }) => ({ slug, label })),
    })),
  };
}

/** C=作成 R=参照 U=更新 D=削除 */
export type MapTag = 'C' | 'R' | 'U' | 'D';
const TAGS: MapTag[] = ['C', 'R', 'U', 'D'];
const OPERATIONS: Record<string, MapTag> = { CREATE: 'C', READ: 'R', UPDATE: 'U', DELETE: 'D' };

export interface MapCell {
  roleId: string | null;
  tags: MapTag[];
  /** どの工程からそう言えるか */
  from: { no: number | null; label: string; tag: MapTag }[];
}
export interface MapRow {
  kind: 'INFORMATION' | 'TABLE';
  id: string;
  name: string;
  category: string | null;
  fileCount: number;
  cells: MapCell[];
  /**
   * 同じ種類（現状・これから）の、ほかの業務フローでの扱い。
   * sameWork は、全体の図とその中の詳しい図の間柄。同じ仕事を描いているので、両方で作っていても二重ではない
   */
  elsewhere: (FlowRef & { tags: MapTag[]; sameWork: boolean })[];
}
export interface InformationMap {
  cols: { roleId: string | null; name: string; type: string }[];
  rows: MapRow[];
}

const NO_ROLE = { id: null, name: '担当なし', type: 'OTHER' };

function mapWithin(flow: FlowSource) {
  const cols = new Map<string | null, InformationMap['cols'][number]>();
  const rows = new Map<string, MapRow>();
  const note = (row: Omit<MapRow, 'cells' | 'elsewhere'>, role: RoleSource | null, tag: MapTag, no: number | null, label: string) => {
    const by = role ?? NO_ROLE;
    if (!cols.has(by.id)) cols.set(by.id, { roleId: by.id, name: by.name, type: by.type });
    const key = `${row.kind}:${row.id}`;
    const at = rows.get(key) ?? { ...row, cells: [], elsewhere: [] };
    rows.set(key, at);
    let cell = at.cells.find((c) => c.roleId === by.id);
    if (!cell) at.cells.push((cell = { roleId: by.id, tags: [], from: [] }));
    if (!cell.tags.includes(tag)) cell.tags = TAGS.filter((t) => t === tag || cell!.tags.includes(t));
    if (!cell.from.some((f) => f.no === no && f.label === label && f.tag === tag)) cell.from.push({ no, label, tag });
  };

  const sorted = sortNodes(flow.nodes, flow.edges);
  const before = nodesBefore(sorted, flow.edges);
  // この情報が出てくる工程
  const seen = new Map<string, Set<string>>();
  let no = 0;
  const nodes = sorted.map((node) => ({ node, no: isStep(node) ? ++no : null }));
  for (const { node, no: at } of nodes) {
    const steps = (id: string) => seen.get(id) ?? seen.set(id, new Set()).get(id)!;
    for (const i of linked(node, 'INPUT')) {
      note({ kind: 'INFORMATION', ...i }, node.role, 'R', at, node.label);
      steps(i.id).add(node.id);
    }
    for (const i of linked(node, 'OUTPUT')) {
      const existed = steps(i.id).has(node.id) || Array.from(steps(i.id)).some((id) => before.get(node.id)!.has(id));
      note({ kind: 'INFORMATION', ...i }, node.role, existed ? 'U' : 'C', at, node.label);
      steps(i.id).add(node.id);
    }
  }
  const information = Array.from(rows.values());
  for (const { node, no: at } of nodes) {
    for (const { operation, role, column: { table } } of node.crudMappings) {
      const tag = OPERATIONS[operation];
      if (!tag) continue;
      const name = (table.displayName || table.name).trim();
      const same = information.find((row) => row.id === table.informationTypeId) ?? information.find((row) => row.name.trim() === name);
      const row = same ?? { kind: 'TABLE' as const, id: table.id, name, category: null, fileCount: 0 };
      note(row, role, tag, at, node.label);
    }
  }
  return { cols: Array.from(cols.values()), rows };
}

/** 情報ごとに、だれが作り、だれが使い、だれが直すか。others には同じプロジェクトの業務フローを渡す */
export function informationMapOf(flow: FlowSource, others: FlowSource[]): InformationMap {
  const { cols, rows } = mapWithin(flow);
  const parentOf = new Map([flow, ...others].map(({ id, parentId }) => [id, parentId]));
  const isInside = (id: string, outer: string) => {
    const seen = new Set<string>();
    for (let at = parentOf.get(id); at && !seen.has(at); at = parentOf.get(at)) {
      if (at === outer) return true;
      seen.add(at);
    }
    return false;
  };
  for (const other of others) {
    if (other.id === flow.id || other.kind !== flow.kind) continue;
    const sameWork = isInside(flow.id, other.id) || isInside(other.id, flow.id);
    mapWithin(other).rows.forEach((theirs, key) => {
      const tags = TAGS.filter((tag) => theirs.cells.some((cell) => cell.tags.includes(tag)));
      rows.get(key)?.elsewhere.push({ flowId: other.id, name: other.name, tags, sameWork });
    });
  }
  return { cols, rows: Array.from(rows.values()) };
}
