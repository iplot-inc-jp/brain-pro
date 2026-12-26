import {
  Body,
  Controller,
  Get,
  Param,
  Post,
  Put,
  Query,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiPropertyOptional,
  ApiTags,
} from '@nestjs/swagger';
import { IsOptional, IsString, Matches, MaxLength } from 'class-validator';
import { PromptService } from '../../infrastructure/prompts/prompt.service';
import {
  PROMPT_ALLOWED_MODELS,
  PROMPT_MAX_LENGTH,
} from '../../infrastructure/prompts/prompt-registry';
import {
  CurrentUser,
  CurrentUserPayload,
} from '../decorators/current-user.decorator';
import { ProjectScopedAccess } from '../decorators/project-scoped-access.decorator';
import { ProjectAccessGuard } from '../guards/project-access.guard';

export class UpdatePromptSettingsDto {
  // 許可リスト外でも環境変数の既定モデルは保存できるため、確定検証は PromptService が行う
  @ApiPropertyOptional({
    enum: PROMPT_ALLOWED_MODELS,
    description: 'このプロンプトで使うClaudeモデル（省略時は現在のモデルのまま）',
  })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  model?: string;

  @ApiPropertyOptional({
    description: 'システムプロンプト（省略時は現在の本文のまま）',
    maxLength: PROMPT_MAX_LENGTH,
  })
  @IsOptional()
  @IsString()
  @Matches(/\S/u, { message: 'systemPrompt を空にはできません' })
  @MaxLength(PROMPT_MAX_LENGTH)
  systemPrompt?: string;

  @ApiPropertyOptional({ description: '変えた理由（履歴に残る）' })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  note?: string;
}

@ApiTags('プロンプト設定')
@ApiBearerAuth()
@ProjectScopedAccess()
@UseGuards(ProjectAccessGuard)
@Controller('projects/:projectId/prompts')
export class PromptSettingsController {
  constructor(private readonly prompts: PromptService) {}

  @Get()
  @ApiOperation({ summary: 'AI を使う全機能の、モデル・版・使う画面の一覧（usage=1 で直近30日の回数と概算費用も）' })
  list(@Param('projectId') projectId: string, @Query('usage') usage?: string) {
    return this.prompts.list(projectId, usage === '1' || usage === 'true');
  }

  @Get(':key')
  @ApiOperation({ summary: '指定プロンプトの有効設定・変更履歴（版ごとの使用量つき）・標準を取得' })
  settings(
    @CurrentUser() user: CurrentUserPayload,
    @Param('projectId') projectId: string,
    @Param('key') key: string,
  ) {
    return this.prompts.getSettings(projectId, key, user.id);
  }

  @Put(':key')
  @ApiOperation({ summary: '指定プロンプトのモデル・本文を新しい版として保存（片方だけの変更も可）' })
  update(
    @CurrentUser() user: CurrentUserPayload,
    @Param('projectId') projectId: string,
    @Param('key') key: string,
    @Body() dto: UpdatePromptSettingsDto,
  ) {
    return this.prompts.update(projectId, key, dto, user.id);
  }

  @Post(':key/reset')
  @ApiOperation({ summary: '会社の標準（無ければ、はじめの設定）に戻す' })
  reset(
    @CurrentUser() user: CurrentUserPayload,
    @Param('projectId') projectId: string,
    @Param('key') key: string,
  ) {
    return this.prompts.reset(projectId, key, user.id);
  }
}
