import { BadRequestException, Body, Controller, Get, HttpCode, Param, Post, Query, Res, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiProperty, ApiQuery, ApiTags } from '@nestjs/swagger';
import { IsString } from 'class-validator';
import type { Response } from 'express';
import { isKnownModel, readDeleted, KNOWN_MODELS } from '../../infrastructure/known-items/known-items';
import { OperationHistoryService } from '../../infrastructure/operation-history/operation-history.service';
import { PrismaService } from '../../infrastructure/persistence/prisma/prisma.service';
import { CurrentUser, type CurrentUserPayload } from '../decorators/current-user.decorator';
import { ProjectScopedAccess } from '../decorators/project-scoped-access.decorator';
import { ProjectAccessGuard } from '../guards/project-access.guard';
import { markOperation } from '../interceptors/operation-history.interceptor';

const MODELS = `項目の種類。${KNOWN_MODELS.join(' / ')}`;

class RestoreDeletedItemDto {
  @ApiProperty({ description: MODELS, example: 'risk' })
  @IsString()
  model!: string;

  @ApiProperty({ description: '削除した項目の id（一覧の id）' })
  @IsString()
  id!: string;
}

/** 削除した項目。消さずに残してあり、AI が候補を出すときも「人が削除したもの」として見分ける */
@ApiTags('Deleted Items')
@ApiBearerAuth()
@ProjectScopedAccess()
@UseGuards(ProjectAccessGuard)
@Controller('projects/:projectId/deleted-items')
export class DeletedItemsController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly history: OperationHistoryService,
  ) {}

  @Get()
  @ApiOperation({ summary: '削除した項目の一覧（新しい順、種類ごとに100件まで）。いつ、人と API のどちらが削除したかと、削除したときの中身も返す' })
  @ApiQuery({ name: 'model', description: `${MODELS}。カンマ区切り。省くと全種類`, required: false })
  @ApiQuery({ name: 'treeId', description: '課題ツリーの項目（issueNode）を、このツリーの分に絞る', required: false })
  async list(@Param('projectId') projectId: string, @Query('model') model?: string, @Query('treeId') treeId?: string) {
    const models = model?.split(',').map((name) => name.trim()).filter(Boolean) ?? [...KNOWN_MODELS];
    const known = models.map((name) => {
      if (!isKnownModel(name)) throw new BadRequestException(`model は ${KNOWN_MODELS.join('、')} のいずれかを指定してください。`);
      return name;
    });
    return { items: await readDeleted(this.prisma, projectId, known, { treeId }) };
  }

  @Post('restore')
  @HttpCode(200)
  @ApiOperation({ summary: '削除した項目を、一緒に削除された中身ごと元に戻す' })
  async restore(
    @CurrentUser() user: CurrentUserPayload,
    @Param('projectId') projectId: string,
    @Body() dto: RestoreDeletedItemDto,
    @Res({ passthrough: true }) response: Response,
  ) {
    if (!isKnownModel(dto.model)) throw new BadRequestException(`model は ${KNOWN_MODELS.join('、')} のいずれかを指定してください。`);
    const actor = { id: user.id, viaApi: user.apiKeyId !== undefined || user.scopeOrgId !== undefined };
    const { place, label } = await this.history.restoreDeleted(projectId, dto.model, dto.id, actor);
    markOperation(response, place);
    return { restored: { model: dto.model, id: dto.id, label } };
  }
}
