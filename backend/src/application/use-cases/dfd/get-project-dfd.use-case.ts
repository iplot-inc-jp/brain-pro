import { Inject, Injectable } from '@nestjs/common';
import {
  DFD_REPOSITORY, IDfdRepository,
  PROJECT_REPOSITORY, ProjectRepository,
  ORGANIZATION_REPOSITORY, OrganizationRepository,
  EntityNotFoundError, ForbiddenError,
  DfdDiagram,
} from '../../../domain';
import { DfdDiagramOutput, toDfdDiagramOutput } from './dfd.output';

export interface GetProjectDfdInput { userId: string; projectId: string; }

/** プロジェクト全体のDFDの get-or-create（追加の図は対象にしない） */
@Injectable()
export class GetProjectDfdUseCase {
  constructor(
    @Inject(DFD_REPOSITORY) private readonly repo: IDfdRepository,
    @Inject(PROJECT_REPOSITORY) private readonly projectRepo: ProjectRepository,
    @Inject(ORGANIZATION_REPOSITORY) private readonly orgRepo: OrganizationRepository,
  ) {}

  async execute(input: GetProjectDfdInput): Promise<DfdDiagramOutput> {
    const project = await this.projectRepo.findById(input.projectId);
    if (!project) throw new EntityNotFoundError('Project', input.projectId);
    if (!(await this.orgRepo.isMember(project.organizationId, input.userId))) {
      throw new ForbiddenError('You are not a member of this organization');
    }

    const diagram = DfdDiagram.create(
      { projectId: project.id, title: project.name },
      this.repo.generateId(),
    );
    return toDfdDiagramOutput(await this.repo.findOrCreateMainDiagram(diagram));
  }
}
