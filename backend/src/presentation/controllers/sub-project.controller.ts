import {
  BadRequestException,
  Controller,
  Get,
  Post,
  Put,
  Delete,
  Body,
  Param,
  UseGuards,
} from '@nestjs/common';
import { ApiTags, ApiOperation, ApiBearerAuth, ApiParam } from '@nestjs/swagger';
import { IsString, IsOptional, IsNumber } from 'class-validator';
import { PrismaService } from '../../infrastructure/persistence/prisma/prisma.service';
import { v4 as uuid } from 'uuid';
import { EntityNotFoundError } from '../../domain';
import { CurrentUser, CurrentUserPayload } from '../decorators';
import { ProjectScopedAccess } from '../decorators/project-scoped-access.decorator';
import { ProjectAccessGuard } from '../guards/project-access.guard';
import { ProjectAccessService } from '../../infrastructure/services/project-access.service';

// DTOs
class CreateSubProjectDto {
  @IsString()
  name: string;

  @IsOptional()
  @IsString()
  description?: string;

  @IsOptional()
  @IsNumber()
  order?: number;

  // 親サブ領域（領域→サブ領域の入れ子。任意）
  @IsOptional()
  @IsString()
  parentId?: string | null;
}

class UpdateSubProjectDto {
  @IsOptional()
  @IsString()
  name?: string;

  @IsOptional()
  @IsString()
  description?: string;

  @IsOptional()
  @IsNumber()
  order?: number;

  // 親サブ領域（領域→サブ領域の入れ子。任意。null で解除）
  @IsOptional()
  @IsString()
  parentId?: string | null;
}

@ApiTags('サブプロジェクト')
@ApiBearerAuth()
@ProjectScopedAccess()
@UseGuards(ProjectAccessGuard)
@Controller()
export class SubProjectController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly projectAccess: ProjectAccessService,
  ) {}

  /** subProjectId から所属プロジェクトを引いて edit 権限を強制し、その projectId を返す（:id 書込用） */
  private async assertSubProjectEditAccess(
    id: string,
    principal: CurrentUserPayload,
  ): Promise<string> {
    const row = await this.prisma.subProject.findUnique({
      where: { id },
      select: { projectId: true },
    });
    if (!row) throw new EntityNotFoundError('SubProject', id);
    await this.projectAccess.assertPrincipalAccess(principal, row.projectId, 'edit');
    return row.projectId;
  }

  /**
   * 親にする領域が同じプロジェクトにあり、入れ子が輪にならないことを確かめる。
   * 輪になると、一覧の木からたどれず、削除も連鎖して全部消えてしまう。
   */
  private async assertParent(projectId: string, parentId: string, selfId?: string): Promise<void> {
    const rows = await this.prisma.subProject.findMany({
      where: { projectId },
      select: { id: true, parentId: true },
    });
    const parentOf = new Map(rows.map((r) => [r.id, r.parentId]));
    if (!parentOf.has(parentId)) throw new EntityNotFoundError('SubProject', parentId);
    const seen = new Set<string>();
    for (let id: string | null | undefined = parentId; id && !seen.has(id); id = parentOf.get(id)) {
      if (id === selfId) {
        throw new BadRequestException('領域は、自分自身や配下のサブ領域へ移動できません');
      }
      seen.add(id);
    }
  }

  @Get('projects/:projectId/sub-projects')
  @ApiOperation({ summary: 'サブプロジェクト一覧取得' })
  @ApiParam({ name: 'projectId', description: 'プロジェクトID' })
  async list(@Param('projectId') projectId: string) {
    const subProjects = await this.prisma.subProject.findMany({
      where: { projectId },
      orderBy: [{ order: 'asc' }, { createdAt: 'asc' }],
    });

    return subProjects.map((s) => this.toResponse(s));
  }

  @Post('projects/:projectId/sub-projects')
  @ApiOperation({ summary: 'サブプロジェクト作成' })
  @ApiParam({ name: 'projectId', description: 'プロジェクトID' })
  async create(
    @Param('projectId') projectId: string,
    @Body() dto: CreateSubProjectDto,
  ) {
    if (dto.parentId) await this.assertParent(projectId, dto.parentId);
    const created = await this.prisma.subProject.create({
      data: {
        id: uuid(),
        projectId,
        name: dto.name,
        description: dto.description,
        order: dto.order ?? 0,
        parentId: dto.parentId ?? null,
      },
    });

    return this.toResponse(created);
  }

  @Put('sub-projects/:id')
  @ApiOperation({ summary: 'サブプロジェクト更新' })
  @ApiParam({ name: 'id', description: 'サブプロジェクトID' })
  async update(
    @CurrentUser() user: CurrentUserPayload,
    @Param('id') id: string,
    @Body() dto: UpdateSubProjectDto,
  ) {
    const projectId = await this.assertSubProjectEditAccess(id, user);
    if (dto.parentId) await this.assertParent(projectId, dto.parentId, id);
    const data: {
      name?: string;
      description?: string;
      order?: number;
      parentId?: string | null;
    } = {};
    if (dto.name !== undefined) data.name = dto.name;
    if (dto.description !== undefined) data.description = dto.description;
    if (dto.order !== undefined) data.order = dto.order;
    if (dto.parentId !== undefined) data.parentId = dto.parentId;

    const updated = await this.prisma.subProject.update({
      where: { id },
      data,
    });

    return this.toResponse(updated);
  }

  @Delete('sub-projects/:id')
  @ApiOperation({ summary: 'サブプロジェクト削除' })
  @ApiParam({ name: 'id', description: 'サブプロジェクトID' })
  async delete(
    @CurrentUser() user: CurrentUserPayload,
    @Param('id') id: string,
  ) {
    await this.assertSubProjectEditAccess(id, user);
    // 紐づくフローの subProjectId はスキーマの onDelete: SetNull で自動的に NULL になる
    await this.prisma.subProject.delete({ where: { id } });
    return { success: true };
  }

  private toResponse(s: {
    id: string;
    projectId: string;
    name: string;
    description: string | null;
    order: number;
    parentId: string | null;
    createdAt: Date;
    updatedAt: Date;
  }) {
    return {
      id: s.id,
      projectId: s.projectId,
      name: s.name,
      description: s.description,
      order: s.order,
      parentId: s.parentId,
      createdAt: s.createdAt,
      updatedAt: s.updatedAt,
    };
  }
}
