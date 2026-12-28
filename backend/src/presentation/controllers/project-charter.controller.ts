import { Controller, Get, Put, Body, Param,
  UseGuards,
} from '@nestjs/common';
import {
  ApiTags,
  ApiOperation,
  ApiResponse,
  ApiBearerAuth,
  ApiParam,
  ApiProperty,
} from '@nestjs/swagger';
import {
  IsArray,
  IsBoolean,
  IsIn,
  IsObject,
  IsOptional,
  IsString,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';
import { randomUUID } from 'crypto';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../infrastructure/persistence/prisma/prisma.service';
import {
  EntityNotFoundError,
  ForbiddenError,
  ValidationError,
  CHARTER_SCOPE_KINDS,
  mergeCharterDetails,
} from '../../domain';
import {
  CurrentUser,
  CurrentUserPayload,
} from '../decorators/current-user.decorator';
import { ProjectScopedAccess } from '../decorators/project-scoped-access.decorator';
import { ProjectAccessGuard } from '../guards/project-access.guard';

// ========== DTOs ==========

/** 文章1項目。省略=変えない、null・空文字=空にする。 */
function DetailText(description: string): PropertyDecorator {
  return (target, key) => {
    ApiProperty({ description, required: false, nullable: true })(target, key);
    IsOptional()(target, key);
    IsString()(target, key);
  };
}

/** 入れ子のかたまり。省略した項目は変えない。 */
function DetailBlock(
  description: string,
  type: () => new () => object,
): PropertyDecorator {
  return (target, key) => {
    ApiProperty({ description, required: false, type })(target, key);
    IsOptional()(target, key);
    IsObject()(target, key);
    ValidateNested()(target, key);
    Type(type)(target, key);
  };
}

/** 表。行は id で突き合わせる（省略した行は残る）。 */
function DetailRows(
  description: string,
  type: () => new () => object,
): PropertyDecorator {
  return (target, key) => {
    ApiProperty({ description, required: false, type, isArray: true })(
      target,
      key,
    );
    IsOptional()(target, key);
    IsArray()(target, key);
    ValidateNested({ each: true })(target, key);
    Type(type)(target, key);
  };
}

class CharterRowDto {
  @ApiProperty({
    description: '行のID。省略すると新しい行として末尾に足す',
    required: false,
  })
  @IsOptional()
  @IsString()
  id?: string;

  @ApiProperty({
    description:
      'true でこの行を削除する（details.deleted に残る）。false で、削除した行を元に戻す',
    required: false,
  })
  @IsOptional()
  @IsBoolean()
  deleted?: boolean;

  @ApiProperty({
    description: '新しい行を、この ID の行のすぐ下に入れる。省略すると末尾',
    required: false,
  })
  @IsOptional()
  @IsString()
  after?: string;
}

class CharterGoalDto extends CharterRowDto {
  @DetailText('目標')
  goal?: string | null;

  @DetailText('指標（何で測るか）')
  metric?: string | null;

  @DetailText('いまの値')
  current?: string | null;

  @DetailText('目指す値')
  target?: string | null;

  @DetailText('期限')
  due?: string | null;
}

class CharterCriterionDto extends CharterRowDto {
  @DetailText('基準')
  criterion?: string | null;

  @DetailText('確かめ方')
  method?: string | null;

  @ApiProperty({
    description:
      '判定する人（ステークホルダーの ID）。渡すと並びごと入れ替わる。空の配列か null で外す',
    required: false,
    nullable: true,
    type: [String],
  })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  judgeIds?: string[] | null;

  @DetailText('判定する人のうち、ステークホルダーに登録していない相手')
  judge?: string | null;

  @DetailText('時期')
  timing?: string | null;
}

class CharterBackgroundDto {
  @DetailText('きっかけ・経緯')
  trigger?: string | null;

  @DetailText('外部環境の変化（市場・法令・取引先）')
  environment?: string | null;

  @DetailText('いま困っていることと影響')
  problem?: string | null;

  @DetailText('なぜ今やるのか（やらないとどうなるか）')
  whyNow?: string | null;
}

class CharterPurposeDto {
  @DetailText('会社の方針・経営目標とのつながり')
  strategy?: string | null;

  @DetailText('このプロジェクトで実現すること')
  outcome?: string | null;

  @DetailRows('測れる目標', () => CharterGoalDto)
  goals?: CharterGoalDto[];
}

class CharterSuccessDto {
  @DetailRows('成功基準の表', () => CharterCriterionDto)
  criteria?: CharterCriterionDto[];
}

class CharterResourceRowDto extends CharterRowDto {
  @DetailText('項目（例: 体制、在庫のシステム、初期費用）')
  topic?: string | null;

  @DetailText('ASIS（いまの状態）')
  asis?: string | null;

  @DetailText('TOBE（めざす状態）')
  tobe?: string | null;

  @DetailText('GAP（ASIS と TOBE の差）')
  gap?: string | null;

  @ApiProperty({
    description:
      'つながる GAP 一覧の項目の ID。渡すと並びごと入れ替わる。空の配列か null で外す',
    required: false,
    nullable: true,
    type: [String],
  })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  gapItemIds?: string[] | null;
}

class CharterResourceDto {
  @DetailRows('1行に1つの項目。いま → めざす姿 → 差 を並べる', () => CharterResourceRowDto)
  rows?: CharterResourceRowDto[];

  @DetailText('前の形。種類と同じ名前の ID の行の ASIS に入る（rows を使う）')
  asis?: string | null;

  @DetailText('前の形。種類と同じ名前の ID の行の TOBE に入る（rows を使う）')
  tobe?: string | null;

  @DetailText('前の形。種類と同じ名前の ID の行の GAP に入る（rows を使う）')
  gap?: string | null;
}

class CharterResourcesDto {
  @DetailBlock('人（体制・人数・スキル・役割）', () => CharterResourceDto)
  people?: CharterResourceDto;

  @DetailBlock('もの（設備・システム・道具・情報）', () => CharterResourceDto)
  assets?: CharterResourceDto;

  @DetailBlock('金（費用・売上・投資・予算）', () => CharterResourceDto)
  money?: CharterResourceDto;
}

class CharterScopeItemDto extends CharterRowDto {
  @ApiProperty({
    description: 'IN=実施すること / OUT=対象外。省略すると IN',
    required: false,
    enum: CHARTER_SCOPE_KINDS,
  })
  @IsOptional()
  @IsIn(CHARTER_SCOPE_KINDS)
  kind?: (typeof CHARTER_SCOPE_KINDS)[number];

  @DetailText('項目（例: 在庫の業務、販売管理）')
  item?: string | null;

  @DetailText('内容・理由')
  note?: string | null;

  @ApiProperty({
    description: 'つながる要求の ID。渡すと並びごと入れ替わる。空の配列か null で外す',
    required: false,
    nullable: true,
    type: [String],
  })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  requirementIds?: string[] | null;

  @ApiProperty({
    description: 'つながる GAP 一覧の項目の ID。渡すと並びごと入れ替わる。空の配列か null で外す',
    required: false,
    nullable: true,
    type: [String],
  })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  gapItemIds?: string[] | null;
}

class CharterScopeDto {
  @DetailRows('スコープの表。1行に1つの項目', () => CharterScopeItemDto)
  items?: CharterScopeItemDto[];
}

class CharterDetailsDto {
  @DetailBlock('背景の小項目', () => CharterBackgroundDto)
  background?: CharterBackgroundDto;

  @DetailBlock('目的の小項目と測れる目標', () => CharterPurposeDto)
  purpose?: CharterPurposeDto;

  @DetailBlock('成功基準の表', () => CharterSuccessDto)
  success?: CharterSuccessDto;

  @DetailBlock('会社としての 人・もの・金（それぞれ何行でも。1行に ASIS → TOBE → GAP）', () => CharterResourcesDto)
  resources?: CharterResourcesDto;

  @DetailBlock('スコープ（実施することと対象外）', () => CharterScopeDto)
  scope?: CharterScopeDto;

  @ApiProperty({
    description:
      '人が表から削除した行。読み取り専用で、送っても変わらない。元に戻すときは、その行を deleted: false で送る',
    required: false,
    type: 'array',
    items: { type: 'object' },
  })
  @IsOptional()
  @IsArray()
  deleted?: unknown[];
}

export class UpsertProjectCharterDto {
  @ApiProperty({ description: '背景', required: false, nullable: true })
  @IsOptional()
  @IsString()
  background?: string | null;

  @ApiProperty({ description: '目的', required: false, nullable: true })
  @IsOptional()
  @IsString()
  purpose?: string | null;

  @ApiProperty({ description: '成功基準', required: false, nullable: true })
  @IsOptional()
  @IsString()
  successCriteria?: string | null;

  @ApiProperty({ description: '範囲の文章。1件ずつ書くときは details.scope.items を使う', required: false, nullable: true })
  @IsOptional()
  @IsString()
  scopeIn?: string | null;

  @ApiProperty({ description: '対象外の文章。1件ずつ書くときは details.scope.items を使う', required: false, nullable: true })
  @IsOptional()
  @IsString()
  scopeOut?: string | null;

  @ApiProperty({ description: '予算の補足。金額は、ロードマップのフェーズごとに持つ（roadmap-phases の budget）', required: false, nullable: true })
  @IsOptional()
  @IsString()
  budgetNote?: string | null;

  @ApiProperty({
    description: '承認者ステークホルダーID',
    required: false,
    nullable: true,
  })
  @IsOptional()
  @IsString()
  approverStakeholderId?: string | null;

  @ApiProperty({
    description: 'スポンサーステークホルダーID',
    required: false,
    nullable: true,
  })
  @IsOptional()
  @IsString()
  sponsorStakeholderId?: string | null;

  @ApiProperty({
    description:
      '小項目・表・人もの金の行。渡した項目だけが変わる（省略した項目は残る）。項目に null を渡すとその項目を、details に null を渡すと全部を空にする',
    required: false,
    nullable: true,
    type: () => CharterDetailsDto,
  })
  @IsOptional()
  @IsObject()
  @ValidateNested()
  @Type(() => CharterDetailsDto)
  details?: CharterDetailsDto | null;
}

/** ほかの画面で管理している、憲章の関連項目の件数。 */
export interface CharterRelatedCounts {
  requirements: number;
  gaps: number;
  gapsOutOfScope: number;
  constraints: number;
  assumptions: number;
  budgetConstraints: number;
  milestones: number;
  risks: number;
  kpis: number;
}

@ApiTags('プロジェクト憲章')
@ApiBearerAuth()
@ProjectScopedAccess()
@UseGuards(ProjectAccessGuard)
@Controller('projects/:projectId/charter')
export class ProjectCharterController {
  constructor(private readonly prisma: PrismaService) {}

  // project → org メンバー確認（スーパー管理者は常に許可）
  private async assertProjectMember(
    projectId: string,
    userId: string,
  ): Promise<void> {
    const project = await this.prisma.project.findUnique({
      where: { id: projectId },
      select: { organizationId: true },
    });
    if (!project) {
      throw new EntityNotFoundError('Project', projectId);
    }

    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { isSuperAdmin: true },
    });
    if (user?.isSuperAdmin) return;

    const member = await this.prisma.organizationMember.findUnique({
      where: {
        organizationId_userId: {
          organizationId: project.organizationId,
          userId,
        },
      },
      select: { id: true },
    });
    if (!member) {
      throw new ForbiddenError('You are not a member of this organization');
    }
  }

  // ステークホルダーが存在し、同一プロジェクトに属するか検証
  private async assertStakeholderInProject(
    stakeholderId: string,
    projectId: string,
  ): Promise<void> {
    const stakeholder = await this.prisma.stakeholder.findUnique({
      where: { id: stakeholderId },
      select: { projectId: true },
    });
    if (!stakeholder) {
      throw new EntityNotFoundError('Stakeholder', stakeholderId);
    }
    if (stakeholder.projectId !== projectId) {
      throw new ValidationError(
        '指定したステークホルダーは、このプロジェクトのものではありません',
      );
    }
  }

  @Get()
  @ApiOperation({ summary: 'プロジェクト憲章取得（未作成なら null）' })
  @ApiParam({ name: 'projectId', description: 'プロジェクトID' })
  @ApiResponse({ status: 403, description: '権限がありません' })
  @ApiResponse({ status: 404, description: 'プロジェクトが見つかりません' })
  async get(
    @CurrentUser() user: CurrentUserPayload,
    @Param('projectId') projectId: string,
  ) {
    await this.assertProjectMember(projectId, user.id);

    const charter = await this.prisma.projectCharter.findUnique({
      where: { projectId },
    });
    return charter ?? null;
  }

  @Get('related')
  @ApiOperation({
    summary:
      'ほかの画面で管理している関連項目（範囲・前提・制約・予算・マイルストーン・リスク・KPI）の件数',
  })
  @ApiParam({ name: 'projectId', description: 'プロジェクトID' })
  @ApiResponse({ status: 403, description: '権限がありません' })
  @ApiResponse({ status: 404, description: 'プロジェクトが見つかりません' })
  async related(
    @CurrentUser() user: CurrentUserPayload,
    @Param('projectId') projectId: string,
  ): Promise<CharterRelatedCounts> {
    await this.assertProjectMember(projectId, user.id);

    const [
      requirements,
      gaps,
      gapsOutOfScope,
      allConstraints,
      assumptions,
      budgetConstraints,
      milestones,
      risks,
      kpis,
    ] = await Promise.all([
      this.prisma.requirement.count({ where: { projectId } }),
      this.prisma.gapItem.count({ where: { projectId } }),
      this.prisma.gapItem.count({ where: { projectId, outOfScope: true } }),
      this.prisma.constraint.count({ where: { projectId } }),
      this.prisma.constraint.count({ where: { projectId, kind: 'ASSUMPTION' } }),
      this.prisma.constraint.count({
        where: { projectId, category: { contains: '予算' } },
      }),
      this.prisma.task.count({
        where: { projectId, milestone: { not: null, notIn: ['', 'false'] } },
      }),
      this.prisma.risk.count({ where: { projectId } }),
      this.prisma.kpi.count({ where: { projectId } }),
    ]);
    return {
      requirements,
      gaps,
      gapsOutOfScope,
      // kind が未設定の行は制約として扱う（制約条件ページと同じ）
      constraints: allConstraints - assumptions,
      assumptions,
      budgetConstraints,
      milestones,
      risks,
      kpis,
    };
  }

  @Put()
  @ApiOperation({
    summary:
      'プロジェクト憲章 upsert（全フィールド任意。details は渡した項目だけを変える）',
  })
  @ApiParam({ name: 'projectId', description: 'プロジェクトID' })
  @ApiResponse({ status: 403, description: '権限がありません' })
  @ApiResponse({ status: 404, description: 'プロジェクトが見つかりません' })
  async upsert(
    @CurrentUser() user: CurrentUserPayload,
    @Param('projectId') projectId: string,
    @Body() dto: UpsertProjectCharterDto,
  ) {
    await this.assertProjectMember(projectId, user.id);

    if (dto.approverStakeholderId) {
      await this.assertStakeholderInProject(
        dto.approverStakeholderId,
        projectId,
      );
    }
    if (dto.sponsorStakeholderId) {
      await this.assertStakeholderInProject(
        dto.sponsorStakeholderId,
        projectId,
      );
    }

    const judgeIds = Array.from(
      new Set((dto.details?.success?.criteria ?? []).flatMap((row) => row.judgeIds ?? [])),
    );
    if (judgeIds.length > 0) {
      const found = await this.prisma.stakeholder.count({
        where: { projectId, id: { in: judgeIds } },
      });
      if (found !== judgeIds.length) {
        throw new ValidationError(
          '判定者に、このプロジェクトに登録されていない人が含まれています',
        );
      }
    }

    const data: {
      background?: string | null;
      purpose?: string | null;
      successCriteria?: string | null;
      scopeIn?: string | null;
      scopeOut?: string | null;
      budgetNote?: string | null;
      approverStakeholderId?: string | null;
      sponsorStakeholderId?: string | null;
    } = {};
    if (dto.background !== undefined) data.background = dto.background;
    if (dto.purpose !== undefined) data.purpose = dto.purpose;
    if (dto.successCriteria !== undefined)
      data.successCriteria = dto.successCriteria;
    if (dto.scopeIn !== undefined) data.scopeIn = dto.scopeIn;
    if (dto.scopeOut !== undefined) data.scopeOut = dto.scopeOut;
    if (dto.budgetNote !== undefined) data.budgetNote = dto.budgetNote;
    // 空文字は null に正規化（'' のまま書くと FK 違反で 500 になるため）
    if (dto.approverStakeholderId !== undefined)
      data.approverStakeholderId = dto.approverStakeholderId || null;
    if (dto.sponsorStakeholderId !== undefined)
      data.sponsorStakeholderId = dto.sponsorStakeholderId || null;

    const save = (
      client: Prisma.TransactionClient,
      values: Omit<Prisma.ProjectCharterUncheckedCreateInput, 'projectId'>,
    ) =>
      client.projectCharter.upsert({
        where: { projectId },
        create: { projectId, ...values },
        update: values,
      });

    if (dto.details === undefined) return save(this.prisma, data);

    // details は JSON 1列なので、読んで・まとめて・書く。その間に同じ案件の別の保存が
    // 割り込むと片方の入力が消えるため、案件の行で順番待ちさせる
    //（NO KEY UPDATE なので、子テーブルへの追加は待たせない）。
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM projects WHERE id = ${projectId} FOR NO KEY UPDATE`;
      const current = await tx.projectCharter.findUnique({
        where: { projectId },
        select: { details: true },
      });
      const details =
        dto.details === null
          ? null
          : mergeCharterDetails(current?.details, dto.details, randomUUID);
      return save(tx, {
        ...data,
        details: details
          ? (details as unknown as Prisma.InputJsonObject)
          : Prisma.DbNull,
      });
    });
  }
}
