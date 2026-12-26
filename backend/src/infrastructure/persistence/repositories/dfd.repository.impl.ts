import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { randomUUID } from 'crypto';
import { PrismaService } from '../prisma/prisma.service';
import {
  IDfdRepository, DfdDiagramSummary, DfdGraph, SourceFlowGraph, SourceFlowLink,
} from '../../../domain/repositories/dfd.repository';
import { DfdDiagram } from '../../../domain/entities/dfd-diagram.entity';
import { DfdNode, DfdNodeKindValue } from '../../../domain/entities/dfd-node.entity';
import { DfdFlow } from '../../../domain/entities/dfd-flow.entity';
import { findOrInsertMainDfd, insertExtraDfd } from '../dfd-diagram-index';

interface DiagramRow {
  id: string;
  projectId: string;
  flowId: string | null;
  isExtra: boolean;
  order: number;
  title: string | null;
  docId: string | null;
  authorName: string | null;
  approverName: string | null;
  createdAt: Date;
  updatedAt: Date;
}

interface NodeRow {
  id: string;
  diagramId: string;
  kind: string;
  label: string;
  number: string | null;
  refFlowId: string | null;
  refNodeId: string | null;
  dataObjectId: string | null;
  positionX: number;
  positionY: number;
  createdAt: Date;
  updatedAt: Date;
  /** 統合: リンク済み DATA_STORE の label 導出用（include で取得） */
  dataObject?: { name: string } | null;
}

interface FlowRow {
  id: string;
  diagramId: string;
  sourceNodeId: string;
  targetNodeId: string;
  sourceHandle: string | null;
  targetHandle: string | null;
  dataItem: string;
  informationTypeId: string | null;
  pathStyle: string | null;
  labelT: number | null;
  infoT: number | null;
  order: number;
  createdAt: Date;
  updatedAt: Date;
}

@Injectable()
export class DfdRepositoryImpl implements IDfdRepository {
  constructor(private readonly prisma: PrismaService) {}

  private toDiagram(r: DiagramRow): DfdDiagram {
    return DfdDiagram.reconstruct({
      id: r.id,
      projectId: r.projectId,
      flowId: r.flowId,
      isExtra: r.isExtra,
      order: r.order,
      title: r.title,
      docId: r.docId,
      authorName: r.authorName,
      approverName: r.approverName,
      createdAt: r.createdAt,
      updatedAt: r.updatedAt,
    });
  }

  private toNode(r: NodeRow): DfdNode {
    // データストア＝オブジェクト統合: リンク済み DATA_STORE の label は
    // dataObject.name から導出する（オブジェクト側の改名が DFD に即反映される）
    const label =
      r.kind === 'DATA_STORE' && r.dataObjectId != null && r.dataObject
        ? r.dataObject.name
        : r.label;
    return DfdNode.reconstruct({
      id: r.id,
      diagramId: r.diagramId,
      kind: r.kind as DfdNodeKindValue,
      label,
      number: r.number,
      refFlowId: r.refFlowId,
      refNodeId: r.refNodeId,
      dataObjectId: r.dataObjectId,
      positionX: r.positionX,
      positionY: r.positionY,
      createdAt: r.createdAt,
      updatedAt: r.updatedAt,
    });
  }

  private toFlow(r: FlowRow): DfdFlow {
    return DfdFlow.reconstruct({
      id: r.id,
      diagramId: r.diagramId,
      sourceNodeId: r.sourceNodeId,
      targetNodeId: r.targetNodeId,
      sourceHandle: r.sourceHandle,
      targetHandle: r.targetHandle,
      dataItem: r.dataItem,
      informationTypeId: r.informationTypeId,
      pathStyle: r.pathStyle,
      labelT: r.labelT,
      infoT: r.infoT,
      order: r.order,
      createdAt: r.createdAt,
      updatedAt: r.updatedAt,
    });
  }

  private graphFrom(
    diagram: DiagramRow,
    nodes: NodeRow[],
    flows: FlowRow[],
  ): DfdGraph {
    return {
      diagram: this.toDiagram(diagram),
      nodes: nodes.map((n) => this.toNode(n)),
      flows: flows.map((f) => this.toFlow(f)),
    };
  }

  async findGraphByProjectFlow(
    projectId: string,
    flowId: string | null,
  ): Promise<DfdGraph | null> {
    const diagram = await this.prisma.dfdDiagram.findFirst({
      where: flowId ? { projectId, flowId } : { projectId, flowId: null, isExtra: false },
      orderBy: { createdAt: 'asc' },
      include: {
        nodes: {
          orderBy: { createdAt: 'asc' },
          include: { dataObject: { select: { name: true } } },
        },
        flows: { orderBy: { order: 'asc' } },
      },
    });
    if (!diagram) return null;
    return this.graphFrom(diagram, diagram.nodes, diagram.flows);
  }

  async findGraphByDiagramId(diagramId: string): Promise<DfdGraph | null> {
    const diagram = await this.prisma.dfdDiagram.findUnique({
      where: { id: diagramId },
      include: {
        nodes: {
          orderBy: { createdAt: 'asc' },
          include: { dataObject: { select: { name: true } } },
        },
        flows: { orderBy: { order: 'asc' } },
      },
    });
    if (!diagram) return null;
    return this.graphFrom(diagram, diagram.nodes, diagram.flows);
  }

  async findDiagramById(id: string): Promise<DfdDiagram | null> {
    const r = await this.prisma.dfdDiagram.findUnique({ where: { id } });
    return r ? this.toDiagram(r) : null;
  }

  private diagramData(d: DfdDiagram) {
    return { id: d.id, projectId: d.projectId, flowId: d.flowId, isExtra: d.isExtra, ...d.fields };
  }

  async createDiagram(d: DfdDiagram): Promise<void> {
    await this.prisma.dfdDiagram.create({ data: this.diagramData(d) });
  }

  async findOrCreateMainDiagram(d: DfdDiagram): Promise<DfdGraph> {
    return findOrInsertMainDfd(
      this.prisma,
      () => this.findGraphByProjectFlow(d.projectId, null),
      async () => {
        await this.createDiagram(d);
        return { diagram: d, nodes: [], flows: [] };
      },
    );
  }

  async listDiagrams(projectId: string): Promise<DfdDiagramSummary[]> {
    const rows = await this.prisma.dfdDiagram.findMany({
      where: { projectId },
      include: { flow: { select: { name: true } }, _count: { select: { nodes: true } } },
      orderBy: [{ order: 'asc' }, { createdAt: 'asc' }],
    });
    const list = rows.map((r) => ({
      diagram: this.toDiagram(r),
      flowName: r.flow?.name ?? null,
      nodeCount: r._count.nodes,
    }));
    const of = (kind: string) => list.filter((x) => x.diagram.kind === kind);
    return [
      ...of('MAIN'),
      ...of('EXTRA'),
      ...of('FLOW').sort((a, b) => (a.flowName ?? '').localeCompare(b.flowName ?? '', 'ja')),
    ];
  }

  async createExtraDiagram(d: DfdDiagram, copyFromId?: string | null): Promise<DfdGraph> {
    await insertExtraDfd(this.prisma, () =>
      this.prisma.$transaction(async (tx) => {
        const last = await tx.dfdDiagram.findFirst({
          where: { projectId: d.projectId, isExtra: true },
          orderBy: { order: 'desc' },
          select: { order: true },
        });
        await tx.dfdDiagram.create({
          data: { ...this.diagramData(d), isExtra: true, order: last ? last.order + 1 : 0 },
        });
        if (copyFromId) await this.copyContents(tx, copyFromId, d.id);
      }),
    );
    return (await this.findGraphByDiagramId(d.id))!;
  }

  private async copyContents(tx: Prisma.TransactionClient, fromId: string, toId: string): Promise<void> {
    const byCreated = { where: { diagramId: fromId }, orderBy: { createdAt: 'asc' as const } };
    const [nodes, flows, annotations, elements] = [
      await tx.dfdNode.findMany(byCreated),
      await tx.dfdFlow.findMany(byCreated),
      await tx.dfdAnnotation.findMany(byCreated),
      await tx.diagramElement.findMany({
        where: { diagramKind: 'DFD', diagramId: fromId },
        orderBy: { createdAt: 'asc' },
      }),
    ];
    const nodeIds = new Map(nodes.map((n) => [n.id, randomUUID()]));
    // 並び（作成順）も写しどおりにする
    const now = Date.now();
    const fresh = (i: number) => ({ diagramId: toId, createdAt: new Date(now + i), updatedAt: new Date(now) });

    await tx.dfdNode.createMany({
      data: nodes.map((n, i) => ({ ...n, id: nodeIds.get(n.id)!, ...fresh(i) })),
    });
    await tx.dfdFlow.createMany({
      data: flows
        .filter((f) => nodeIds.has(f.sourceNodeId) && nodeIds.has(f.targetNodeId))
        .map((f, i) => ({
          ...f,
          id: randomUUID(),
          sourceNodeId: nodeIds.get(f.sourceNodeId)!,
          targetNodeId: nodeIds.get(f.targetNodeId)!,
          ...fresh(i),
        })),
    });
    await tx.dfdAnnotation.createMany({
      data: annotations.map((a, i) => ({ ...a, id: randomUUID(), ...fresh(i) })),
    });
    await tx.diagramElement.createMany({
      data: elements.map((e, i) => ({ ...e, style: e.style ?? undefined, id: randomUUID(), ...fresh(i) })),
    });
  }

  async updateDiagram(d: DfdDiagram): Promise<void> {
    await this.prisma.dfdDiagram.update({ where: { id: d.id }, data: d.fields });
  }

  async deleteDiagram(id: string): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      const nodeIds = (
        await tx.dfdNode.findMany({ where: { diagramId: id }, select: { id: true } })
      ).map((n) => n.id);
      await tx.nodeAttachment.deleteMany({ where: { nodeKind: 'DFD_NODE', nodeId: { in: nodeIds } } });
      await tx.knowledgeNodeLink.deleteMany({
        where: { diagramKind: 'DFD', diagramNodeId: { in: nodeIds } },
      });
      await tx.diagramElement.deleteMany({ where: { diagramKind: 'DFD', diagramId: id } });
      await tx.shareLink.deleteMany({ where: { kind: 'DFD', targetId: id } });
      await tx.dfdDiagram.delete({ where: { id } });
    });
  }

  async saveNode(n: DfdNode): Promise<void> {
    const data = {
      diagramId: n.diagramId,
      kind: n.kind,
      label: n.label,
      number: n.number,
      refFlowId: n.refFlowId,
      refNodeId: n.refNodeId,
      dataObjectId: n.dataObjectId,
      positionX: n.positionX,
      positionY: n.positionY,
    };
    await this.prisma.dfdNode.upsert({
      where: { id: n.id },
      create: { id: n.id, ...data },
      update: data,
    });
  }

  async findNodeById(id: string): Promise<DfdNode | null> {
    const r = await this.prisma.dfdNode.findUnique({
      where: { id },
      include: { dataObject: { select: { name: true } } },
    });
    return r ? this.toNode(r) : null;
  }

  async deleteNode(id: string): Promise<void> {
    await this.prisma.dfdNode.delete({ where: { id } });
  }

  async saveFlow(f: DfdFlow): Promise<void> {
    const data = {
      diagramId: f.diagramId,
      sourceNodeId: f.sourceNodeId,
      targetNodeId: f.targetNodeId,
      sourceHandle: f.sourceHandle,
      targetHandle: f.targetHandle,
      dataItem: f.dataItem,
      informationTypeId: f.informationTypeId,
      pathStyle: f.pathStyle,
      labelT: f.labelT,
      infoT: f.infoT,
      order: f.order,
    };
    await this.prisma.dfdFlow.upsert({
      where: { id: f.id },
      create: { id: f.id, ...data },
      update: data,
    });
  }

  async findFlowById(id: string): Promise<DfdFlow | null> {
    const r = await this.prisma.dfdFlow.findUnique({ where: { id } });
    return r ? this.toFlow(r) : null;
  }

  async deleteFlow(id: string): Promise<void> {
    await this.prisma.dfdFlow.delete({ where: { id } });
  }

  async bulkSavePositions(
    diagramId: string,
    positions: { id: string; positionX: number; positionY: number }[],
  ): Promise<void> {
    await this.prisma.$transaction(
      positions.map((p) =>
        this.prisma.dfdNode.updateMany({
          where: { id: p.id, diagramId },
          data: { positionX: p.positionX, positionY: p.positionY },
        }),
      ),
    );
  }

  async findSourceFlowGraph(flowId: string): Promise<SourceFlowGraph> {
    const nodes = await this.prisma.flowNode.findMany({
      where: { flowId },
      orderBy: [{ order: 'asc' }, { createdAt: 'asc' }],
    });
    const edges = await this.prisma.flowEdge.findMany({
      where: { flowId },
      orderBy: { createdAt: 'asc' },
    });
    return {
      nodes: nodes.map((n) => {
        const meta = (n.metadata ?? {}) as Record<string, unknown>;
        const out = meta['output'];
        return {
          id: n.id,
          type: n.type,
          label: n.label,
          output: typeof out === 'string' ? out : null,
        };
      }),
      edges: edges.map((e) => ({
        id: e.id,
        sourceNodeId: e.sourceNodeId,
        targetNodeId: e.targetNodeId,
        label: e.label,
      })),
    };
  }

  async findProjectLinkSource(projectId: string): Promise<SourceFlowLink[]> {
    // プロジェクト配下のフロー間クロスリンク。ノードの所属フロー(nodeFlowId)・targetFlowId・
    // direction をそのまま返し、向きの確定（INPUT/OUTPUT のスワップ）は use-case 側で行う。
    const links = await this.prisma.flowNodeLink.findMany({
      where: { node: { flow: { projectId } } },
      orderBy: [{ order: 'asc' }, { createdAt: 'asc' }],
      include: { node: { select: { flowId: true } } },
    });
    return links.map((l) => ({
      direction: l.direction,
      nodeFlowId: l.node.flowId,
      targetFlowId: l.targetFlowId,
      label: l.label,
    }));
  }

  generateId(): string {
    return randomUUID();
  }
}
