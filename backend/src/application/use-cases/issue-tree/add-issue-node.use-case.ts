import { Inject, Injectable } from '@nestjs/common';
import {
  IssueNode,
  IssueNodeKind,
  IssueTree,
  NodeVerification,
  NodeRecommendation,
  IIssueTreeRepository,
  ISSUE_TREE_REPOSITORY,
  IIssueNodeRepository,
  ISSUE_NODE_REPOSITORY,
  ProjectRepository,
  PROJECT_REPOSITORY,
  OrganizationRepository,
  ORGANIZATION_REPOSITORY,
  EntityNotFoundError,
  ForbiddenError,
  ValidationError,
} from '../../../domain';
import {
  ProjectAccessService,
  AccessPrincipal,
} from '../../../infrastructure/services/project-access.service';

export interface AddIssueNodeInput {
  userId: string;
  principal: AccessPrincipal;
  treeId: string;
  parentId?: string | null;
  order?: number;
  label: string;
  kind?: IssueNodeKind;
  verification?: NodeVerification;
  recommendation?: NodeRecommendation;
  evidence?: string | null;
  rootCauseNodeId?: string | null;
  metadata?: Record<string, unknown>;
}

export interface AddIssueNodeOutput {
  id: string;
  treeId: string;
  parentId: string | null;
  depth: number;
  order: number;
  label: string;
  kind: IssueNodeKind;
  verification: NodeVerification;
  recommendation: NodeRecommendation;
  evidence: string | null;
  rootCauseNodeId: string | null;
  metadata: Record<string, unknown>;
}

/** テキスト取り込みの1件。parentIndex は同じ配列内の親の位置（最上位は null）。 */
export interface ImportIssueNodeItem {
  parentIndex: number | null;
  label: string;
  kind?: IssueNodeKind;
  verification?: NodeVerification;
  recommendation?: NodeRecommendation;
  evidence?: string | null;
  metadata?: Record<string, unknown>;
}

export interface ImportIssueNodesInput {
  userId: string;
  principal: AccessPrincipal;
  treeId: string;
  /** 親が必ず子より前に来る並び（同じ親の中では表示順） */
  nodes: ImportIssueNodeItem[];
  /** 指定時はルートの問いも同時に更新する */
  rootQuestion?: string;
}

/**
 * イシューノード追加ユースケース
 */
@Injectable()
export class AddIssueNodeUseCase {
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

  async execute(input: AddIssueNodeInput): Promise<AddIssueNodeOutput> {
    // 1〜3. ツリー・プロジェクト・権限の確認
    const tree = await this.loadEditableTree(input);

    // 4. 親ノードの解決（depth算出 / 同一ツリー検証）
    let depth = 0;
    if (input.parentId) {
      const parent = await this.issueNodeRepository.findById(input.parentId);
      if (!parent) {
        throw new EntityNotFoundError('IssueNode', input.parentId);
      }
      if (parent.treeId !== tree.id) {
        throw new ValidationError('Parent node belongs to a different tree');
      }
      depth = parent.depth + 1;
    }
    if (
      input.rootCauseNodeId &&
      !(await this.isNodeInProject(input.rootCauseNodeId, tree.projectId))
    ) {
      throw new EntityNotFoundError('IssueNode', input.rootCauseNodeId);
    }

    // 5. ID生成
    const id = this.issueNodeRepository.generateId();

    // 6. エンティティ生成（ドメインロジック）
    const node = IssueNode.create(
      {
        treeId: tree.id,
        parentId: input.parentId ?? null,
        depth,
        order:
          input.order ??
          nextOrder(
            await this.issueNodeRepository.findByTreeId(tree.id),
            input.parentId ?? null,
          ),
        label: input.label,
        kind: input.kind,
        verification: input.verification,
        recommendation: input.recommendation,
        evidence: input.evidence,
        rootCauseNodeId: input.rootCauseNodeId,
        metadata: input.metadata,
      },
      id,
    );

    // 7. 永続化
    await this.issueNodeRepository.save(node);

    // 8. 出力返却
    return {
      id: node.id,
      treeId: node.treeId,
      parentId: node.parentId,
      depth: node.depth,
      order: node.order,
      label: node.label,
      kind: node.kind,
      verification: node.verification,
      recommendation: node.recommendation,
      evidence: node.evidence,
      rootCauseNodeId: node.rootCauseNodeId,
      metadata: node.metadata,
    };
  }

  /**
   * テキスト取り込み。全ノードを1回で保存する（途中失敗で中途半端に残さない）。
   *
   * ツリーには作成時の自動ルートがあるため、最上位の項目でルートを増やさない:
   * - ルートだけの（まだ手付かずの）ツリーに最上位が1件 → その内容で自動ルートを埋める
   * - それ以外 → 最上位の項目は既存ルートの子（末尾）として追加する
   * ルートが無い / 複数ある旧データだけは、従来どおり最上位をルートとして追加する。
   */
  async importNodes(input: ImportIssueNodesInput): Promise<IssueNode[]> {
    const tree = await this.loadEditableTree(input);
    const existing = await this.issueNodeRepository.findByTreeId(tree.id);
    const roots = existing.filter((n) => n.parentId === null);
    const root = roots.length === 1 ? roots[0] : null;
    const topCount = input.nodes.filter((n) => n.parentIndex === null).length;
    const fillsRoot =
      root !== null &&
      existing.length === 1 &&
      topCount === 1 &&
      isUntouchedRoot(root, tree);

    const placed: IssueNode[] = [];
    const orders = new Map<string | null, number>();
    input.nodes.forEach((item, index) => {
      if (item.parentIndex === null && fillsRoot) {
        root.updateLabel(item.label);
        if (item.verification) root.setVerification(item.verification);
        if (item.recommendation) root.setRecommendation(item.recommendation);
        if (item.evidence) root.updateEvidence(item.evidence);
        if (item.metadata) root.updateMetadata({ ...root.metadata, ...item.metadata });
        placed.push(root);
        return;
      }
      if (
        item.parentIndex !== null &&
        !(item.parentIndex >= 0 && item.parentIndex < index)
      ) {
        throw new ValidationError(
          `nodes[${index}].parentIndex must point to an earlier node`,
        );
      }
      const parent = item.parentIndex === null ? root : placed[item.parentIndex];
      const parentId = parent?.id ?? null;
      const order = orders.get(parentId) ?? nextOrder(existing, parentId);
      orders.set(parentId, order + 1);
      placed.push(
        IssueNode.create(
          {
            treeId: tree.id,
            parentId,
            depth: parent ? parent.depth + 1 : 0,
            order,
            label: item.label,
            kind: parent ? item.kind : tree.pattern === 'KPI' ? 'METRIC' : 'ISSUE',
            verification: item.verification,
            recommendation: item.recommendation,
            evidence: item.evidence,
            metadata: item.metadata,
          },
          this.issueNodeRepository.generateId(),
        ),
      );
    });

    if (input.rootQuestion !== undefined) {
      tree.changeRootQuestion(input.rootQuestion);
    }
    await this.issueTreeRepository.saveWithNodes(tree, placed);
    return placed;
  }

  /** ツリーを読み込み、編集権限を確認する。 */
  private async loadEditableTree(input: {
    userId: string;
    principal: AccessPrincipal;
    treeId: string;
  }): Promise<IssueTree> {
    // 1. ツリー存在確認
    const tree = await this.issueTreeRepository.findById(input.treeId);
    if (!tree) {
      throw new EntityNotFoundError('IssueTree', input.treeId);
    }

    // 2. プロジェクト存在確認
    const project = await this.projectRepository.findById(tree.projectId);
    if (!project) {
      throw new EntityNotFoundError('Project', tree.projectId);
    }

    // 3. 組織メンバー確認（プロジェクトスコープ認可）
    const isMember = await this.organizationRepository.isMember(
      project.organizationId,
      input.userId,
    );
    if (!isMember) {
      throw new ForbiddenError('You do not have access to this project');
    }

    // 3.5 プロジェクト単位 RBAC: ノード追加は書込のため edit 強制
    await this.projectAccess.assertPrincipalAccess(
      input.principal,
      tree.projectId,
      'edit',
    );

    return tree;
  }

  /** 根本原因は別ツリー（WHY型）のノードも参照できるが、同じプロジェクトに限る。 */
  private async isNodeInProject(nodeId: string, projectId: string): Promise<boolean> {
    const node = await this.issueNodeRepository.findById(nodeId);
    const tree = node && (await this.issueTreeRepository.findById(node.treeId));
    return tree?.projectId === projectId;
  }
}

/** 作成時の自動ルートのまま（ラベルがツリー名か問いで、判定・根拠も未入力）か。 */
export function isUntouchedRoot(root: IssueNode, tree: IssueTree): boolean {
  return (
    [tree.name, tree.rootQuestion?.trim()].includes(root.label) &&
    root.verification === 'NA' &&
    root.recommendation === 'NA' &&
    !root.evidence
  );
}

/** 兄弟（同じ親のノード）の末尾の次の order。 */
export function nextOrder(nodes: IssueNode[], parentId: string | null): number {
  return nodes
    .filter((n) => n.parentId === parentId)
    .reduce((max, n) => Math.max(max, n.order + 1), 0);
}
