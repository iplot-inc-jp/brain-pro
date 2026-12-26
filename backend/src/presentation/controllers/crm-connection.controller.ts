import { Body, Controller, Delete, Get, Header, HttpCode, HttpStatus, Param, Patch, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiProperty, ApiTags } from '@nestjs/swagger';
import { IsBoolean } from 'class-validator';
import { ForbiddenError } from '../../domain';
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

/** CRM の受け口（会社に1つ）。鍵が返る操作と削除は、画面からログインした会社管理者だけ。 */
@ApiTags('CRM受信箱')
@ApiBearerAuth()
@Controller('organizations/:organizationId/crm-connection')
export class CrmConnectionController {
  constructor(
    private readonly connections: CrmConnectionService,
    private readonly access: ProjectAccessService,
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

  private async assertAdmin(organizationId: string, user: CurrentUserPayload): Promise<void> {
    if (await this.access.isPrincipalOrganizationAdmin(user, organizationId)) return;
    throw new ForbiddenError('CRM の受け口を扱えるのは、この会社の管理者だけです');
  }
}
