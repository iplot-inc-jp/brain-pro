import {
  Controller,
  Get,
  Post,
  Patch,
  Delete,
  Body,
  Param,
  HttpCode,
  HttpStatus,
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
import { IsString, IsOptional, IsInt, IsNumber, Min } from 'class-validator';
import {
  CreateRoadmapPhaseUseCase,
  GetRoadmapPhasesUseCase,
  UpdateRoadmapPhaseUseCase,
  DeleteRoadmapPhaseUseCase,
  RoadmapPhaseOutput,
} from '../../application';
import {
  CurrentUser,
  CurrentUserPayload,
} from '../decorators/current-user.decorator';
import { ProjectScopedAccess } from '../decorators/project-scoped-access.decorator';
import { ProjectAccessGuard } from '../guards/project-access.guard';

// ========== DTOs ==========

/** 時期と予算。省略=変えない、null=空にする。 */
class RoadmapPhasePlanDto {
  @ApiProperty({
    description:
      '時期。月なら 2026/04〜2027/03、日なら 2026/04/01〜2026/04/30。文章でもよい',
    required: false,
    nullable: true,
  })
  @IsOptional()
  @IsString()
  period?: string | null;

  @ApiProperty({ description: '予算（円）', required: false, nullable: true, example: 18000000 })
  @IsOptional()
  @IsNumber()
  @Min(0)
  budget?: number | null;

  @ApiProperty({ description: '予算の内訳・条件', required: false, nullable: true })
  @IsOptional()
  @IsString()
  budgetNote?: string | null;
}

class CreateRoadmapPhaseDto extends RoadmapPhasePlanDto {
  @ApiProperty({ description: 'フェーズ名', example: '5年以内 (Phase4)' })
  @IsString()
  name: string;

  @ApiProperty({ description: '並び順', required: false })
  @IsOptional()
  @IsInt()
  order?: number;
}

class UpdateRoadmapPhaseDto extends RoadmapPhasePlanDto {
  @ApiProperty({ description: 'フェーズ名', required: false })
  @IsOptional()
  @IsString()
  name?: string;

  @ApiProperty({ description: '並び順', required: false })
  @IsOptional()
  @IsInt()
  order?: number;
}

@ApiTags('ロードマップフェーズ')
@ApiBearerAuth()
@ProjectScopedAccess()
@UseGuards(ProjectAccessGuard)
@Controller('projects/:projectId/roadmap-phases')
export class RoadmapPhaseController {
  constructor(
    private readonly createRoadmapPhaseUseCase: CreateRoadmapPhaseUseCase,
    private readonly getRoadmapPhasesUseCase: GetRoadmapPhasesUseCase,
  ) {}

  @Get()
  @ApiOperation({
    summary: 'プロジェクトのロードマップフェーズ一覧取得（0件なら初期3フェーズをシード）',
  })
  @ApiParam({ name: 'projectId', description: 'プロジェクトID' })
  @ApiResponse({ status: 403, description: '権限がありません' })
  @ApiResponse({ status: 404, description: 'プロジェクトが見つかりません' })
  async list(
    @CurrentUser() user: CurrentUserPayload,
    @Param('projectId') projectId: string,
  ): Promise<RoadmapPhaseOutput[]> {
    return this.getRoadmapPhasesUseCase.execute({
      userId: user.id,
      projectId,
    });
  }

  @Post()
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'ロードマップフェーズ作成' })
  @ApiParam({ name: 'projectId', description: 'プロジェクトID' })
  @ApiResponse({ status: 201, description: '作成成功' })
  @ApiResponse({ status: 403, description: '権限がありません' })
  @ApiResponse({ status: 404, description: 'プロジェクトが見つかりません' })
  async create(
    @CurrentUser() user: CurrentUserPayload,
    @Param('projectId') projectId: string,
    @Body() dto: CreateRoadmapPhaseDto,
  ): Promise<RoadmapPhaseOutput> {
    return this.createRoadmapPhaseUseCase.execute({
      userId: user.id,
      projectId,
      ...dto,
    });
  }
}

@ApiTags('ロードマップフェーズ')
@ApiBearerAuth()
@ProjectScopedAccess()
@UseGuards(ProjectAccessGuard)
@Controller('roadmap-phases')
export class RoadmapPhaseByIdController {
  constructor(
    private readonly updateRoadmapPhaseUseCase: UpdateRoadmapPhaseUseCase,
    private readonly deleteRoadmapPhaseUseCase: DeleteRoadmapPhaseUseCase,
  ) {}

  @Patch(':id')
  @ApiOperation({ summary: 'ロードマップフェーズ更新（改名・並べ替え・時期・予算）' })
  @ApiParam({ name: 'id', description: 'ロードマップフェーズID' })
  @ApiResponse({ status: 403, description: '権限がありません' })
  @ApiResponse({ status: 404, description: 'ロードマップフェーズが見つかりません' })
  async update(
    @CurrentUser() user: CurrentUserPayload,
    @Param('id') id: string,
    @Body() dto: UpdateRoadmapPhaseDto,
  ): Promise<RoadmapPhaseOutput> {
    return this.updateRoadmapPhaseUseCase.execute({
      userId: user.id,
      principal: user,
      roadmapPhaseId: id,
      ...dto,
    });
  }

  @Delete(':id')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'ロードマップフェーズ削除' })
  @ApiParam({ name: 'id', description: 'ロードマップフェーズID' })
  @ApiResponse({ status: 403, description: '権限がありません' })
  @ApiResponse({ status: 404, description: 'ロードマップフェーズが見つかりません' })
  async delete(
    @CurrentUser() user: CurrentUserPayload,
    @Param('id') id: string,
  ): Promise<{ success: boolean }> {
    await this.deleteRoadmapPhaseUseCase.execute({
      userId: user.id,
      principal: user,
      roadmapPhaseId: id,
    });
    return { success: true };
  }
}
