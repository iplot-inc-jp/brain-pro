import { Body, Controller, Get, Param, Post, Put } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { ForbiddenError } from '../../domain';
import { PromptStandardService } from '../../infrastructure/prompts/prompt-standard.service';
import { ProjectAccessService } from '../../infrastructure/services/project-access.service';
import { CurrentUser, CurrentUserPayload } from '../decorators/current-user.decorator';
import { UpdatePromptSettingsDto } from './prompt-settings.controller';

/** AI機能ごとのモデルとプロンプトの「会社の標準」。会社の管理者だけが見て変えられる。 */
@ApiTags('プロンプト設定')
@ApiBearerAuth()
@Controller('organizations/:organizationId/prompts')
export class PromptStandardController {
  constructor(
    private readonly standards: PromptStandardService,
    private readonly access: ProjectAccessService,
  ) {}

  @Get()
  @ApiOperation({ summary: '会社の標準の一覧（使う画面・直近30日の使用量・独自に変えているプロジェクトつき）' })
  async list(@CurrentUser() user: CurrentUserPayload, @Param('organizationId') organizationId: string) {
    await this.assertAdmin(organizationId, user);
    return this.standards.list(organizationId);
  }

  @Get(':key')
  @ApiOperation({ summary: '会社の標準の本文と変更履歴' })
  async settings(
    @CurrentUser() user: CurrentUserPayload,
    @Param('organizationId') organizationId: string,
    @Param('key') key: string,
  ) {
    await this.assertAdmin(organizationId, user);
    return this.standards.getSettings(organizationId, key);
  }

  @Put(':key')
  @ApiOperation({ summary: '会社の標準を新しい版として保存（独自に変えていないプロジェクトは、次の実行から合わせる）' })
  async update(
    @CurrentUser() user: CurrentUserPayload,
    @Param('organizationId') organizationId: string,
    @Param('key') key: string,
    @Body() dto: UpdatePromptSettingsDto,
  ) {
    await this.assertAdmin(organizationId, user);
    return this.standards.update(organizationId, key, dto, user.id);
  }

  @Post(':key/reset')
  @ApiOperation({ summary: '会社の標準を、はじめの設定に戻す（新しい版として残る）' })
  async reset(
    @CurrentUser() user: CurrentUserPayload,
    @Param('organizationId') organizationId: string,
    @Param('key') key: string,
  ) {
    await this.assertAdmin(organizationId, user);
    return this.standards.reset(organizationId, key, user.id);
  }

  private async assertAdmin(organizationId: string, user: CurrentUserPayload): Promise<void> {
    if (await this.access.isPrincipalOrganizationAdmin(user, organizationId)) return;
    throw new ForbiddenError('AI の会社の標準を扱えるのは、この会社の管理者だけです');
  }
}
