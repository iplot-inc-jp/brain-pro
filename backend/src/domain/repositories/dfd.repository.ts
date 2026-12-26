import { DfdDiagram } from '../entities/dfd-diagram.entity';
import { DfdNode } from '../entities/dfd-node.entity';
import { DfdFlow } from '../entities/dfd-flow.entity';

export const DFD_REPOSITORY = Symbol('DFD_REPOSITORY');

export interface DfdGraph {
  diagram: DfdDiagram;
  nodes: DfdNode[];
  flows: DfdFlow[];
}

/** 図の一覧の1行 */
export interface DfdDiagramSummary {
  diagram: DfdDiagram;
  flowName: string | null;
  nodeCount: number;
}

/** 第2レベル生成のソース：業務フロー(FlowNode/FlowEdge) の素材 */
export interface SourceFlowNode {
  id: string;
  type: string;
  label: string;
  output: string | null;
}

export interface SourceFlowEdge {
  id: string;
  sourceNodeId: string;
  targetNodeId: string;
  label: string | null;
}

export interface SourceFlowGraph {
  nodes: SourceFlowNode[];
  edges: SourceFlowEdge[];
}

/**
 * 第1レベル生成のソース：FlowNodeLink を flow→flow に畳んだもの。
 * direction を保持し、INPUT/OUTPUT で source/target の向きを正しく決める。
 * - OUTPUT: nodeFlowId（このノードの所属フロー） → targetFlowId
 * - INPUT : targetFlowId → nodeFlowId
 */
export interface SourceFlowLink {
  direction: 'INPUT' | 'OUTPUT';
  nodeFlowId: string;
  targetFlowId: string;
  label: string | null;
}

export interface IDfdRepository {
  /** project + flow（null=プロジェクト全体の図。追加の図は含まない）で図グラフを取得 */
  findGraphByProjectFlow(projectId: string, flowId: string | null): Promise<DfdGraph | null>;
  /** diagramId で図グラフを取得 */
  findGraphByDiagramId(diagramId: string): Promise<DfdGraph | null>;
  findDiagramById(id: string): Promise<DfdDiagram | null>;
  createDiagram(d: DfdDiagram): Promise<void>;
  /** プロジェクト全体の図の find-or-create。同時に呼ばれても1枚だけ作り、競合時は既存を返す */
  findOrCreateMainDiagram(d: DfdDiagram): Promise<DfdGraph>;
  /** 全体の図・追加の図・業務フローの図の順の一覧（何も作らない） */
  listDiagrams(projectId: string): Promise<DfdDiagramSummary[]>;
  /** 追加の図を末尾に作る。copyFromId の図があれば、ノード・矢印・付箋・画像を写す */
  createExtraDiagram(d: DfdDiagram, copyFromId?: string | null): Promise<DfdGraph>;
  updateDiagram(d: DfdDiagram): Promise<void>;
  /** 図と、図を指しているが DB の連鎖削除が効かない行（共有リンク・画像・ノードの添付）を消す */
  deleteDiagram(id: string): Promise<void>;
  saveNode(n: DfdNode): Promise<void>;
  findNodeById(id: string): Promise<DfdNode | null>;
  deleteNode(id: string): Promise<void>;
  saveFlow(f: DfdFlow): Promise<void>;
  findFlowById(id: string): Promise<DfdFlow | null>;
  deleteFlow(id: string): Promise<void>;
  bulkSavePositions(
    diagramId: string,
    positions: { id: string; positionX: number; positionY: number }[],
  ): Promise<void>;
  /** 第2レベル生成のための業務フロー素材（FlowNode/FlowEdge） */
  findSourceFlowGraph(flowId: string): Promise<SourceFlowGraph>;
  /** 第1レベル生成のための FlowNodeLink 素材（flow→flow に畳む） */
  findProjectLinkSource(projectId: string): Promise<SourceFlowLink[]>;
  generateId(): string;
}
