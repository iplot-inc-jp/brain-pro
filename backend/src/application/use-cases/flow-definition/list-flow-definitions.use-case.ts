import { Inject, Injectable } from '@nestjs/common';
import {
  FLOW_DEFINITION_REPOSITORY, IFlowDefinitionRepository,
  PROJECT_REPOSITORY, ProjectRepository,
  ORGANIZATION_REPOSITORY, OrganizationRepository,
  EntityNotFoundError, ForbiddenError,
} from '../../../domain';
import { FlowKindValue } from '../../../domain/entities/business-flow.entity';
import { toFlowDefinitionOutput } from './flow-definition.output';
import { FlowContentService } from '../../../infrastructure/services/flow-content.service';
import type { FlowContent } from '../../flow-content/flow-content';

export interface ListFlowDefinitionsInput { userId: string; projectId: string; }
export interface FlowDefinitionRow {
  flowId: string; flowName: string; kind: FlowKindValue;
  parentId: string | null; depth: number;
  definition: ReturnType<typeof toFlowDefinitionOutput>;
  /** フロー図から分かること（手順・担当・入出力・システムなど。これが正） */
  fromFlow: FlowContent;
  /** fromFlow の INPUT / OUTPUT の名前 */
  inputItems: string[];
  outputItems: string[];
  // フローに紐づく添付ファイル件数（一覧のバッジ表示用）
  attachmentCount: number;
}

@Injectable()
export class ListFlowDefinitionsUseCase {
  constructor(
    @Inject(FLOW_DEFINITION_REPOSITORY) private readonly repo: IFlowDefinitionRepository,
    @Inject(PROJECT_REPOSITORY) private readonly projectRepo: ProjectRepository,
    @Inject(ORGANIZATION_REPOSITORY) private readonly orgRepo: OrganizationRepository,
    private readonly flowContent: FlowContentService,
  ) {}

  async execute(input: ListFlowDefinitionsInput): Promise<FlowDefinitionRow[]> {
    const project = await this.projectRepo.findById(input.projectId);
    if (!project) throw new EntityNotFoundError('Project', input.projectId);
    if (!(await this.orgRepo.isMember(project.organizationId, input.userId))) {
      throw new ForbiddenError('You are not a member of this organization');
    }
    const [rows, contents] = await Promise.all([
      this.repo.findByProjectId(input.projectId),
      this.flowContent.contentsOfProject(input.projectId),
    ]);
    // 2つの読み取りのあいだに消えたフローは除く
    return rows.filter((r) => contents.has(r.flowId)).map((r) => {
      const fromFlow = contents.get(r.flowId)!;
      return {
        flowId: r.flowId, flowName: r.flowName, kind: r.kind,
        parentId: r.parentId, depth: r.depth,
        definition: toFlowDefinitionOutput(r.flowId, r.definition),
        fromFlow,
        inputItems: fromFlow.inputs.map((i) => i.name), outputItems: fromFlow.outputs.map((i) => i.name),
        attachmentCount: r.attachmentCount,
      };
    });
  }
}
