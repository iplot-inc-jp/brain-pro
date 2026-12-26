import { Inject, Injectable } from '@nestjs/common';
import {
  DFD_REPOSITORY, IDfdRepository,
  PROJECT_REPOSITORY, ProjectRepository,
  ORGANIZATION_REPOSITORY, OrganizationRepository,
  EntityNotFoundError, ValidationError,
  DfdDiagram,
} from '../../../domain';
import { AccessPrincipal, ProjectAccessService } from '../../../infrastructure/services/project-access.service';
import { authorizeProject } from '../data-object/data-object-authz';
import { authorizeDiagram } from './dfd-authz';
import {
  DfdDiagramOutput, DfdDiagramSummaryOutput, toDfdDiagramOutput, toDfdDiagramSummaryOutput,
} from './dfd.output';

@Injectable()
export class ListDfdDiagramsUseCase {
  constructor(
    @Inject(DFD_REPOSITORY) private readonly repo: IDfdRepository,
    @Inject(PROJECT_REPOSITORY) private readonly projectRepo: ProjectRepository,
    @Inject(ORGANIZATION_REPOSITORY) private readonly orgRepo: OrganizationRepository,
    private readonly projectAccess: ProjectAccessService,
  ) {}

  async execute(input: { principal: AccessPrincipal; projectId: string }): Promise<DfdDiagramSummaryOutput[]> {
    await authorizeProject(this.projectRepo, this.orgRepo, input.projectId, input.principal, this.projectAccess, 'view');
    return (await this.repo.listDiagrams(input.projectId)).map(toDfdDiagramSummaryOutput);
  }
}

@Injectable()
export class CreateExtraDfdUseCase {
  constructor(
    @Inject(DFD_REPOSITORY) private readonly repo: IDfdRepository,
    @Inject(PROJECT_REPOSITORY) private readonly projectRepo: ProjectRepository,
    @Inject(ORGANIZATION_REPOSITORY) private readonly orgRepo: OrganizationRepository,
    private readonly projectAccess: ProjectAccessService,
  ) {}

  async execute(input: {
    principal: AccessPrincipal;
    projectId: string;
    title: string;
    copyFromId?: string | null;
  }): Promise<DfdDiagramOutput> {
    await authorizeProject(this.projectRepo, this.orgRepo, input.projectId, input.principal, this.projectAccess, 'edit');
    if (input.copyFromId) {
      const source = await this.repo.findDiagramById(input.copyFromId);
      if (source?.projectId !== input.projectId) {
        throw new EntityNotFoundError('DfdDiagram', input.copyFromId);
      }
    }
    const diagram = DfdDiagram.create(
      { projectId: input.projectId, title: input.title, isExtra: true },
      this.repo.generateId(),
    );
    return toDfdDiagramOutput(await this.repo.createExtraDiagram(diagram, input.copyFromId));
  }
}

@Injectable()
export class GetDfdDiagramUseCase {
  constructor(
    @Inject(DFD_REPOSITORY) private readonly repo: IDfdRepository,
    @Inject(PROJECT_REPOSITORY) private readonly projectRepo: ProjectRepository,
    @Inject(ORGANIZATION_REPOSITORY) private readonly orgRepo: OrganizationRepository,
    private readonly projectAccess: ProjectAccessService,
  ) {}

  async execute(input: { principal: AccessPrincipal; id: string }): Promise<DfdDiagramOutput> {
    await authorizeDiagram(this.repo, this.projectRepo, this.orgRepo, input.id, input.principal, this.projectAccess, 'view');
    const graph = await this.repo.findGraphByDiagramId(input.id);
    if (!graph) throw new EntityNotFoundError('DfdDiagram', input.id);
    return toDfdDiagramOutput(graph);
  }
}

@Injectable()
export class UpdateDfdDiagramUseCase {
  constructor(
    @Inject(DFD_REPOSITORY) private readonly repo: IDfdRepository,
    @Inject(PROJECT_REPOSITORY) private readonly projectRepo: ProjectRepository,
    @Inject(ORGANIZATION_REPOSITORY) private readonly orgRepo: OrganizationRepository,
    private readonly projectAccess: ProjectAccessService,
  ) {}

  async execute(input: {
    principal: AccessPrincipal;
    id: string;
    title?: string;
    order?: number;
  }): Promise<DfdDiagramOutput> {
    const diagram = await authorizeDiagram(this.repo, this.projectRepo, this.orgRepo, input.id, input.principal, this.projectAccess, 'edit');
    diagram.update({
      ...(input.title !== undefined && { title: input.title }),
      ...(input.order !== undefined && { order: input.order }),
    });
    await this.repo.updateDiagram(diagram);
    const graph = await this.repo.findGraphByDiagramId(input.id);
    if (!graph) throw new EntityNotFoundError('DfdDiagram', input.id);
    return toDfdDiagramOutput(graph);
  }
}

@Injectable()
export class DeleteDfdDiagramUseCase {
  constructor(
    @Inject(DFD_REPOSITORY) private readonly repo: IDfdRepository,
    @Inject(PROJECT_REPOSITORY) private readonly projectRepo: ProjectRepository,
    @Inject(ORGANIZATION_REPOSITORY) private readonly orgRepo: OrganizationRepository,
    private readonly projectAccess: ProjectAccessService,
  ) {}

  async execute(input: { principal: AccessPrincipal; id: string }): Promise<void> {
    const diagram = await authorizeDiagram(this.repo, this.projectRepo, this.orgRepo, input.id, input.principal, this.projectAccess, 'edit');
    if (diagram.kind !== 'EXTRA') {
      throw new ValidationError(
        '削除できるのは、追加した図だけです。プロジェクト全体の図と業務フローの図は削除できません。',
      );
    }
    await this.repo.deleteDiagram(input.id);
  }
}
