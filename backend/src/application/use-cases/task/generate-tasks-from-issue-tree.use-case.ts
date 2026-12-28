import { Inject, Injectable } from '@nestjs/common';
import {
  Task,
  ITaskRepository,
  TASK_REPOSITORY,
  ProjectRepository,
  PROJECT_REPOSITORY,
  OrganizationRepository,
  ORGANIZATION_REPOSITORY,
  IIssueNodeRepository,
  ISSUE_NODE_REPOSITORY,
  IIssueTreeRepository,
  ISSUE_TREE_REPOSITORY,
  IssueNodeKind,
  EntityNotFoundError,
  ForbiddenError,
} from '../../../domain';
import {
  ProjectAccessService,
  AccessPrincipal,
} from '../../../infrastructure/services/project-access.service';
import { nextSiblingOrder } from './task-graph';

/** リポジトリの戻り値からノード型を導出（IssueNode entity を直接 import せずに型を得る）。 */
type IssueNodeLike = Awaited<
  ReturnType<IIssueNodeRepository['findByTreeId']>
>[number];
import { toKnownItems, toMatch, type KnownMatch } from '../../../infrastructure/known-items/known-items';
import { PrismaService } from '../../../infrastructure/persistence/prisma/prisma.service';

/** タスク化する「打ち手・行動」ノードの種別。 */
const ACTIONABLE_KINDS: IssueNodeKind[] = ['ACTION', 'COUNTERMEASURE', 'OPTION'];

export interface GenerateTasksFromIssueTreeInput {
  userId: string;
  principal: AccessPrincipal;
  projectId: string;
  issueTreeId: string;
  /** 指定すると、このノードだけをタスクにする */
  nodeIds?: string[];
}

export interface GenerateTasksFromIssueTreeResult {
  /** 今回新規作成したタスク数。 */
  created: number;
  /** 既にタスク化済みでスキップしたノード数。 */
  skipped: number;
  /** 前に作ったタスクが削除されているので、作り直さなかったもの */
  known: KnownMatch[];
}

/**
 * イシューツリー（課題/調査/打ち手ツリー）1本から「一旦のガントチャート」を自動生成する。
 *
 * 打ち手・行動ノード（ACTION / COUNTERMEASURE / OPTION）をタスク化し、
 *  - ラベル → タスク名
 *  - そのノード → 論点(issueNodeId)に自動紐付け
 *  - ツリーの親子 → タスクの親子（直近の対象ノード祖先へ引き継ぎ）
 *  - 日付は空（後から調整）
 *  - 保留・不採用の打ち手と、その下はタスクにしない
 * とする。既にタスク化済みのノードはスキップし、再実行で増殖しない。
 * 作ったタスクが削除されているノードも作り直さない（nodeIds で選んだときだけ、もう一度作る）。
 */
@Injectable()
export class GenerateTasksFromIssueTreeUseCase {
  constructor(
    @Inject(TASK_REPOSITORY) private readonly taskRepository: ITaskRepository,
    @Inject(PROJECT_REPOSITORY)
    private readonly projectRepository: ProjectRepository,
    @Inject(ORGANIZATION_REPOSITORY)
    private readonly organizationRepository: OrganizationRepository,
    @Inject(ISSUE_NODE_REPOSITORY)
    private readonly issueNodeRepository: IIssueNodeRepository,
    @Inject(ISSUE_TREE_REPOSITORY)
    private readonly issueTreeRepository: IIssueTreeRepository,
    private readonly projectAccess: ProjectAccessService,
    private readonly prisma: PrismaService,
  ) {}

  async execute(
    input: GenerateTasksFromIssueTreeInput,
  ): Promise<GenerateTasksFromIssueTreeResult> {
    const project = await this.projectRepository.findById(input.projectId);
    if (!project) throw new EntityNotFoundError('Project', input.projectId);
    const isMember = await this.organizationRepository.isMember(
      project.organizationId,
      input.userId,
    );
    if (!isMember) {
      throw new ForbiddenError('You do not have access to this project');
    }
    await this.projectAccess.assertPrincipalAccess(
      input.principal,
      input.projectId,
      'edit',
    );

    const tree = await this.issueTreeRepository.findById(input.issueTreeId);
    if (!tree || tree.projectId !== input.projectId) {
      throw new EntityNotFoundError('IssueTree', input.issueTreeId);
    }

    const nodes = await this.issueNodeRepository.findByTreeId(tree.id);
    const nodeById = new Map<string, IssueNodeLike>(
      nodes.map((n) => [n.id, n]),
    );

    // 既に論点として紐付くタスクがあるノードは重複生成せず、そのタスクを親子の引き継ぎに使う。
    const existing = await this.taskRepository.findByProjectId(input.projectId);
    const nodeIdToTaskId = new Map<string, string>();
    for (const t of existing) {
      if (t.issueNodeId && !nodeIdToTaskId.has(t.issueNodeId)) {
        nodeIdToTaskId.set(t.issueNodeId, t.id);
      }
    }

    /** 自分か上のどこかが、保留・不採用になっている。 */
    const isSetAside = (n: IssueNodeLike): boolean => {
      const seen = new Set<string>();
      for (
        let at: IssueNodeLike | undefined = n;
        at && !seen.has(at.id);
        at = at.parentId ? nodeById.get(at.parentId) : undefined
      ) {
        if (at.recommendation === 'HOLD' || at.recommendation === 'REJECT') return true;
        seen.add(at.id);
      }
      return false;
    };
    const chosen = input.nodeIds && new Set(input.nodeIds);
    const isActionable = (n: IssueNodeLike): boolean =>
      ACTIONABLE_KINDS.includes(n.kind) &&
      n.label.trim().length > 0 &&
      (chosen ? chosen.has(n.id) : !isSetAside(n));

    const gone = chosen ? new Map<string, KnownMatch>() : await this.deletedTasks(input.projectId);
    const wanted = nodes.filter((n) => isActionable(n));
    const actionable = wanted.filter((n) => nodeIdToTaskId.has(n.id) || !gone.has(n.id));
    const known = wanted.filter((n) => !actionable.includes(n)).map((n) => gone.get(n.id)!);
    const targets = actionable.filter((n) => !nodeIdToTaskId.has(n.id));
    const skipped = actionable.length - targets.length;

    // 選んだ分だけのときも、もうタスクになっている親の下には入れる
    const actionableIds = new Set([...actionable.map((n) => n.id), ...nodeIdToTaskId.keys()]);

    // タスク親子に引き継ぐため、最も近い「対象ノード」の祖先を辿る（タスク化済みのノードも含む）。
    const nearestActionableAncestor = (n: IssueNodeLike): string | null => {
      let pid = n.parentId;
      const seen = new Set<string>();
      while (pid && !seen.has(pid)) {
        seen.add(pid);
        if (actionableIds.has(pid)) return pid;
        pid = nodeById.get(pid)?.parentId ?? null;
      }
      return null;
    };

    const depthOf = (n: IssueNodeLike): number => {
      let d = 0;
      let pid = n.parentId;
      const seen = new Set<string>();
      while (pid && !seen.has(pid)) {
        seen.add(pid);
        d++;
        pid = nodeById.get(pid)?.parentId ?? null;
      }
      return d;
    };

    // 親タスクが先に存在するよう、浅い順 → order 順で生成する。
    const ordered = [...targets].sort(
      (a, b) => depthOf(a) - depthOf(b) || a.order - b.order,
    );

    const created: Task[] = [];
    for (const node of ordered) {
      const ancestorNodeId = nearestActionableAncestor(node);
      const parentId = ancestorNodeId
        ? nodeIdToTaskId.get(ancestorNodeId) ?? null
        : null;
      const task = Task.create(
        {
          projectId: input.projectId,
          parentId,
          title: node.label.trim(),
          issueNodeId: node.id,
          status: 'OPEN',
          priority: 'MEDIUM',
          order: nextSiblingOrder([...existing, ...created], parentId),
        },
        this.taskRepository.generateId(),
      );
      nodeIdToTaskId.set(node.id, task.id);
      created.push(task);
    }
    // 親が先に並んでいるので、この順のまま 1 トランザクションで保存する。
    if (created.length > 0) await this.taskRepository.saveMany(created);

    return { created: created.length, skipped: skipped + known.length, known };
  }

  /** 論点のノード → そこから作って、そのあと削除したタスク */
  private async deletedTasks(projectId: string): Promise<Map<string, KnownMatch>> {
    const rows = await this.prisma.task.findMany({ where: { projectId, isDeleted: true, issueNodeId: { not: null } }, orderBy: { deletedAt: 'asc' } });
    return new Map(rows.flatMap((row) => toKnownItems('task', [row]).map((item) => [row.issueNodeId!, toMatch(item)] as const)));
  }
}
