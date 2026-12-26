import { Inject, Injectable } from '@nestjs/common';
import {
  EntityNotFoundError,
  ForbiddenError,
  IIssueNodeRepository,
  IIssueTreeRepository,
  ISSUE_NODE_REPOSITORY,
  ISSUE_TREE_REPOSITORY,
  IssueNode,
  IssueTree,
  ORGANIZATION_REPOSITORY,
  OrganizationRepository,
  PROJECT_REPOSITORY,
  ProjectRepository,
  ValidationError,
} from '../../../domain';
import {
  AccessPrincipal,
  ProjectAccessService,
} from '../../../infrastructure/services/project-access.service';
import { isUntouchedRoot, nextOrder } from './add-issue-node.use-case';

export interface MergeIssueTreesInput {
  userId: string;
  principal: AccessPrincipal;
  /** 残すツリー */
  treeId: string;
  /** 中身を移して消すツリー */
  sourceTreeId: string;
  /** true のときは、件数を数えるだけで何も変えない */
  dryRun?: boolean;
}

export interface MergeIssueTreesOutput {
  treeId: string;
  /** 移すカードの数 */
  moved: number;
  /** そのうち、元になった原因の下に入る数 */
  underCause: number;
}

/**
 * 2本の課題ツリーを1本にまとめる（原因のツリーに、打ち手のツリーを入れる使い方が中心）。
 *
 *  - 元になった原因（rootCauseNodeId）が残すツリーにあるカードは、その原因の下に入る。
 *  - それ以外は、いまの親について行く。根は、いちばん上の問いの下に入る。
 *  - ID は変わらないので、タスクなどの紐づけはそのまま残る。
 */
@Injectable()
export class MergeIssueTreesUseCase {
  constructor(
    @Inject(ISSUE_TREE_REPOSITORY)
    private readonly issueTreeRepository: IIssueTreeRepository,
    @Inject(ISSUE_NODE_REPOSITORY)
    private readonly issueNodeRepository: IIssueNodeRepository,
    @Inject(PROJECT_REPOSITORY)
    private readonly projectRepository: ProjectRepository,
    @Inject(ORGANIZATION_REPOSITORY)
    private readonly organizationRepository: OrganizationRepository,
    private readonly projectAccess: ProjectAccessService,
  ) {}

  async execute(input: MergeIssueTreesInput): Promise<MergeIssueTreesOutput> {
    if (input.treeId === input.sourceTreeId) {
      throw new ValidationError('A tree cannot be merged into itself');
    }
    const target = await this.loadEditableTree(input);
    const source = await this.issueTreeRepository.findById(input.sourceTreeId);
    if (!source || source.projectId !== target.projectId) {
      throw new EntityNotFoundError('IssueTree', input.sourceTreeId);
    }

    const [staying, moving] = await Promise.all([
      this.issueNodeRepository.findByTreeId(target.id),
      this.issueNodeRepository.findByTreeId(source.id),
    ]);
    const roots = staying.filter((n) => n.parentId === null);
    const targetRoot = roots.length === 1 ? roots[0] : null;
    const causes = new Map(staying.map((n) => [n.id, n]));

    const sourceRoots = moving.filter((n) => n.parentId === null);
    const dropped =
      sourceRoots.length === 1 && isUntouchedRoot(sourceRoots[0], source)
        ? sourceRoots[0]
        : null;
    const moved = moving.filter((n) => n !== dropped);
    const causeOf = (n: IssueNode) =>
      n.rootCauseNodeId ? (causes.get(n.rootCauseNodeId) ?? null) : null;
    const result: MergeIssueTreesOutput = {
      treeId: target.id,
      moved: moved.length,
      underCause: moved.filter(causeOf).length,
    };
    if (input.dryRun) return result;

    const childrenOf = new Map<string, IssueNode[]>();
    for (const n of moved) {
      if (n.parentId) childrenOf.set(n.parentId, [...(childrenOf.get(n.parentId) ?? []), n]);
    }
    const byOrder = (a: IssueNode, b: IssueNode) => a.order - b.order;
    const placed = new Set<string>();
    /** 元の親について来るカードも、一緒に置く（元の並び順のまま）。 */
    const place = (node: IssueNode, parent: IssueNode | null, order: number) => {
      if (placed.has(node.id)) return;
      placed.add(node.id);
      node.moveToTree(target.id, parent?.id ?? null, parent ? parent.depth + 1 : 0);
      node.reorder(order);
      // 手で動かした位置は、別の図の座標なので使えない
      const { x: _x, y: _y, ...rest } = node.metadata;
      node.updateMetadata(rest);
      for (const child of [...(childrenOf.get(node.id) ?? [])].sort(byOrder)) {
        if (!causeOf(child)) place(child, node, child.order);
      }
    };
    const placeLast = (node: IssueNode, parent: IssueNode | null) => {
      const siblings = [...staying, ...moved.filter((n) => placed.has(n.id))];
      place(node, parent, nextOrder(siblings, parent?.id ?? null));
    };

    const heads = moved
      .filter((n) => causeOf(n) || !n.parentId || n.parentId === dropped?.id)
      .sort((a, b) => a.depth - b.depth || a.order - b.order);
    for (const node of heads) placeLast(node, causeOf(node) ?? targetRoot);
    // 親子が壊れていてどこからもたどれないカードも、落とさずに残す
    for (const node of moved) if (!placed.has(node.id)) placeLast(node, targetRoot);

    await this.issueTreeRepository.merge({
      target,
      sourceId: source.id,
      moved,
      removedIds: dropped ? [dropped.id] : [],
      targetRootId: targetRoot?.id ?? null,
    });
    return result;
  }

  private async loadEditableTree(input: MergeIssueTreesInput): Promise<IssueTree> {
    const tree = await this.issueTreeRepository.findById(input.treeId);
    if (!tree) throw new EntityNotFoundError('IssueTree', input.treeId);
    const project = await this.projectRepository.findById(tree.projectId);
    if (!project) throw new EntityNotFoundError('Project', tree.projectId);
    if (!(await this.organizationRepository.isMember(project.organizationId, input.userId))) {
      throw new ForbiddenError('You do not have access to this project');
    }
    await this.projectAccess.assertPrincipalAccess(input.principal, tree.projectId, 'edit');
    return tree;
  }
}
