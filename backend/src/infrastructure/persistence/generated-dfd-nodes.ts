import { Prisma } from '@prisma/client';

type Tx = Pick<
  Prisma.TransactionClient,
  'businessFlow' | 'dfdNode' | 'nodeAttachment' | 'knowledgeNodeLink'
>;

/**
 * 業務フロー・ノードを消す前に、それを元に自動生成した DFD の機能ノードを消す。
 *
 * DfdNode.refFlowId / refNodeId は onDelete: SetNull なので、元だけを消すと参照の無い機能ノードが
 * 残る。生成処理は参照で突き合わせるため、残ったノードは手描きと区別できず、二度と自動では
 * 消えない。参照の無い（手描きの）ノードと、追加の図（同期しない手描きの図）のノードには触れない。
 *
 * @param source.flowIds 消す業務フロー（子フローも DB の Cascade で消えるため含めて扱う）
 * @param source.nodeIds 消す業務フローのノード
 */
export async function deleteGeneratedDfdNodes(
  tx: Tx,
  source: { flowIds?: string[]; nodeIds?: string[] },
): Promise<void> {
  const flowIds = new Set(source.flowIds ?? []);
  let parents = [...flowIds];
  while (parents.length > 0) {
    const children = await tx.businessFlow.findMany({
      where: { parentId: { in: parents } },
      select: { id: true },
    });
    parents = children.map((c) => c.id).filter((id) => !flowIds.has(id));
    for (const id of parents) flowIds.add(id);
  }

  const or: Prisma.DfdNodeWhereInput[] = [];
  if (flowIds.size > 0) {
    const ids = [...flowIds];
    or.push({ refFlowId: { in: ids } }, { refNode: { flowId: { in: ids } } });
  }
  if (source.nodeIds?.length) or.push({ refNodeId: { in: source.nodeIds } });
  if (or.length === 0) return;

  const targets = await tx.dfdNode.findMany({
    where: { kind: 'FUNCTION', diagram: { isExtra: false }, OR: or },
    select: { id: true },
  });
  if (targets.length === 0) return;
  const ids = targets.map((t) => t.id);
  // 添付・ナレッジとの紐づけは外部キーを持たないので一緒に消す（DiagramCleanupService と同じ）。
  await tx.nodeAttachment.deleteMany({
    where: { nodeKind: 'DFD_NODE', nodeId: { in: ids } },
  });
  await tx.knowledgeNodeLink.deleteMany({
    where: { diagramKind: 'DFD', diagramNodeId: { in: ids } },
  });
  await tx.dfdNode.deleteMany({ where: { id: { in: ids } } });
}
