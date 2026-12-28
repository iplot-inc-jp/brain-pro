import {
  Controller,
  Get,
  Post,
  Put,
  Delete,
  Body,
  Param,
  Query,
  HttpException,
  HttpStatus,
  UseGuards,
} from '@nestjs/common';
import {
  ApiTags,
  ApiOperation,
  ApiBearerAuth,
  ApiPropertyOptional,
  ApiQuery,
} from '@nestjs/swagger';
import { IsString, IsOptional, IsNumber, IsEnum } from 'class-validator';
import {
  Prisma,
  RequirementPriority,
  RequirementStatus,
  RequirementType,
} from '@prisma/client';
import { PrismaService } from '../../infrastructure/persistence/prisma/prisma.service';
import { ClaudeService, RequirementParseResult } from '../../infrastructure/services/claude.service';
import { CompanyKeyService } from '../../infrastructure/services/company-key.service';
import { knownSection, readKnown } from '../../infrastructure/known-items/known-items';
import { v4 as uuid } from 'uuid';
import { CurrentUser, CurrentUserPayload } from '../decorators';
import { ProjectScopedAccess } from '../decorators/project-scoped-access.decorator';
import { ProjectAccessGuard } from '../guards/project-access.guard';
import { ProjectAccessService } from '../../infrastructure/services/project-access.service';
import {
  buildRequirementTree,
  formatRequirementCode,
  nextRequirementNumber,
  sortRequirements,
} from './requirement-tree.util';

/** 要求に付ける業務フロー・CRUD の紐付け（一覧・詳細で共通） */
const MAPPINGS_INCLUDE = {
  flowMappings: {
    include: {
      flow: true,
      flowNode: true,
    },
  },
  crudMappings: {
    include: {
      crudMapping: {
        include: {
          column: {
            include: { table: true },
          },
        },
      },
    },
  },
} satisfies Prisma.RequirementInclude;

// DTOs
export class CreateRequirementDto {
  @IsString()
  projectId: string;

  @IsOptional()
  @IsString()
  parentId?: string;

  @IsString()
  title: string;

  @IsOptional()
  @IsString()
  description?: string;

  @IsOptional()
  @IsString()
  originalText?: string;

  @ApiPropertyOptional({ enum: RequirementType })
  @IsOptional()
  @IsEnum(RequirementType)
  type?: RequirementType;

  @ApiPropertyOptional({ enum: RequirementPriority })
  @IsOptional()
  @IsEnum(RequirementPriority)
  priority?: RequirementPriority;

  @ApiPropertyOptional({ enum: RequirementStatus })
  @IsOptional()
  @IsEnum(RequirementStatus)
  status?: RequirementStatus;
}

export class UpdateRequirementDto {
  @IsOptional()
  @IsString()
  title?: string;

  @IsOptional()
  @IsString()
  description?: string;

  @ApiPropertyOptional({ enum: RequirementType })
  @IsOptional()
  @IsEnum(RequirementType)
  type?: RequirementType;

  @ApiPropertyOptional({ enum: RequirementPriority })
  @IsOptional()
  @IsEnum(RequirementPriority)
  priority?: RequirementPriority;

  @ApiPropertyOptional({ enum: RequirementStatus })
  @IsOptional()
  @IsEnum(RequirementStatus)
  status?: RequirementStatus;

  @IsOptional()
  @IsNumber()
  order?: number;
}

class ParseRequirementsDto {
  @IsString()
  projectId: string;

  @IsString()
  text: string;

  @IsOptional()
  @IsString()
  parentId?: string;
}

class LinkFlowDto {
  @IsString()
  flowId: string;

  @IsOptional()
  @IsString()
  flowNodeId?: string;

  @IsOptional()
  @IsString()
  description?: string;
}

class LinkCrudDto {
  @IsString()
  crudMappingId: string;

  @IsOptional()
  @IsString()
  description?: string;
}

@ApiTags('Requirements')
@ApiBearerAuth()
@ProjectScopedAccess()
@UseGuards(ProjectAccessGuard)
@Controller('requirements')
export class RequirementController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly claudeService: ClaudeService,
    private readonly companyKeyService: CompanyKeyService,
    private readonly projectAccess: ProjectAccessService,
  ) {}

  /** requirement.id -> projectId を解決して指定レベルを強制（:id 系の view/edit 用） */
  private async assertRequirementAccess(
    id: string,
    principal: CurrentUserPayload,
    required: 'view' | 'edit',
  ): Promise<{ projectId: string }> {
    const row = await this.prisma.requirement.findUnique({
      where: { id },
      select: { projectId: true },
    });
    if (!row) {
      throw new HttpException('要求が見つかりません', HttpStatus.NOT_FOUND);
    }
    await this.projectAccess.assertPrincipalAccess(principal, row.projectId, required);
    return { projectId: row.projectId };
  }

  @Get('project/:projectId')
  @ApiQuery({ name: 'parentId', required: false })
  @ApiOperation({ summary: 'プロジェクトの要求一覧を取得' })
  async getByProjectId(
    @Param('projectId') projectId: string,
    @Query('parentId') parentId?: string,
  ) {
    const tree = await this.loadTree(projectId);
    const parent =
      parentId === 'null' || parentId === undefined || parentId === ''
        ? null
        : parentId;
    return [...tree.values()]
      .filter((r) => r.parentId === parent)
      .map((r) => this.toResponse(r));
  }

  /** プロジェクトの全要求を、深さの制限なく入れ子にして id で引けるようにする。 */
  private async loadTree(projectId: string) {
    const rows = await this.prisma.requirement.findMany({
      where: { projectId },
      include: MAPPINGS_INCLUDE,
      orderBy: [{ order: 'asc' }, { createdAt: 'asc' }],
    });
    return buildRequirementTree(rows);
  }

  @Get(':id')
  @ApiOperation({ summary: '要求詳細を取得' })
  async getById(
    @CurrentUser() user: CurrentUserPayload,
    @Param('id') id: string,
  ) {
    const { projectId } = await this.assertRequirementAccess(id, user, 'view');
    const requirement = (await this.loadTree(projectId)).get(id);

    if (!requirement) {
      throw new HttpException('要求が見つかりません', HttpStatus.NOT_FOUND);
    }

    const parent = requirement.parentId
      ? await this.prisma.requirement.findUnique({
          where: { id: requirement.parentId },
        })
      : null;

    return this.toResponse({ ...requirement, parent });
  }

  @Post()
  @ApiOperation({ summary: '要求を作成' })
  async create(
    @CurrentUser() user: CurrentUserPayload,
    @Body() dto: CreateRequirementDto,
  ) {
    await this.projectAccess.assertPrincipalAccess(user, dto.projectId, 'edit');
    const depth = await this.resolveChildDepth(dto.projectId, dto.parentId);

    const requirement = await this.withNumbering(
      dto.projectId,
      dto.parentId ?? null,
      (tx, numbering) =>
        tx.requirement.create({
          data: {
            id: uuid(),
            projectId: dto.projectId,
            parentId: dto.parentId || null,
            depth,
            order: numbering.order,
            code: formatRequirementCode(numbering.number),
            title: dto.title,
            description: dto.description,
            originalText: dto.originalText,
            type: dto.type || 'FUNCTIONAL',
            priority: dto.priority || 'MEDIUM',
            status: dto.status || 'DRAFT',
          },
          include: {
            children: true,
            flowMappings: true,
            crudMappings: true,
          },
        }),
    );

    return this.toResponse(requirement);
  }

  @Put(':id')
  @ApiOperation({ summary: '要求を更新' })
  async update(
    @CurrentUser() user: CurrentUserPayload,
    @Param('id') id: string,
    @Body() dto: UpdateRequirementDto,
  ) {
    await this.assertRequirementAccess(id, user, 'edit');
    const requirement = await this.prisma.requirement.update({
      where: { id },
      data: {
        title: dto.title,
        description: dto.description,
        type: dto.type,
        priority: dto.priority,
        status: dto.status,
        order: dto.order,
      },
      include: {
        children: true,
        flowMappings: true,
        crudMappings: true,
      },
    });

    return this.toResponse(requirement);
  }

  @Delete(':id')
  @ApiOperation({ summary: '要求を削除' })
  async delete(
    @CurrentUser() user: CurrentUserPayload,
    @Param('id') id: string,
  ) {
    await this.assertRequirementAccess(id, user, 'edit');
    await this.prisma.requirement.delete({ where: { id } });
    return { success: true };
  }

  // ========== AI変換機能 ==========

  @Post('parse')
  @ApiOperation({ summary: '自然言語から要求を生成（AI）' })
  async parseRequirements(
    @CurrentUser() user: CurrentUserPayload,
    @Body() dto: ParseRequirementsDto,
  ) {
    await this.projectAccess.assertPrincipalAccess(user, dto.projectId, 'edit');
    // 保存先の親が不正なら、AI を呼ぶ前に止める
    const depth = await this.resolveChildDepth(dto.projectId, dto.parentId);
    // APIキーを取得（会社(Organization)キー > ユーザー設定 > 環境変数）
    const apiKey = await this.companyKeyService.resolveForProject(
      dto.projectId,
      user.id,
    );
    if (!apiKey) {
      throw new HttpException(
        'Anthropic APIキーが未設定です',
        HttpStatus.BAD_REQUEST,
      );
    }

    // Claude APIで要求を解析
    const registered = await readKnown(this.prisma, 'requirement', { projectId: dto.projectId });
    const result = await this.claudeService.parseRequirements(
      dto.text,
      apiKey,
      { projectId: dto.projectId, area: 'REQUIREMENT', userId: user.id },
      knownSection('要求', registered),
    );
    const { groups, known } = sortRequirements(result.requirements, registered, dto.parentId ?? null);

    // 解析結果をDBに保存（途中で失敗したら全件取り消す）
    const savedRequirements = await this.withNumbering(
      dto.projectId,
      dto.parentId ?? null,
      async (tx, numbering, orderUnder) => {
        const saved: any[] = [];
        for (const { parentId, requirements } of groups) {
          const under = parentId === (dto.parentId ?? null) ? depth : await this.resolveChildDepth(dto.projectId, parentId ?? undefined);
          const own = { number: numbering.number, order: orderUnder(parentId) };
          saved.push(
            ...(await this.saveRequirements(tx, requirements, {
              projectId: dto.projectId, parentId, originalText: dto.text, depth: under, numbering: own,
            })),
          );
          numbering.number = own.number;
        }
        return saved;
      },
    );

    return {
      parsed: result,
      saved: savedRequirements,
      /** 登録済み・削除済みと同じだったので、登録しなかったもの */
      known,
    };
  }

  @Post(':id/refine')
  @ApiOperation({ summary: '要求を詳細化（AI）' })
  async refineRequirement(
    @CurrentUser() user: CurrentUserPayload,
    @Param('id') id: string,
    @Body() body: { context?: string },
  ) {
    const requirement = await this.prisma.requirement.findUnique({
      where: { id },
    });

    if (!requirement) {
      throw new HttpException('要求が見つかりません', HttpStatus.NOT_FOUND);
    }

    await this.projectAccess.assertPrincipalAccess(
      user,
      requirement.projectId,
      'edit',
    );

    // 会社(Organization)キー > ユーザー設定 > 環境変数 の順で解決
    const apiKey = await this.companyKeyService.resolveForProject(
      requirement.projectId,
      user.id,
    );
    if (!apiKey) {
      throw new HttpException(
        'Anthropic APIキーが未設定です',
        HttpStatus.BAD_REQUEST,
      );
    }

    const refined = await this.claudeService.refineRequirement(
      { title: requirement.title, description: requirement.description || '' },
      body.context || '',
      apiKey,
      { projectId: requirement.projectId, area: 'REQUIREMENT', userId: user.id },
    );

    // 更新
    const updated = await this.prisma.requirement.update({
      where: { id },
      data: {
        description: refined.description,
        metadata: {
          ...(requirement.metadata as object),
          acceptanceCriteria: refined.acceptanceCriteria,
        },
      },
    });

    return this.toResponse(updated);
  }

  // ========== 紐付け機能 ==========

  @Post(':id/link-flow')
  @ApiOperation({ summary: '業務フローと紐付け' })
  async linkFlow(
    @CurrentUser() user: CurrentUserPayload,
    @Param('id') id: string,
    @Body() dto: LinkFlowDto,
  ) {
    const { projectId } = await this.assertRequirementAccess(id, user, 'edit');
    // 越境防止(IDOR): 紐付ける flow が要求と同一プロジェクトであることを検証する。
    // これが無いと、自分の要求に他プロジェクトの flowId を紐付けられてしまう。
    const flow = await this.prisma.businessFlow.findUnique({
      where: { id: dto.flowId },
      select: { projectId: true },
    });
    if (!flow || flow.projectId !== projectId) {
      throw new HttpException('業務フローが見つかりません', HttpStatus.NOT_FOUND);
    }
    // flowNodeId 指定時は、そのノードが対象 flow に属することも検証する。
    if (dto.flowNodeId) {
      const node = await this.prisma.flowNode.findUnique({
        where: { id: dto.flowNodeId },
        select: { flowId: true },
      });
      if (!node || node.flowId !== dto.flowId) {
        throw new HttpException(
          'ノードが業務フローに属していません',
          HttpStatus.BAD_REQUEST,
        );
      }
    }
    const mapping = await this.prisma.requirementFlowMapping.create({
      data: {
        id: uuid(),
        requirementId: id,
        flowId: dto.flowId,
        flowNodeId: dto.flowNodeId,
        description: dto.description,
      },
      include: {
        flow: true,
        flowNode: true,
      },
    });

    return mapping;
  }

  @Delete(':id/link-flow/:mappingId')
  @ApiOperation({ summary: '業務フローとの紐付けを解除' })
  async unlinkFlow(
    @CurrentUser() user: CurrentUserPayload,
    @Param('id') id: string,
    @Param('mappingId') mappingId: string,
  ) {
    await this.assertRequirementAccess(id, user, 'edit');
    // 越境防止(IDOR): 対象 mapping が :id の要求に属することを where に含めて削除する。
    // これが無いと、自分の要求の edit 権で他要求の紐付けを id 指定で削除できてしまう。
    const deleted = await this.prisma.requirementFlowMapping.deleteMany({
      where: { id: mappingId, requirementId: id },
    });
    if (deleted.count === 0) {
      throw new HttpException('紐付けが見つかりません', HttpStatus.NOT_FOUND);
    }
    return { success: true };
  }

  @Post(':id/link-crud')
  @ApiOperation({ summary: 'CRUDマッピングと紐付け' })
  async linkCrud(
    @CurrentUser() user: CurrentUserPayload,
    @Param('id') id: string,
    @Body() dto: LinkCrudDto,
  ) {
    const { projectId } = await this.assertRequirementAccess(id, user, 'edit');
    // 越境防止(IDOR): 紐付ける CRUD マッピングが要求と同一プロジェクトであることを検証する。
    // CrudMapping は projectId を持たないため column -> table -> projectId で解決する。
    const crud = await this.prisma.crudMapping.findUnique({
      where: { id: dto.crudMappingId },
      select: { column: { select: { table: { select: { projectId: true } } } } },
    });
    if (!crud || crud.column.table.projectId !== projectId) {
      throw new HttpException(
        'CRUDマッピングが見つかりません',
        HttpStatus.NOT_FOUND,
      );
    }
    const mapping = await this.prisma.requirementCrudMapping.create({
      data: {
        id: uuid(),
        requirementId: id,
        crudMappingId: dto.crudMappingId,
        description: dto.description,
      },
      include: {
        crudMapping: {
          include: {
            column: {
              include: { table: true },
            },
          },
        },
      },
    });

    return mapping;
  }

  @Delete(':id/link-crud/:mappingId')
  @ApiOperation({ summary: 'CRUDマッピングとの紐付けを解除' })
  async unlinkCrud(
    @CurrentUser() user: CurrentUserPayload,
    @Param('id') id: string,
    @Param('mappingId') mappingId: string,
  ) {
    await this.assertRequirementAccess(id, user, 'edit');
    // 越境防止(IDOR): 対象 mapping が :id の要求に属することを where に含めて削除する。
    const deleted = await this.prisma.requirementCrudMapping.deleteMany({
      where: { id: mappingId, requirementId: id },
    });
    if (deleted.count === 0) {
      throw new HttpException('紐付けが見つかりません', HttpStatus.NOT_FOUND);
    }
    return { success: true };
  }

  // ========== Private Methods ==========

  /** 親要求の下に置くときの depth。親が同じプロジェクトに無ければ 404。 */
  private async resolveChildDepth(
    projectId: string,
    parentId: string | undefined,
  ): Promise<number> {
    if (!parentId) return 0;
    const parent = await this.prisma.requirement.findUnique({
      where: { id: parentId },
      select: { projectId: true, depth: true },
    });
    if (!parent || parent.projectId !== projectId) {
      throw new HttpException('親要求が見つかりません', HttpStatus.NOT_FOUND);
    }
    return parent.depth + 1;
  }

  /**
   * 次の要求番号と表示順を決めて保存する。
   * code には一意制約が無いため、同時に作成しても番号が重ならないよう
   * プロジェクト単位のロックを取ってから採番し、保存まで同じトランザクションで行う。
   */
  private withNumbering<T>(
    projectId: string,
    parentId: string | null,
    save: (
      tx: Prisma.TransactionClient,
      numbering: { number: number; order: number },
      /** その親の下の、次の表示順 */
      orderUnder: (parentId: string | null) => number,
    ) => Promise<T>,
  ): Promise<T> {
    return this.prisma.$transaction(
      async (tx) => {
        await tx.$executeRawUnsafe(
          'SELECT pg_advisory_xact_lock(hashtextextended($1, 0))',
          `requirement-code:${projectId}`,
        );
        const rows = await tx.requirement.findMany({
          where: { projectId },
          select: { code: true, parentId: true, order: true },
        });
        const orderUnder = (under: string | null) =>
          rows.filter((r) => r.parentId === under).reduce((max, r) => Math.max(max, r.order + 1), 0);
        return save(tx, { number: nextRequirementNumber(rows.map((r) => r.code)), order: orderUnder(parentId || null) }, orderUnder);
      },
      { timeout: 30_000 },
    );
  }

  private async saveRequirements(
    tx: Prisma.TransactionClient,
    requirements: RequirementParseResult['requirements'],
    ctx: {
      projectId: string;
      parentId: string | null;
      /** 最上位の要求にだけ残す原文 */
      originalText: string | null;
      depth: number;
      /** 次の番号と、この階層の先頭の表示順 */
      numbering: { number: number; order: number };
    },
  ): Promise<any[]> {
    const saved: any[] = [];

    for (let i = 0; i < requirements.length; i++) {
      const req = requirements[i];
      const code = formatRequirementCode(ctx.numbering.number);
      ctx.numbering.number += 1;

      const created = await tx.requirement.create({
        data: {
          id: uuid(),
          projectId: ctx.projectId,
          parentId: ctx.parentId,
          depth: ctx.depth,
          order: ctx.numbering.order + i,
          code,
          title: req.title,
          description: req.description,
          originalText: ctx.originalText,
          type: req.type,
          priority: req.priority,
          status: 'DRAFT',
        },
      });

      // 子要求を再帰的に保存
      let children: any[] = [];
      if (req.children && req.children.length > 0) {
        const numbering = { number: ctx.numbering.number, order: 0 };
        children = await this.saveRequirements(tx, req.children, {
          projectId: ctx.projectId,
          parentId: created.id,
          originalText: null,
          depth: ctx.depth + 1,
          numbering,
        });
        ctx.numbering.number = numbering.number;
      }

      saved.push({
        ...created,
        children,
      });
    }

    return saved;
  }

  private toResponse(requirement: any) {
    return {
      id: requirement.id,
      projectId: requirement.projectId,
      parentId: requirement.parentId,
      depth: requirement.depth,
      order: requirement.order,
      code: requirement.code,
      title: requirement.title,
      description: requirement.description,
      originalText: requirement.originalText,
      type: requirement.type,
      priority: requirement.priority,
      status: requirement.status,
      metadata: requirement.metadata,
      parent: requirement.parent,
      children: requirement.children?.map((c: any) => this.toResponse(c)),
      flowMappings: requirement.flowMappings,
      crudMappings: requirement.crudMappings,
      createdAt: requirement.createdAt,
      updatedAt: requirement.updatedAt,
    };
  }
}

