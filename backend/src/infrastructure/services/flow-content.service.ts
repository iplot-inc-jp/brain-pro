import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../persistence/prisma/prisma.service';
import {
  contentOf,
  informationMapOf,
  type FlowContent,
  type InformationMap,
} from '../../application/flow-content/flow-content';

const role = { select: { id: true, name: true, type: true, system: { select: { name: true } } } } as const;
const SOURCE = {
  id: true,
  name: true,
  kind: true,
  parentId: true,
  nodes: {
    orderBy: { createdAt: 'asc' },
    select: {
      id: true, label: true, type: true, order: true, description: true, role,
      informationLinks: {
        orderBy: { order: 'asc' },
        select: {
          id: true, direction: true,
          informationType: { select: { id: true, name: true, category: true, _count: { select: { attachments: true } } } },
        },
      },
      links: { orderBy: { order: 'asc' }, select: { direction: true, targetFlow: { select: { id: true, name: true } } } },
      screens: { orderBy: { order: 'asc' }, select: { slug: true, label: true } },
      crudMappings: {
        orderBy: { createdAt: 'asc' },
        select: {
          operation: true, role,
          column: { select: { table: { select: { id: true, name: true, displayName: true, informationTypeId: true } } } },
        },
      },
    },
  },
  edges: { select: { sourceNodeId: true, targetNodeId: true } },
  nodeLinkTargets: { select: { direction: true, node: { select: { flow: { select: { id: true, name: true } } } } } },
  assignees: { orderBy: { order: 'asc' }, select: { stakeholder: { select: { name: true } } } },
} satisfies Prisma.BusinessFlowSelect;

/** フロー図・入出力・CRUD表から組み立てた「業務の定義」と「情報の地図」を読む */
@Injectable()
export class FlowContentService {
  constructor(private readonly prisma: PrismaService) {}

  private async load(where: Prisma.BusinessFlowWhereInput) {
    const flows = await this.prisma.businessFlow.findMany({ where, select: SOURCE, orderBy: { createdAt: 'asc' } });
    return flows.map(({ nodeLinkTargets, ...flow }) => ({ ...flow, incomingLinks: nodeLinkTargets }));
  }

  async contentOfFlow(flowId: string): Promise<FlowContent> {
    const [flow] = await this.load({ id: flowId });
    return contentOf(flow);
  }

  async contentsOfProject(projectId: string): Promise<Map<string, FlowContent>> {
    return new Map((await this.load({ projectId })).map((flow) => [flow.id, contentOf(flow)]));
  }

  async informationMap(projectId: string, flowId: string): Promise<InformationMap> {
    const flows = await this.load({ projectId });
    return informationMapOf(flows.find((flow) => flow.id === flowId)!, flows);
  }
}
