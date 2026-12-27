import { EntityNotFoundError } from '../../domain';
import { PrismaService } from '../../infrastructure/persistence/prisma/prisma.service';

/** 各機能が参照する、同じプロジェクト内の行の ID（未指定・null は対象外）。 */
export interface ProjectReferences {
  riskId?: string | null;
  assigneeRoleId?: string | null;
  subProjectId?: string | null;
  stakeholderId?: string | null;
  meetingId?: string | null;
  informationTypeId?: string | null;
  supplierId?: string | null;
  flowId?: string | null;
  flowNodeId?: string | null;
  tableId?: string | null;
}

type IdQuery = {
  where: { projectId: string; id: { in: string[] } };
  select: { id: true };
};

const TARGETS: Array<{
  key: keyof ProjectReferences;
  entity: string;
  find: (prisma: PrismaService, query: IdQuery) => Promise<Array<{ id: string }>>;
}> = [
  { key: 'riskId', entity: 'Risk', find: (p, q) => p.risk.findMany(q) },
  { key: 'assigneeRoleId', entity: 'Role', find: (p, q) => p.role.findMany(q) },
  { key: 'subProjectId', entity: 'SubProject', find: (p, q) => p.subProject.findMany(q) },
  { key: 'stakeholderId', entity: 'Stakeholder', find: (p, q) => p.stakeholder.findMany(q) },
  { key: 'meetingId', entity: 'Meeting', find: (p, q) => p.meeting.findMany(q) },
  {
    key: 'informationTypeId',
    entity: 'InformationType',
    find: (p, q) => p.informationType.findMany(q),
  },
  { key: 'supplierId', entity: 'Supplier', find: (p, q) => p.supplier.findMany(q) },
  { key: 'tableId', entity: 'Table', find: (p, q) => p.table.findMany(q) },
  { key: 'flowId', entity: 'BusinessFlow', find: (p, q) => p.businessFlow.findMany(q) },
  {
    key: 'flowNodeId',
    entity: 'FlowNode',
    find: (p, { where, select }) =>
      p.flowNode.findMany({
        where: { id: where.id, flow: { projectId: where.projectId } },
        select,
      }),
  },
];

/**
 * 参照先がすべて同じプロジェクトのものか確かめる。
 * FK は存在しか保証しないため、別プロジェクトの ID を渡されても紐付いてしまうのを防ぐ。
 */
export async function assertProjectReferences(
  prisma: PrismaService,
  projectId: string,
  refs: ProjectReferences[],
): Promise<void> {
  for (const { key, entity, find } of TARGETS) {
    const ids = [...new Set(refs.flatMap((r) => r[key] ?? []))];
    if (ids.length === 0) continue;
    const rows = await find(prisma, { where: { projectId, id: { in: ids } }, select: { id: true } });
    const found = new Set(rows.map((r) => r.id));
    const missing = ids.find((id) => !found.has(id));
    if (missing !== undefined) throw new EntityNotFoundError(entity, missing);
  }
}
