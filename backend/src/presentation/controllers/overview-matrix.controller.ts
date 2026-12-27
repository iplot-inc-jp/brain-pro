import {
  Controller,
  Get,
  Post,
  Put,
  Patch,
  Delete,
  Body,
  Param,
  HttpCode,
  HttpStatus,
  NotFoundException,
  UseGuards,
} from '@nestjs/common';
import {
  ApiTags,
  ApiOperation,
  ApiBearerAuth,
  ApiParam,
  ApiProperty,
  ApiPropertyOptional,
} from '@nestjs/swagger';
import {
  IsString,
  IsOptional,
  IsNumber,
  IsBoolean,
  IsArray,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../infrastructure/persistence/prisma/prisma.service';
import { planMatrixSave } from '../../application/overview-matrix/save-plan';
import { ProjectAccessService } from '../../infrastructure/services/project-access.service';
import {
  CurrentUser,
  CurrentUserPayload,
} from '../decorators/current-user.decorator';
import { ProjectScopedAccess } from '../decorators/project-scoped-access.decorator';
import { ProjectAccessGuard } from '../guards/project-access.guard';

// ========== DTOs ==========

class CreateOverviewMatrixDto {
  @ApiProperty()
  @IsString()
  name: string;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @IsString()
  purpose?: string | null;
}

class PatchOverviewMatrixDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  name?: string;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @IsString()
  purpose?: string | null;

  @ApiPropertyOptional({ description: 'TEXT | TAGS | SYMBOL' })
  @IsOptional()
  @IsString()
  cellMode?: string;

  // tagOptions は任意の JSON（[{key,label,color}]）。型は緩く受ける。
  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  tagOptions?: unknown;
}

class OverviewAxisItemDto {
  // クライアントが安定 id を採番して送る（cells がこの id を参照するため）。
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  id?: string;

  @ApiProperty()
  @IsString()
  label: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsNumber()
  order?: number;

  @ApiPropertyOptional({ description: 'FREE|ROLE|DATA_OBJECT|TABLE|SYSTEM|STATUS' })
  @IsOptional()
  @IsString()
  sourceType?: string;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @IsString()
  sourceId?: string | null;
}

class OverviewAxisDto {
  @ApiProperty()
  @IsNumber()
  axisIndex: number;

  @ApiProperty()
  @IsString()
  name: string;

  @ApiPropertyOptional({ description: "'ROW' | 'COL'" })
  @IsOptional()
  @IsString()
  side?: string;

  @ApiProperty({ type: [OverviewAxisItemDto] })
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => OverviewAxisItemDto)
  items: OverviewAxisItemDto[];
}

class OverviewCellDto {
  @ApiProperty()
  @IsString()
  rowItemId: string;

  @ApiProperty()
  @IsString()
  colItemId: string;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @IsString()
  layerItemId?: string | null;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @IsString()
  value?: string | null;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @IsString()
  note?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  isApplicable?: boolean;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @IsString()
  reason?: string | null;
}

class ReplaceOverviewMatrixDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  name?: string;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @IsString()
  purpose?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  cellMode?: string;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  tagOptions?: unknown;

  @ApiProperty({ type: [OverviewAxisDto] })
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => OverviewAxisDto)
  axes: OverviewAxisDto[];

  @ApiProperty({ type: [OverviewCellDto] })
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => OverviewCellDto)
  cells: OverviewCellDto[];
}

// ========================================================================
// プロジェクト配下ルート（一覧 / 新規作成）
//   :projectId を含むので ProjectAccessGuard が projectId を解決し認可する。
// ========================================================================
@ApiTags('俯瞰思考')
@ApiBearerAuth()
@ProjectScopedAccess()
@UseGuards(ProjectAccessGuard)
@Controller('projects/:projectId/overview-matrices')
export class OverviewMatrixController {
  constructor(private readonly prisma: PrismaService) {}

  @Get()
  @ApiOperation({ summary: 'プロジェクトの俯瞰マトリクス一覧' })
  @ApiParam({ name: 'projectId', description: 'プロジェクトID' })
  async list(@Param('projectId') projectId: string) {
    const matrices = await this.prisma.overviewMatrix.findMany({
      where: { projectId },
      orderBy: [{ order: 'asc' }, { createdAt: 'asc' }],
      include: { _count: { select: { axes: true } } },
    });
    return matrices.map((m) => ({
      id: m.id,
      name: m.name,
      purpose: m.purpose,
      cellMode: m.cellMode,
      axisCount: m._count.axes,
      updatedAt: m.updatedAt,
    }));
  }

  @Post()
  @ApiOperation({
    summary: '俯瞰マトリクスを新規作成（2軸の空ひな形を生成）',
  })
  @ApiParam({ name: 'projectId', description: 'プロジェクトID' })
  async create(
    @Param('projectId') projectId: string,
    @Body() dto: CreateOverviewMatrixDto,
  ) {
    const matrix = await this.prisma.$transaction(async (tx) => {
      const created = await tx.overviewMatrix.create({
        data: {
          projectId,
          name: dto.name,
          purpose: dto.purpose ?? null,
        },
      });
      // 2軸の空ひな形（行=ROW / 列=COL、項目なし）。
      await tx.overviewMatrixAxis.createMany({
        data: [
          { matrixId: created.id, axisIndex: 0, name: '行', side: 'ROW' },
          { matrixId: created.id, axisIndex: 1, name: '列', side: 'COL' },
        ],
      });
      return created;
    });

    return getOverviewMatrixSnapshot(this.prisma, matrix.id);
  }
}

// ========================================================================
// 単一マトリクスルート（:matrixId）
//   params に projectId が無いため ProjectAccessGuard は projectId を解決できず
//   素通りする。よって CRUOA 同様に、対象 matrix をロードして projectId を求め、
//   ProjectAccessService.assertProjectAccess で明示的に認可する。
//
// 丸ごと置き換えるときの id:
//   クライアントが軸項目の安定 id を採番して送り、cells はその id を参照する。
//   サーバは保存済みの表と比べ、変わった行だけを書く（planMatrixSave）。
// ========================================================================
@ApiTags('俯瞰思考')
@ApiBearerAuth()
@Controller('overview-matrices')
export class OverviewMatrixByIdController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly projectAccess: ProjectAccessService,
  ) {}

  @Get(':matrixId')
  @ApiOperation({ summary: '俯瞰マトリクスのスナップショット取得' })
  @ApiParam({ name: 'matrixId', description: '俯瞰マトリクスID' })
  async get(
    @CurrentUser() user: CurrentUserPayload,
    @Param('matrixId') matrixId: string,
  ) {
    await this.assertAccess(matrixId, user, 'view');
    return this.getSnapshot(matrixId);
  }

  @Put(':matrixId')
  @ApiOperation({
    summary: '俯瞰マトリクスを、送った内容に丸ごと置き換える（書くのは変わったところだけ）',
  })
  @ApiParam({ name: 'matrixId', description: '俯瞰マトリクスID' })
  async replace(
    @CurrentUser() user: CurrentUserPayload,
    @Param('matrixId') matrixId: string,
    @Body() dto: ReplaceOverviewMatrixDto,
  ) {
    await this.assertAccess(matrixId, user, 'edit');

    await this.prisma.$transaction(async (tx) => {
      // 同じ表の保存が重なっても、比べてから書くまでのあいだに割り込ませない
      await tx.$queryRaw`SELECT id FROM overview_matrices WHERE id = ${matrixId} FOR UPDATE`;
      const [savedAxes, savedCells] = await Promise.all([
        tx.overviewMatrixAxis.findMany({ where: { matrixId }, include: { items: true } }),
        tx.overviewMatrixCell.findMany({ where: { matrixId } }),
      ]);
      const plan = planMatrixSave({ axes: savedAxes, cells: savedCells }, { axes: dto.axes ?? [], cells: dto.cells ?? [] });

      // matrix のスカラ更新（送られたフィールドのみ）。
      const matrixUpdate: Prisma.OverviewMatrixUpdateInput = {};
      if (dto.name !== undefined) matrixUpdate.name = dto.name;
      if (dto.purpose !== undefined) matrixUpdate.purpose = dto.purpose;
      if (dto.cellMode !== undefined) matrixUpdate.cellMode = dto.cellMode;
      if (dto.tagOptions !== undefined) {
        matrixUpdate.tagOptions =
          dto.tagOptions === null
            ? Prisma.JsonNull
            : (dto.tagOptions as Prisma.InputJsonValue);
      }
      if (Object.keys(matrixUpdate).length > 0) {
        await tx.overviewMatrix.update({
          where: { id: matrixId },
          data: matrixUpdate,
        });
      }

      // 項目を別の軸へ移すことがあるので、要らなくなった軸は最後に消す
      await tx.overviewMatrixCell.deleteMany({ where: { id: { in: plan.cells.remove } } });
      await tx.overviewMatrixAxis.createMany({ data: plan.axes.create.map((axis) => ({ ...axis, matrixId })) });
      for (const { id, data } of plan.axes.update) await tx.overviewMatrixAxis.update({ where: { id }, data });
      await tx.overviewMatrixAxisItem.createMany({ data: plan.items.create });
      for (const { id, data } of plan.items.update) await tx.overviewMatrixAxisItem.update({ where: { id }, data });
      await tx.overviewMatrixAxisItem.deleteMany({ where: { id: { in: plan.items.remove } } });
      await tx.overviewMatrixAxis.deleteMany({ where: { id: { in: plan.axes.remove } } });
      await tx.overviewMatrixCell.createMany({ data: plan.cells.create.map((cell) => ({ ...cell, matrixId })) });
      // まとめて同じ値を入れたときは、1回で書く
      const same = new Map<string, { ids: string[]; data: (typeof plan.cells.update)[number]['data'] }>();
      for (const { id, data } of plan.cells.update) {
        const key = JSON.stringify(data);
        const group = same.get(key) ?? { ids: [], data };
        group.ids.push(id);
        same.set(key, group);
      }
      for (const { ids, data } of same.values()) await tx.overviewMatrixCell.updateMany({ where: { id: { in: ids } }, data });
    });

    return this.getSnapshot(matrixId);
  }

  @Patch(':matrixId')
  @ApiOperation({
    summary: '俯瞰マトリクスのメタ更新（name/purpose/cellMode/tagOptions）',
  })
  @ApiParam({ name: 'matrixId', description: '俯瞰マトリクスID' })
  async patch(
    @CurrentUser() user: CurrentUserPayload,
    @Param('matrixId') matrixId: string,
    @Body() dto: PatchOverviewMatrixDto,
  ) {
    await this.assertAccess(matrixId, user, 'edit');

    const data: Prisma.OverviewMatrixUpdateInput = {};
    if (dto.name !== undefined) data.name = dto.name;
    if (dto.purpose !== undefined) data.purpose = dto.purpose;
    if (dto.cellMode !== undefined) data.cellMode = dto.cellMode;
    if (dto.tagOptions !== undefined) {
      data.tagOptions =
        dto.tagOptions === null
          ? Prisma.JsonNull
          : (dto.tagOptions as Prisma.InputJsonValue);
    }

    await this.prisma.overviewMatrix.update({
      where: { id: matrixId },
      data,
    });
    return this.getSnapshot(matrixId);
  }

  @Delete(':matrixId')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: '俯瞰マトリクスを削除（cascade）' })
  @ApiParam({ name: 'matrixId', description: '俯瞰マトリクスID' })
  async remove(
    @CurrentUser() user: CurrentUserPayload,
    @Param('matrixId') matrixId: string,
  ) {
    await this.assertAccess(matrixId, user, 'edit');
    await this.prisma.overviewMatrix.delete({ where: { id: matrixId } });
  }

  /** matrix をロードして projectId を求め、明示的に認可する。 */
  private async assertAccess(
    matrixId: string,
    principal: CurrentUserPayload,
    required: 'view' | 'edit',
  ): Promise<void> {
    const matrix = await this.prisma.overviewMatrix.findUnique({
      where: { id: matrixId },
      select: { projectId: true },
    });
    if (!matrix) {
      throw new NotFoundException('俯瞰マトリクスが見つかりません');
    }
    await this.projectAccess.assertPrincipalAccess(
      principal,
      matrix.projectId,
      required,
    );
  }

  private getSnapshot(matrixId: string) {
    return getOverviewMatrixSnapshot(this.prisma, matrixId);
  }
}

// 共有スナップショット整形。一覧/作成（projectId スコープ側）と :matrixId 側の両方から使う。
async function getOverviewMatrixSnapshot(
  prisma: PrismaService,
  matrixId: string,
) {
  const matrix = await prisma.overviewMatrix.findUnique({
    where: { id: matrixId },
    include: {
      axes: {
        orderBy: { axisIndex: 'asc' },
        include: { items: { orderBy: { order: 'asc' } } },
      },
      cells: true,
    },
  });
  if (!matrix) {
    throw new NotFoundException('俯瞰マトリクスが見つかりません');
  }
  return {
    matrix: {
      id: matrix.id,
      projectId: matrix.projectId,
      name: matrix.name,
      purpose: matrix.purpose,
      cellMode: matrix.cellMode,
      tagOptions: matrix.tagOptions,
      order: matrix.order,
      createdAt: matrix.createdAt,
      updatedAt: matrix.updatedAt,
    },
    axes: matrix.axes.map((a) => ({
      id: a.id,
      axisIndex: a.axisIndex,
      name: a.name,
      side: a.side,
      items: a.items.map((it) => ({
        id: it.id,
        label: it.label,
        order: it.order,
        sourceType: it.sourceType,
        sourceId: it.sourceId,
      })),
    })),
    cells: matrix.cells.map((c) => ({
      rowItemId: c.rowItemId,
      colItemId: c.colItemId,
      layerItemId: c.layerItemId,
      value: c.value,
      note: c.note,
      isApplicable: c.isApplicable,
      reason: c.reason,
    })),
  };
}
