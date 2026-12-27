import { Inject, Injectable } from '@nestjs/common';
import {
  InformationCategoryValue,
  IInformationTypeRepository,
  INFORMATION_TYPE_REPOSITORY,
  ProjectRepository,
  PROJECT_REPOSITORY,
  OrganizationRepository,
  ORGANIZATION_REPOSITORY,
  EntityNotFoundError,
  ForbiddenError,
} from '../../../domain';
import { PrismaService } from '../../../infrastructure/persistence/prisma/prisma.service';
import { assertProjectReferences } from '../assert-project-references';
import {
  InformationTypeOutput,
  toInformationTypeOutput,
} from './information-type.output';
import {
  AccessPrincipal,
  ProjectAccessService,
} from '../../../infrastructure/services/project-access.service';

export interface UpdateInformationTypeInput {
  userId: string;
  principal: AccessPrincipal;
  informationTypeId: string;
  name?: string;
  category?: InformationCategoryValue;
  description?: string | null;
  order?: number;
  // 紐づくサブ領域（共通マスタ基盤。任意）
  subProjectId?: string | null;
  /** この帳票に結ぶカタログ表（渡すと、無いものは外れる） */
  tableIds?: string[];
}

/**
 * 情報種別更新ユースケース
 */
@Injectable()
export class UpdateInformationTypeUseCase {
  constructor(
    @Inject(INFORMATION_TYPE_REPOSITORY)
    private readonly informationTypeRepository: IInformationTypeRepository,
    @Inject(PROJECT_REPOSITORY)
    private readonly projectRepository: ProjectRepository,
    @Inject(ORGANIZATION_REPOSITORY)
    private readonly organizationRepository: OrganizationRepository,
    private readonly projectAccess: ProjectAccessService,
    private readonly prisma: PrismaService,
  ) {}

  async execute(input: UpdateInformationTypeInput): Promise<InformationTypeOutput> {
    const informationType = await this.informationTypeRepository.findById(
      input.informationTypeId,
    );
    if (!informationType) {
      throw new EntityNotFoundError('InformationType', input.informationTypeId);
    }

    const project = await this.projectRepository.findById(
      informationType.projectId,
    );
    if (!project) {
      throw new EntityNotFoundError('Project', informationType.projectId);
    }

    const isMember = await this.organizationRepository.isMember(
      project.organizationId,
      input.userId,
    );
    if (!isMember) {
      throw new ForbiddenError('You are not a member of this organization');
    }

    // プロジェクト単位 RBAC: 情報種別更新は書込のため edit 強制
    await this.projectAccess.assertPrincipalAccess(
      input.principal,
      informationType.projectId,
      'edit',
    );

    await assertProjectReferences(this.prisma, informationType.projectId, [
      { subProjectId: input.subProjectId },
      ...(input.tableIds ?? []).map((tableId) => ({ tableId })),
    ]);

    informationType.update({
      name: input.name,
      category: input.category,
      description: input.description,
      order: input.order,
      subProjectId: input.subProjectId,
    });
    await this.informationTypeRepository.save(informationType);
    if (input.tableIds) {
      const [projectId, informationTypeId] = [informationType.projectId, informationType.id];
      await this.prisma.$transaction([
        this.prisma.table.updateMany({ where: { projectId, informationTypeId, id: { notIn: input.tableIds } }, data: { informationTypeId: null } }),
        this.prisma.table.updateMany({ where: { projectId, id: { in: input.tableIds } }, data: { informationTypeId } }),
      ]);
    }

    const counts = await this.informationTypeRepository.countAttachmentsByProjectId(
      informationType.projectId,
    );
    return toInformationTypeOutput(
      informationType,
      counts.get(informationType.id) ?? 0,
    );
  }
}
