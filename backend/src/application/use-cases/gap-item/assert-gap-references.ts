import { EntityNotFoundError, ValidationError } from '../../../domain';
import { PrismaService } from '../../../infrastructure/persistence/prisma/prisma.service';

/** GAP が参照する行の ID（未指定・null は対象外）。 */
export interface GapReferences {
  phaseId?: string | null;
  asisFlowId?: string | null;
  asisNodeId?: string | null;
  tobeFlowId?: string | null;
  tobeNodeId?: string | null;
  issueTreeId?: string | null;
  subProjectId?: string | null;
}

/**
 * GAP の参照先がすべて同じプロジェクトのものか確かめる。
 * FK は存在しか保証しないため、別プロジェクトのフロー等を紐付けられるのを防ぐ。
 */
export async function assertGapReferences(
  prisma: PrismaService,
  projectId: string,
  refs: GapReferences,
): Promise<void> {
  const select = { projectId: true } as const;
  const assertInProject = async (
    entity: string,
    id: string | null | undefined,
    find: (id: string) => Promise<{ projectId: string } | null>,
  ) => {
    if (!id) return;
    const row = await find(id);
    if (row?.projectId !== projectId) throw new EntityNotFoundError(entity, id);
  };
  const findFlow = (id: string) =>
    prisma.businessFlow.findUnique({ where: { id }, select });

  await assertInProject('ProjectPhase', refs.phaseId, (id) =>
    prisma.projectPhase.findUnique({ where: { id }, select }),
  );
  await assertInProject('BusinessFlow', refs.asisFlowId, findFlow);
  await assertInProject('BusinessFlow', refs.tobeFlowId, findFlow);
  await assertInProject('IssueTree', refs.issueTreeId, (id) =>
    prisma.issueTree.findUnique({ where: { id }, select }),
  );
  await assertInProject('SubProject', refs.subProjectId, (id) =>
    prisma.subProject.findUnique({ where: { id }, select }),
  );

  for (const [flowId, nodeId] of [
    [refs.asisFlowId, refs.asisNodeId],
    [refs.tobeFlowId, refs.tobeNodeId],
  ]) {
    if (!nodeId) continue;
    const node = await prisma.flowNode.findUnique({
      where: { id: nodeId },
      select: { flowId: true, flow: { select } },
    });
    if (node?.flow.projectId !== projectId) {
      throw new EntityNotFoundError('FlowNode', nodeId);
    }
    if (flowId && node.flowId !== flowId) {
      throw new ValidationError('Flow node does not belong to the specified flow');
    }
  }
}
