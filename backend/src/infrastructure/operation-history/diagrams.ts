import type { DiagramKind } from './routes';
import { modelFields } from './schema';

export interface DiagramTarget {
  projectId: string;
  targetId: string;
}
export interface DiagramModel {
  model: string;
  where: (target: DiagramTarget) => object;
  /** この項目だけを見る。ほかの画面のもの（タスクなど）から、図とのつながりだけを戻すため */
  only?: string[];
}

const byDiagram = ({ targetId }: DiagramTarget) => ({ diagramId: targetId });
const byProject = ({ projectId }: DiagramTarget) => ({ projectId });
const byTree = ({ targetId }: DiagramTarget) => ({ treeId: targetId });
const byFlow = ({ targetId }: DiagramTarget) => ({ flowId: targetId });
const elements = (diagramKind: string): DiagramModel => ({
  model: 'diagramElement',
  where: ({ projectId, targetId }) => ({ projectId, diagramKind, diagramId: targetId }),
});
/** 図そのものの行。名前・説明・置き場所など */
const itself = (model: string): DiagramModel => ({
  model,
  where: ({ targetId }) => ({ id: targetId }),
  only: modelFields(model)
    .filter((field) => field.kind !== 'object' && !['id', 'projectId', 'createdAt', 'updatedAt'].includes(field.name))
    .map((field) => field.name),
});

/** 図ごとに、前と後を比べる行 */
export const DIAGRAMS: Record<DiagramKind, DiagramModel[]> = {
  DFD: [
    { model: 'dataObject', where: byProject },
    itself('dfdDiagram'),
    { model: 'dfdNode', where: byDiagram },
    { model: 'dfdFlow', where: byDiagram },
    { model: 'dfdAnnotation', where: byDiagram },
    elements('DFD'),
  ],
  DATA_MODEL: [
    { model: 'dataObject', where: byProject },
    { model: 'dataObjectRelation', where: byProject },
    { model: 'dataObjectAnnotation', where: byProject },
    elements('OBJECT_MAP'),
    { model: 'table', where: byProject, only: ['dataObjectId', 'erPositionX', 'erPositionY'] },
    { model: 'dfdNode', where: ({ projectId }) => ({ diagram: { projectId } }), only: ['dataObjectId'] },
  ],
  ISSUE_TREE: [
    itself('issueTree'),
    { model: 'issueNode', where: byTree },
    { model: 'task', where: ({ targetId }) => ({ issueNode: { treeId: targetId } }), only: ['issueNodeId'] },
  ],
  KNOWLEDGE_GRAPH: [
    { model: 'knowledgeNode', where: byProject },
    { model: 'knowledgeDocument', where: byProject, only: ['positionX', 'positionY'] },
    { model: 'knowledgeRelation', where: byProject },
    { model: 'knowledgeMention', where: byProject },
    { model: 'knowledgeNodeLink', where: byProject },
  ],
  FLOW: [
    itself('businessFlow'),
    { model: 'flowNode', where: byFlow },
    { model: 'flowEdge', where: byFlow },
    { model: 'flowAnnotation', where: byFlow },
    elements('FLOW'),
    { model: 'nodeInformationLink', where: ({ targetId }) => ({ node: { flowId: targetId } }) },
    { model: 'flowNodeScreen', where: ({ targetId }) => ({ node: { flowId: targetId } }) },
    { model: 'flowNodeLink', where: ({ targetId }) => ({ node: { flowId: targetId } }) },
    { model: 'flowEdgeApiLink', where: ({ targetId }) => ({ edge: { flowId: targetId } }) },
    { model: 'flowStakeholder', where: byFlow },
    { model: 'interfaceDefinition', where: ({ targetId }) => ({ flowEdge: { flowId: targetId } }) },
    { model: 'interfaceColumn', where: ({ targetId }) => ({ interface: { flowEdge: { flowId: targetId } } }) },
    { model: 'crudMapping', where: ({ targetId }) => ({ flowNode: { flowId: targetId } }), only: ['flowNodeId'] },
    { model: 'requirementFlowMapping', where: byFlow, only: ['flowNodeId'] },
    { model: 'dfdNode', where: ({ targetId }) => ({ refNode: { flowId: targetId } }), only: ['refNodeId'] },
    {
      model: 'gapItem',
      where: ({ targetId }) => ({ OR: [{ asisNode: { flowId: targetId } }, { tobeNode: { flowId: targetId } }] }),
      only: ['asisNodeId', 'tobeNodeId'],
    },
  ],
};
export const isDiagram = (kind: string): kind is DiagramKind => kind in DIAGRAMS;

/** つながりだけを見る行は、増えた・減ったを操作とみなさない */
export const isPartial = (kind: string, model: string): boolean =>
  isDiagram(kind) && DIAGRAMS[kind].some((spec) => spec.model === model && spec.only !== undefined);
