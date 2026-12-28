import { Inject, Injectable } from '@nestjs/common';
import {
  GapItem,
  GapPriority,
  GapStatus,
  IGapItemRepository,
  GAP_ITEM_REPOSITORY,
  ProjectRepository,
  PROJECT_REPOSITORY,
  OrganizationRepository,
  ORGANIZATION_REPOSITORY,
  EntityNotFoundError,
  ForbiddenError,
} from '../../../domain';
import { PrismaService } from '../../../infrastructure/persistence/prisma/prisma.service';
import { assertGapReferences } from './assert-gap-references';

export interface CreateGapItemInput {
  userId: string;
  projectId: string;
  phaseId?: string | null;
  businessArea: string;
  asisDescription?: string | null;
  tobeDescription?: string | null;
  gapDescription?: string | null;
  priority?: GapPriority;
  ownerName?: string | null;
  order?: number;
  /** この GAP のすぐ下に入れる */
  after?: string;
  asisFlowId?: string | null;
  asisNodeId?: string | null;
  tobeFlowId?: string | null;
  tobeNodeId?: string | null;
  issueTreeId?: string | null;
  subProjectId?: string | null;
}

export interface GapItemOutput {
  id: string;
  projectId: string;
  phaseId: string | null;
  businessArea: string;
  asisDescription: string | null;
  tobeDescription: string | null;
  gapDescription: string | null;
  priority: GapPriority;
  status: GapStatus;
  ownerName: string | null;
  order: number;
  outOfScope: boolean;
  asisFlowId: string | null;
  asisNodeId: string | null;
  tobeFlowId: string | null;
  tobeNodeId: string | null;
  issueTreeId: string | null;
  subProjectId: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export function toGapItemOutput(gapItem: GapItem): GapItemOutput {
  return {
    id: gapItem.id,
    projectId: gapItem.projectId,
    phaseId: gapItem.phaseId,
    businessArea: gapItem.businessArea,
    asisDescription: gapItem.asisDescription,
    tobeDescription: gapItem.tobeDescription,
    gapDescription: gapItem.gapDescription,
    priority: gapItem.priority,
    status: gapItem.status,
    ownerName: gapItem.ownerName,
    order: gapItem.order,
    outOfScope: gapItem.outOfScope,
    asisFlowId: gapItem.asisFlowId,
    asisNodeId: gapItem.asisNodeId,
    tobeFlowId: gapItem.tobeFlowId,
    tobeNodeId: gapItem.tobeNodeId,
    issueTreeId: gapItem.issueTreeId,
    subProjectId: gapItem.subProjectId,
    createdAt: gapItem.createdAt,
    updatedAt: gapItem.updatedAt,
  };
}

/**
 * GAP作成ユースケース
 */
@Injectable()
export class CreateGapItemUseCase {
  constructor(
    @Inject(GAP_ITEM_REPOSITORY)
    private readonly gapItemRepository: IGapItemRepository,
    @Inject(PROJECT_REPOSITORY)
    private readonly projectRepository: ProjectRepository,
    @Inject(ORGANIZATION_REPOSITORY)
    private readonly organizationRepository: OrganizationRepository,
    private readonly prisma: PrismaService,
  ) {}

  async execute(input: CreateGapItemInput): Promise<GapItemOutput> {
    // 1. プロジェクト存在確認
    const project = await this.projectRepository.findById(input.projectId);
    if (!project) {
      throw new EntityNotFoundError('Project', input.projectId);
    }

    // 2. 組織メンバー確認
    const isMember = await this.organizationRepository.isMember(
      project.organizationId,
      input.userId,
    );
    if (!isMember) {
      throw new ForbiddenError('You are not a member of this organization');
    }

    // 2.5 紐付け先（フロー・ノード・課題ツリー等）が同じプロジェクトのものか確認
    await assertGapReferences(this.prisma, input.projectId, input);

    // 表示順の省略時は末尾に置く（全件 0 だと並びが安定しない）
    const order =
      input.order ?? (await this.placeOf(input.projectId, input.after));

    // 3. ID生成
    const id = this.gapItemRepository.generateId();

    // 4. エンティティ生成
    const gapItem = GapItem.create(
      {
        projectId: input.projectId,
        phaseId: input.phaseId,
        businessArea: input.businessArea,
        asisDescription: input.asisDescription,
        tobeDescription: input.tobeDescription,
        gapDescription: input.gapDescription,
        priority: input.priority,
        ownerName: input.ownerName,
        order,
        asisFlowId: input.asisFlowId,
        asisNodeId: input.asisNodeId,
        tobeFlowId: input.tobeFlowId,
        tobeNodeId: input.tobeNodeId,
        issueTreeId: input.issueTreeId,
        subProjectId: input.subProjectId,
      },
      id,
    );

    // 5. 永続化
    await this.gapItemRepository.save(gapItem);

    // 6. 出力返却
    return toGapItemOutput(gapItem);
  }

  /** after の行のすぐ下の表示順。下の行は、互いの順を保ったまま後ろへずらす。無ければ末尾 */
  private async placeOf(projectId: string, after?: string): Promise<number> {
    const items = await this.gapItemRepository.findByProjectId(projectId);
    const at = items.findIndex((g) => g.id === after);
    if (at < 0) return items.reduce((max, g) => Math.max(max, g.order + 1), 0);
    const below = items.slice(at + 1).map((g) => g.id);
    if (below.length > 0) {
      await this.prisma.gapItem.updateMany({
        where: { id: { in: below } },
        data: { order: { increment: 2 } },
      });
    }
    return items[at].order + 1;
  }
}
