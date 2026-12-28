import { Body, Controller, Delete, Get, Header, HttpCode, HttpStatus, Param, Patch, Post, Put } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiProperty, ApiTags } from '@nestjs/swagger';
import { IsBoolean, IsString, MaxLength } from 'class-validator';
import { ForbiddenError } from '../../domain';
import { CrmApiService } from '../../infrastructure/crm-inbox/crm-api.service';
import {
  CrmConnectionKeys,
  CrmConnectionService,
  CrmConnectionStatus,
  IssuedCrmConnection,
} from '../../infrastructure/crm-inbox/crm-connection.service';
import { ProjectAccessService } from '../../infrastructure/services/project-access.service';
import { CurrentUser, CurrentUserPayload } from '../decorators/current-user.decorator';
import { assertInteractiveLogin } from '../guards/interactive-login';

export class UpdateCrmConnectionDto {
  @ApiProperty({ description: 'false = 受け取りを止める / true = 再開する' })
  @IsBoolean()
  active!: boolean;
}

export class SaveCrmApiDto {
  @ApiProperty({ description: 'CRM を開いたときのアドレス（https:// から）' })
  @IsString()
  @MaxLength(500)
  url!: string;

  @ApiProperty({ description: 'CRM の API キー。暗号にして残し、返さない' })
  @IsString()
  @MaxLength(500)
  key!: string;
}

/** CRM の受け口（会社に1つ）。鍵が返る操作と削除は、画面からログインした会社管理者だけ。 */
@ApiTags('CRM受信箱')
@ApiBearerAuth()
@Controller('organizations/:organizationId/crm-connection')
export class CrmConnectionController {
  constructor(
    private readonly connections: CrmConnectionService,
    private readonly access: ProjectAccessService,
    private readonly api: CrmApiService,
  ) {}

  @Get()
  @ApiOperation({ summary: 'CRM の受け口の状態（会社管理者。鍵は返さない）' })
  async get(
    @CurrentUser() user: CurrentUserPayload,
    @Param('organizationId') organizationId: string,
  ): Promise<CrmConnectionStatus> {
    await this.assertAdmin(organizationId, user);
    return this.connections.status(organizationId);
  }

  @Post()
  @ApiOperation({ summary: 'CRM の受け口を作り、URL と署名の鍵を返す（画面ログインの会社管理者）' })
  async create(
    @CurrentUser() user: CurrentUserPayload,
    @Param('organizationId') organizationId: string,
  ): Promise<IssuedCrmConnection> {
    assertInteractiveLogin(user);
    await this.assertAdmin(organizationId, user);
    return this.connections.create(organizationId, user.id);
  }

  @Get('keys')
  @Header('Cache-Control', 'no-store')
  @ApiOperation({ summary: '今の URL と署名の鍵を返す（画面ログインの会社管理者）' })
  async keys(
    @CurrentUser() user: CurrentUserPayload,
    @Param('organizationId') organizationId: string,
  ): Promise<CrmConnectionKeys> {
    assertInteractiveLogin(user);
    await this.assertAdmin(organizationId, user);
    return this.connections.keys(organizationId);
  }

  @Post('rotate')
  @ApiOperation({ summary: 'URL と署名の鍵を作り直して返す（画面ログインの会社管理者。前の URL は使えなくなる）' })
  async rotate(
    @CurrentUser() user: CurrentUserPayload,
    @Param('organizationId') organizationId: string,
  ): Promise<IssuedCrmConnection> {
    assertInteractiveLogin(user);
    await this.assertAdmin(organizationId, user);
    return this.connections.rotate(organizationId);
  }

  @Patch()
  @ApiOperation({ summary: '受け取りを止める・再開する（会社管理者）' })
  async update(
    @CurrentUser() user: CurrentUserPayload,
    @Param('organizationId') organizationId: string,
    @Body() dto: UpdateCrmConnectionDto,
  ): Promise<CrmConnectionStatus> {
    await this.assertAdmin(organizationId, user);
    return this.connections.setActive(organizationId, dto.active);
  }

  @Delete()
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: '受け口と受信箱を消す（画面ログインの会社管理者。プロジェクトへ入れた分は残る）' })
  async remove(
    @CurrentUser() user: CurrentUserPayload,
    @Param('organizationId') organizationId: string,
  ): Promise<void> {
    assertInteractiveLogin(user);
    await this.assertAdmin(organizationId, user);
    await this.connections.remove(organizationId);
  }

  @Put('api')
  @ApiOperation({ summary: 'CRM を読む鍵を入れる・入れ直す（画面ログインの会社管理者。使えることを確かめてから残す）' })
  async saveApi(
    @CurrentUser() user: CurrentUserPayload,
    @Param('organizationId') organizationId: string,
    @Body() dto: SaveCrmApiDto,
  ): Promise<CrmConnectionStatus> {
    assertInteractiveLogin(user);
    await this.assertAdmin(organizationId, user);
    await this.api.save(organizationId, dto);
    return this.connections.status(organizationId);
  }

  @Delete('api')
  @ApiOperation({ summary: 'CRM を読む鍵を消す（画面ログインの会社管理者。入れてあるお客様・案件はそのまま）' })
  async clearApi(
    @CurrentUser() user: CurrentUserPayload,
    @Param('organizationId') organizationId: string,
  ): Promise<CrmConnectionStatus> {
    assertInteractiveLogin(user);
    await this.assertAdmin(organizationId, user);
    await this.api.clear(organizationId);
    return this.connections.status(organizationId);
  }

  private async assertAdmin(organizationId: string, user: CurrentUserPayload): Promise<void> {
    if (await this.access.isPrincipalOrganizationAdmin(user, organizationId)) return;
    throw new ForbiddenError('CRM の受信設定を操作できるのは、この会社の管理者だけです');
  }
}
