import {
  Controller,
  Get,
  Put,
  Body,
} from '@nestjs/common';
import { ApiTags, ApiOperation, ApiBearerAuth } from '@nestjs/swagger';
import { IsString, IsOptional, IsObject } from 'class-validator';
import { PrismaService } from '../../infrastructure/persistence/prisma/prisma.service';
import { CryptoService } from '../../infrastructure/services/crypto.service';
import { openUserSecret, sealUserSecret } from '../../infrastructure/services/user-secret';
import { CurrentUser, CurrentUserPayload } from '../decorators';
import { assertInteractiveLogin } from '../guards/interactive-login';
import { v4 as uuid } from 'uuid';

class UpdateApiKeysDto {
  @IsOptional()
  @IsString()
  anthropicApiKey?: string;

  @IsOptional()
  @IsString()
  openaiApiKey?: string;
}

class UpdateSettingsDto {
  @IsOptional()
  @IsObject()
  settings?: Record<string, any>;
}

@ApiTags('User Settings')
@ApiBearerAuth()
@Controller('user-settings')
export class UserSettingsController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cryptoService: CryptoService,
  ) {}

  @Get()
  @ApiOperation({ summary: 'ユーザー設定を取得' })
  async getSettings(@CurrentUser() user: CurrentUserPayload) {
    let settings = await this.prisma.userSetting.findUnique({
      where: { userId: user.id },
    });

    // 設定がない場合は作成
    if (!settings) {
      settings = await this.prisma.userSetting.create({
        data: {
          id: uuid(),
          userId: user.id,
          settings: {},
        },
      });
    }

    return {
      id: settings.id,
      userId: settings.userId,
      // APIキーは存在するかどうかだけ返す（セキュリティのため）
      hasAnthropicApiKey: !!settings.anthropicApiKey,
      hasOpenaiApiKey: !!settings.openaiApiKey,
      settings: settings.settings,
      createdAt: settings.createdAt,
      updatedAt: settings.updatedAt,
    };
  }

  @Put('api-keys')
  @ApiOperation({ summary: 'APIキーを更新' })
  async updateApiKeys(
    @CurrentUser() user: CurrentUserPayload,
    @Body() dto: UpdateApiKeysDto,
  ) {
    assertInteractiveLogin(user);

    // 設定を取得または作成
    let settings = await this.prisma.userSetting.findUnique({
      where: { userId: user.id },
    });

    const data: any = {};
    
    // 空文字の場合はnullに、それ以外は暗号化してセット
    if (dto.anthropicApiKey !== undefined) {
      data.anthropicApiKey = dto.anthropicApiKey
        ? sealUserSecret(this.cryptoService, dto.anthropicApiKey)
        : null;
    }
    if (dto.openaiApiKey !== undefined) {
      data.openaiApiKey = dto.openaiApiKey
        ? sealUserSecret(this.cryptoService, dto.openaiApiKey)
        : null;
    }

    if (!settings) {
      settings = await this.prisma.userSetting.create({
        data: {
          id: uuid(),
          userId: user.id,
          ...data,
          settings: {},
        },
      });
    } else {
      settings = await this.prisma.userSetting.update({
        where: { userId: user.id },
        data,
      });
    }

    return {
      success: true,
      hasAnthropicApiKey: !!settings.anthropicApiKey,
      hasOpenaiApiKey: !!settings.openaiApiKey,
    };
  }

  @Put('preferences')
  @ApiOperation({ summary: 'その他の設定を更新' })
  async updatePreferences(
    @CurrentUser() user: CurrentUserPayload,
    @Body() dto: UpdateSettingsDto,
  ) {
    let settings = await this.prisma.userSetting.findUnique({
      where: { userId: user.id },
    });

    if (!settings) {
      settings = await this.prisma.userSetting.create({
        data: {
          id: uuid(),
          userId: user.id,
          settings: dto.settings || {},
        },
      });
    } else {
      settings = await this.prisma.userSetting.update({
        where: { userId: user.id },
        data: {
          settings: {
            ...(settings.settings as object),
            ...dto.settings,
          },
        },
      });
    }

    return {
      id: settings.id,
      settings: settings.settings,
    };
  }

  @Get('api-key/test')
  @ApiOperation({ summary: 'APIキーの有効性をテスト' })
  async testApiKey(@CurrentUser() user: CurrentUserPayload) {
    const settings = await this.prisma.userSetting.findUnique({
      where: { userId: user.id },
    });

    const results: Record<string, boolean | string> = {};

    // Anthropic APIキーのテスト
    if (settings?.anthropicApiKey) {
      try {
        const Anthropic = require('@anthropic-ai/sdk');
        const apiKey = openUserSecret(this.cryptoService, settings.anthropicApiKey);
        if (!apiKey) throw new Error('保存済みのAPIキーを取得できませんでした。再度保存してください');
        const client = new Anthropic({ apiKey });

        // モデル一覧の取得で確かめる（料金がかからず、特定モデルの廃止にも影響されない）
        await client.models.list({ limit: 1 });

        results.anthropic = true;
      } catch (err: any) {
        results.anthropic = err.message || 'Invalid API key';
      }
    } else {
      results.anthropic = 'Not configured';
    }

    return results;
  }
}

