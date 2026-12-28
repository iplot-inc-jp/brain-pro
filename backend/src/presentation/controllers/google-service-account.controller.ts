import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, Put } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiParam, ApiProperty, ApiTags } from '@nestjs/swagger';
import { IsNotEmpty, IsString, MaxLength } from 'class-validator';
import { ForbiddenError } from '../../domain';
import { GoogleServiceAccountService } from '../../infrastructure/knowledge/google-service-account.service';
import { PrismaService } from '../../infrastructure/persistence/prisma/prisma.service';
import { CurrentUser, CurrentUserPayload } from '../decorators/current-user.decorator';
import { assertInteractiveLogin, isInteractiveLogin } from '../guards/interactive-login';

const MAX_KEY_LENGTH = 20_000;

class RegisterGoogleServiceAccountDto {
  @ApiProperty({ description: 'Google Cloud でダウンロードした鍵ファイル（JSON）の中身' })
  @IsString({ message: 'キーファイル（JSON）の内容を貼り付けてください' })
  @IsNotEmpty({ message: 'キーファイル（JSON）の内容を貼り付けてください' })
  @MaxLength(MAX_KEY_LENGTH, { message: '長すぎます。サービスアカウントのキーファイル（JSON）の内容だけを貼り付けてください' })
  keyJson!: string;
}

interface GoogleServiceAccountView {
  account: { email: string; source: 'ORGANIZATION' | 'SYSTEM'; updatedAt: string | null } | null;
  canManage: boolean;
}

type CompanyRole = 'MANAGER' | 'MEMBER';

/** 会社に1つ登録する、Google のサービスアカウント。鍵は受け取るだけで、どの応答にも返さない。 */
@ApiTags('組織')
@ApiBearerAuth()
@Controller('organizations/:organizationId/google-service-account')
export class GoogleServiceAccountController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly serviceAccounts: GoogleServiceAccountService,
  ) {}

  @Get()
  @ApiOperation({ summary: 'Google のファイルを読むサービスアカウント（会社の人なら誰でも見られる）' })
  @ApiParam({ name: 'organizationId', description: '会社ID' })
  async get(
    @CurrentUser() user: CurrentUserPayload,
    @Param('organizationId') organizationId: string,
  ): Promise<GoogleServiceAccountView> {
    const role = await this.roleIn(organizationId, user);
    if (!role) throw new ForbiddenError('この会社のメンバーではありません');
    return this.view(organizationId, role === 'MANAGER' && isInteractiveLogin(user));
  }

  @Put()
  @ApiOperation({ summary: 'サービスアカウントを登録・入れ替え（会社管理者。鍵が使えるか Google に確かめてから保存する）' })
  @ApiParam({ name: 'organizationId', description: '会社ID' })
  async register(
    @CurrentUser() user: CurrentUserPayload,
    @Param('organizationId') organizationId: string,
    @Body() dto: RegisterGoogleServiceAccountDto,
  ): Promise<GoogleServiceAccountView> {
    await this.assertManager(organizationId, user);
    await this.serviceAccounts.register(organizationId, dto.keyJson, user.id);
    return this.view(organizationId, true);
  }

  @Delete()
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'サービスアカウントの登録を外す（会社管理者）' })
  @ApiParam({ name: 'organizationId', description: '会社ID' })
  async remove(
    @CurrentUser() user: CurrentUserPayload,
    @Param('organizationId') organizationId: string,
  ): Promise<void> {
    await this.assertManager(organizationId, user);
    await this.serviceAccounts.remove(organizationId);
  }

  private async view(organizationId: string, canManage: boolean): Promise<GoogleServiceAccountView> {
    const info = await this.serviceAccounts.forOrganization(organizationId);
    return {
      account: info && {
        email: info.email,
        source: info.source,
        updatedAt: info.updatedAt?.toISOString() ?? null,
      },
      canManage,
    };
  }

  /** 会社の設定と同じく、会社管理者（OWNER/ADMIN）か全体管理者が、画面からログインしているときだけ。 */
  private async assertManager(organizationId: string, user: CurrentUserPayload): Promise<void> {
    assertInteractiveLogin(user);
    if ((await this.roleIn(organizationId, user)) !== 'MANAGER') {
      throw new ForbiddenError('この会社を管理する権限がありません');
    }
  }

  private async roleIn(organizationId: string, user: CurrentUserPayload): Promise<CompanyRole | null> {
    if (user.scopeOrgId && user.scopeOrgId !== organizationId) return null;
    // 会社に紐づく APIキーは、発行した人の権限ではなくキーの会社で決まる。
    if (user.apiKeyRole && user.organizationId) {
      return user.organizationId === organizationId ? 'MEMBER' : null;
    }
    const [account, member] = await Promise.all([
      this.prisma.user.findUnique({ where: { id: user.id }, select: { isSuperAdmin: true } }),
      this.prisma.organizationMember.findUnique({
        where: { organizationId_userId: { organizationId, userId: user.id } },
        select: { role: true },
      }),
    ]);
    if (account?.isSuperAdmin || member?.role === 'OWNER' || member?.role === 'ADMIN') return 'MANAGER';
    return member ? 'MEMBER' : null;
  }
}
