import { Inject, Injectable } from '@nestjs/common';
import {
  ITaskRepository,
  TASK_REPOSITORY,
  ProjectRepository,
  PROJECT_REPOSITORY,
  OrganizationRepository,
  ORGANIZATION_REPOSITORY,
  EntityNotFoundError,
  ForbiddenError,
  TaskDependencyType,
  ValidationError,
} from '../../../domain';
import { findDependencyCycle, isAncestorOf } from './task-graph';
import {
  TaskDependencyOutput,
  toTaskDependencyOutput,
} from './task.output';
import {
  ProjectAccessService,
  AccessPrincipal,
} from '../../../infrastructure/services/project-access.service';

export interface AddTaskDependencyInput {
  userId: string;
  principal: AccessPrincipal;
  /** 後続タスク（このタスクが predecessor を待つ） */
  successorId: string;
  /** 先行タスク */
  predecessorId: string;
  /** 依存タイプ（省略時は FS。既にある依存なら変更なし） */
  type?: TaskDependencyType;
  /** ラグ（日）。負値は前倒し */
  lagDays?: number;
}

/**
 * タスク依存関係追加ユースケース（predecessor -> successor）。
 * 自己依存・循環（間接を含む）・親子間の依存を防止する。既にある組なら type / lagDays を更新する。
 */
@Injectable()
export class AddTaskDependencyUseCase {
  constructor(
    @Inject(TASK_REPOSITORY)
    private readonly taskRepository: ITaskRepository,
    @Inject(PROJECT_REPOSITORY)
    private readonly projectRepository: ProjectRepository,
    @Inject(ORGANIZATION_REPOSITORY)
    private readonly organizationRepository: OrganizationRepository,
    private readonly projectAccess: ProjectAccessService,
  ) {}

  async execute(
    input: AddTaskDependencyInput,
  ): Promise<TaskDependencyOutput> {
    if (input.predecessorId === input.successorId) {
      throw new ValidationError('A task cannot depend on itself');
    }

    const successor = await this.taskRepository.findById(input.successorId);
    if (!successor) {
      throw new EntityNotFoundError('Task', input.successorId);
    }

    const project = await this.projectRepository.findById(successor.projectId);
    if (!project) {
      throw new EntityNotFoundError('Project', successor.projectId);
    }

    const isMember = await this.organizationRepository.isMember(
      project.organizationId,
      input.userId,
    );
    if (!isMember) {
      throw new ForbiddenError('You are not a member of this organization');
    }

    // プロジェクト単位 RBAC: 依存追加は書込のため edit 強制
    await this.projectAccess.assertPrincipalAccess(
      input.principal,
      successor.projectId,
      'edit',
    );

    const predecessor = await this.taskRepository.findById(
      input.predecessorId,
    );
    if (!predecessor || predecessor.projectId !== successor.projectId) {
      throw new EntityNotFoundError('Task', input.predecessorId);
    }

    const [tasks, dependencies] = await Promise.all([
      this.taskRepository.findByProjectId(successor.projectId),
      this.taskRepository.findDependenciesByProjectId(successor.projectId),
    ]);

    // 親の期間は子から決まるので、親子のあいだに依存を張ると互いに押し合って日程が定まらない。
    const parentOf = new Map(tasks.map((t) => [t.id, t.parentId]));
    if (
      isAncestorOf(parentOf, predecessor.id, successor.id) ||
      isAncestorOf(parentOf, successor.id, predecessor.id)
    ) {
      throw new ValidationError('親子関係にあるタスク同士に依存は設定できません');
    }

    const cycle = findDependencyCycle(dependencies, predecessor.id, successor.id);
    if (cycle) {
      const titleOf = new Map(tasks.map((t) => [t.id, t.title]));
      const path = [...cycle, successor.id].map((id) => titleOf.get(id) ?? id).join(' → ');
      throw new ValidationError(`この依存を追加すると循環します: ${path}`);
    }

    const dep = await this.taskRepository.addDependency(
      input.predecessorId,
      input.successorId,
      {
        ...(input.type !== undefined ? { type: input.type } : {}),
        ...(input.lagDays !== undefined ? { lagDays: input.lagDays } : {}),
      },
    );

    return toTaskDependencyOutput(dep);
  }
}
