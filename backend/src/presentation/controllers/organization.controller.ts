import {
  Controller,
  Post,
  Get,
  Put,
  Delete,
  Body,
  Param,
  HttpCode,
  HttpStatus,
  Inject,
} from '@nestjs/common';
import { ApiTags, ApiOperation, ApiResponse, ApiBearerAuth } from '@nestjs/swagger';
import { IsString, IsOptional, IsIn, MaxLength, MinLength, ValidateIf } from 'class-validator';
import {
  CreateOrganizationUseCase,
  GetOrganizationsUseCase,
} from '../../application';
import {
  CreateOrganizationRequestDto,
  OrganizationResponseDto,
} from '../dto';
import { PrismaService } from '../../infrastructure/persistence/prisma/prisma.service';
import { CryptoService } from '../../infrastructure/services/crypto.service';
import { UserApiTokenService } from '../../infrastructure/services/user-api-token.service';
import {
  EntityNotFoundError,
  ForbiddenError,
  ValidationError,
  PASSWORD_HASH_SERVICE,
  PasswordHashService,
} from '../../domain';
import { CurrentUser, CurrentUserPayload } from '../decorators/current-user.decorator';
import { assertInteractiveLogin } from '../guards/interactive-login';

// ========== DTOs ==========
class UpdateSettingsDto {
  @IsOptional()
  @IsString()
  anthropicApiKey?: string; // 平文受け取り→暗号化。空文字でクリア

  @IsOptional()
  @IsIn(['active', 'suspended'])
  status?: string; // 変更は全体管理者のみ
}

class AddMemberDto {
  @IsString()
  email: string;

  @IsOptional()
  @IsString()
  name?: string;

  @IsOptional()
  @ValidateIf((_o, v) => v !== '')
  @IsString()
  @MinLength(8, { message: 'パスワードは8文字以上で入力してください' })
  @MaxLength(100, { message: 'パスワードは100文字以内で入力してください' })
  password?: string; // 管理者が初期パスワードを付与（任意。無ければ招待＝未設定）

  @IsOptional()
  @IsString()
  role?: string; // '会社管理者' | '一般ユーザー' | MemberRole（OWNER/ADMIN/MEMBER/VIEWER）
}

class UpdateMemberDto {
  @IsOptional()
  @IsString()
  role?: string;

  @IsOptional()
  @IsString()
  name?: string;

  @IsOptional()
  @ValidateIf((_o, v) => v !== '')
  @IsString()
  @MinLength(8, { message: 'パスワードは8文字以上で入力してください' })
  @MaxLength(100, { message: 'パスワードは100文字以内で入力してください' })
  password?: string; // 招待中アカウントへの初期パスワード設定（本登録済みは全体管理者のみ）
}

class IssueMemberApiTokenDto {
  @IsString()
  @MaxLength(100)
  name: string;
}

// 日本語ロール or MemberRole を受け取り、保存する MemberRole に正規化
function normalizeRole(role?: string): 'OWNER' | 'ADMIN' | 'MEMBER' | 'VIEWER' {
  const r = (role ?? '').trim();
  if (r === '会社管理者') return 'OWNER';
  if (r === '一般ユーザー') return 'MEMBER';
  if (r === 'OWNER' || r === 'ADMIN' || r === 'MEMBER' || r === 'VIEWER') {
    return r;
  }
  // 既定は一般ユーザー
  return 'MEMBER';
}

/** アカウント（パスワード・氏名）を誰が変えられるかの判定に使う項目 */
type AccountState = {
  email: string;
  password: string;
  googleId: string | null;
  isSuperAdmin: boolean;
};

const ACCOUNT_SELECT = {
  id: true,
  email: true,
  name: true,
  password: true,
  googleId: true,
  isSuperAdmin: true,
} as const;

/** 本人がすでにログインできるアカウントか（パスワード設定済み、または Google 連携済み）。 */
function isClaimed(account: Pick<AccountState, 'password' | 'googleId'>): boolean {
  return !!account.password || !!account.googleId;
}

/** SUPER_ADMIN_EMAILS に載っているか（ログイン/登録時に全体管理者へ昇格するメール）。 */
function isSuperAdminEmail(email: string): boolean {
  return (process.env.SUPER_ADMIN_EMAILS ?? '')
    .split(',')
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean)
    .includes(email.trim().toLowerCase());
}

/**
 * この操作者が、相手のパスワード・氏名を変えられない理由（変えられるなら null）。
 * アカウントは会社をまたいで1つなので、会社管理者が触れるのは「まだ誰も使っていない」招待中のものだけ。
 */
function accountLockReason(account: AccountState, actorIsSuperAdmin: boolean): string | null {
  if (actorIsSuperAdmin) return null;
  if (account.isSuperAdmin || isSuperAdminEmail(account.email)) {
    return '全体管理者のアカウントは変更できません';
  }
  if (isClaimed(account)) {
    return 'すでに本人が利用中のため、パスワードと氏名は変更できません（本人がアカウント設定から変更してください）';
  }
  return null;
}

@ApiTags('組織')
@ApiBearerAuth()
@Controller('organizations')
export class OrganizationController {
  constructor(
    private readonly createOrganizationUseCase: CreateOrganizationUseCase,
    private readonly getOrganizationsUseCase: GetOrganizationsUseCase,
    private readonly prisma: PrismaService,
    private readonly cryptoService: CryptoService,
    @Inject(PASSWORD_HASH_SERVICE)
    private readonly passwordHashService: PasswordHashService,
    private readonly userApiTokenService: UserApiTokenService,
  ) {}

  // 会社管理者（OWNER/ADMIN）または全体管理者か検証。画面ログイン限定（APIキー/トークンは拒否）。
  private async assertCompanyAdmin(
    organizationId: string,
    user: CurrentUserPayload,
  ): Promise<{ isSuperAdmin: boolean }> {
    assertInteractiveLogin(user);
    const dbUser = await this.prisma.user.findUnique({
      where: { id: user.id },
      select: { isSuperAdmin: true },
    });
    if (dbUser?.isSuperAdmin) return { isSuperAdmin: true };

    const member = await this.prisma.organizationMember.findUnique({
      where: { organizationId_userId: { organizationId, userId: user.id } },
      select: { role: true },
    });
    if (member && (member.role === 'OWNER' || member.role === 'ADMIN')) {
      return { isSuperAdmin: false };
    }
    throw new ForbiddenError('この会社を管理する権限がありません');
  }

  // 会社に OWNER が1人もいなくなる変更を止める。
  private async assertNotLastOwner(organizationId: string, userId: string): Promise<void> {
    const others = await this.prisma.organizationMember.count({
      where: { organizationId, role: 'OWNER', userId: { not: userId } },
    });
    if (others === 0) {
      throw new ValidationError(
        'この会社の最後の会社管理者（OWNER）です。先に別のメンバーを会社管理者にしてください',
      );
    }
  }

  @Post()
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: '組織作成' })
  @ApiResponse({ status: 201, description: '作成成功', type: OrganizationResponseDto })
  @ApiResponse({ status: 400, description: 'バリデーションエラー' })
  @ApiResponse({ status: 409, description: 'スラッグが既に使用されています' })
  async create(
    @CurrentUser() user: CurrentUserPayload,
    @Body() dto: CreateOrganizationRequestDto,
  ): Promise<OrganizationResponseDto> {
    const result = await this.createOrganizationUseCase.execute({
      userId: user.id,
      name: dto.name,
      slug: dto.slug,
      description: dto.description,
    });
    return result;
  }

  @Get()
  @ApiOperation({ summary: '組織一覧取得' })
  @ApiResponse({ status: 200, description: '成功', type: [OrganizationResponseDto] })
  async findAll(
    @CurrentUser() user: CurrentUserPayload,
  ): Promise<OrganizationResponseDto[]> {
    const result = await this.getOrganizationsUseCase.execute({
      userId: user.id,
    });
    return result;
  }

  // ========== 会社設定 ==========

  @Get(':id/settings')
  @ApiOperation({ summary: '会社設定取得' })
  async getSettings(
    @CurrentUser() user: CurrentUserPayload,
    @Param('id') id: string,
  ) {
    await this.assertCompanyAdmin(id, user);

    const org = await this.prisma.organization.findUnique({
      where: { id },
      select: { id: true, name: true, slug: true, status: true, anthropicApiKeyEnc: true },
    });
    if (!org) {
      throw new EntityNotFoundError('Organization', id);
    }

    return {
      id: org.id,
      name: org.name,
      slug: org.slug,
      status: org.status,
      anthropicApiKeyConfigured: !!org.anthropicApiKeyEnc,
    };
  }

  @Put(':id/settings')
  @ApiOperation({ summary: '会社設定更新' })
  async updateSettings(
    @CurrentUser() user: CurrentUserPayload,
    @Param('id') id: string,
    @Body() dto: UpdateSettingsDto,
  ) {
    const actor = await this.assertCompanyAdmin(id, user);

    const org = await this.prisma.organization.findUnique({ where: { id } });
    if (!org) {
      throw new EntityNotFoundError('Organization', id);
    }
    if (dto.status !== undefined && dto.status !== org.status && !actor.isSuperAdmin) {
      throw new ForbiddenError('会社の稼働・停止を変更できるのは全体管理者だけです');
    }

    const data: { anthropicApiKeyEnc?: string | null; status?: string } = {};

    if (dto.anthropicApiKey !== undefined) {
      // 空文字はクリア（null）、それ以外は暗号化して保存
      data.anthropicApiKeyEnc = dto.anthropicApiKey
        ? this.cryptoService.encrypt(dto.anthropicApiKey)
        : null;
    }
    if (dto.status !== undefined) {
      data.status = dto.status;
    }

    const updated = await this.prisma.organization.update({
      where: { id },
      data,
      select: { status: true, anthropicApiKeyEnc: true },
    });

    return {
      status: updated.status,
      anthropicApiKeyConfigured: !!updated.anthropicApiKeyEnc,
    };
  }

  // ========== メンバー管理 ==========

  @Get(':id/members')
  @ApiOperation({ summary: '会社メンバー一覧取得' })
  async getMembers(
    @CurrentUser() user: CurrentUserPayload,
    @Param('id') id: string,
  ) {
    const actor = await this.assertCompanyAdmin(id, user);

    const members = await this.prisma.organizationMember.findMany({
      where: { organizationId: id },
      include: { user: { select: ACCOUNT_SELECT } },
      orderBy: { createdAt: 'asc' },
    });

    return members.map((m) => ({
      userId: m.userId,
      email: m.user.email,
      name: m.user.name,
      role: m.role,
      // 本人がログインできる状態か（false=招待中）
      claimed: isClaimed(m.user),
      // 呼び出した人が、このメンバーのパスワード・氏名を変えられるか
      accountEditable: accountLockReason(m.user, actor.isSuperAdmin) === null,
    }));
  }

  @Post(':id/members')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: '会社メンバー追加' })
  async addMember(
    @CurrentUser() user: CurrentUserPayload,
    @Param('id') id: string,
    @Body() dto: AddMemberDto,
  ) {
    const actor = await this.assertCompanyAdmin(id, user);

    const org = await this.prisma.organization.findUnique({ where: { id } });
    if (!org) {
      throw new EntityNotFoundError('Organization', id);
    }

    const email = dto.email.trim().toLowerCase();
    const role = normalizeRole(dto.role);

    let target = await this.prisma.user.findUnique({ where: { email }, select: ACCOUNT_SELECT });
    // 本人がすでに使っているアカウントは、会社に加えるだけでパスワード・氏名には触れない。
    const existingAccount = !!target && isClaimed(target);

    if (!existingAccount && dto.password) {
      const reason = accountLockReason(
        target ?? { email, password: '', googleId: null, isSuperAdmin: false },
        actor.isSuperAdmin,
      );
      if (reason) throw new ForbiddenError(reason);
    }
    if (target && role !== 'OWNER') {
      const current = await this.prisma.organizationMember.findUnique({
        where: { organizationId_userId: { organizationId: id, userId: target.id } },
        select: { role: true },
      });
      if (current?.role === 'OWNER') await this.assertNotLastOwner(id, target.id);
    }

    if (!target) {
      // 未登録メール：管理者がパスワードを付与すれば即ログイン可、無ければ招待（password空）
      const hashed = dto.password
        ? await this.passwordHashService.hash(dto.password)
        : '';
      target = await this.prisma.user.create({
        data: {
          email,
          password: hashed,
          name: dto.name?.trim() || email.split('@')[0],
          isSuperAdmin: isSuperAdminEmail(email),
        },
        select: ACCOUNT_SELECT,
      });
    } else if (
      !existingAccount &&
      (dto.password || dto.name?.trim()) &&
      accountLockReason(target, actor.isSuperAdmin) === null
    ) {
      // 招待中：管理者がパスワード/氏名を設定
      const data: { password?: string; name?: string } = {};
      if (dto.password) data.password = await this.passwordHashService.hash(dto.password);
      if (dto.name?.trim()) data.name = dto.name.trim();
      target = await this.prisma.user.update({
        where: { id: target.id },
        data,
        select: ACCOUNT_SELECT,
      });
    }

    const member = await this.prisma.organizationMember.upsert({
      where: {
        organizationId_userId: { organizationId: id, userId: target.id },
      },
      create: { organizationId: id, userId: target.id, role },
      update: { role },
    });

    return {
      userId: target.id,
      email: target.email,
      name: target.name,
      role: member.role,
      invited: !isClaimed(target),
      existingAccount,
      message: existingAccount
        ? '既存のアカウントを会社に追加しました（パスワードと氏名は変更していません）'
        : undefined,
    };
  }

  @Put(':id/members/:userId')
  @ApiOperation({ summary: '会社メンバーのロール/氏名/パスワード変更' })
  async updateMember(
    @CurrentUser() user: CurrentUserPayload,
    @Param('id') id: string,
    @Param('userId') userId: string,
    @Body() dto: UpdateMemberDto,
  ) {
    const actor = await this.assertCompanyAdmin(id, user);

    const existing = await this.prisma.organizationMember.findUnique({
      where: { organizationId_userId: { organizationId: id, userId } },
      include: { user: { select: ACCOUNT_SELECT } },
    });
    if (!existing) {
      throw new EntityNotFoundError('OrganizationMember', userId);
    }

    // パスワード・氏名の変更可否は、ロールを書き換える前に確かめる（片方だけ変わるのを防ぐ）。
    if (dto.password || dto.name !== undefined) {
      const reason = accountLockReason(existing.user, actor.isSuperAdmin);
      if (reason) throw new ForbiddenError(reason);
    }

    // ロール変更（指定時のみ）
    let role: 'OWNER' | 'ADMIN' | 'MEMBER' | 'VIEWER' = existing.role;
    if (dto.role !== undefined) {
      role = normalizeRole(dto.role);
      if (existing.role === 'OWNER' && role !== 'OWNER') {
        await this.assertNotLastOwner(id, userId);
      }
      await this.prisma.organizationMember.update({
        where: { organizationId_userId: { organizationId: id, userId } },
        data: { role },
      });
    }

    // 氏名/パスワードの編集（指定時のみ。可否は上で確認済み）
    const userData: { password?: string; name?: string | null } = {};
    if (dto.password) {
      userData.password = await this.passwordHashService.hash(dto.password);
    }
    if (dto.name !== undefined) {
      userData.name = dto.name.trim() || null;
    }
    let updatedUser: { email: string; name: string | null } = existing.user;
    if (Object.keys(userData).length > 0) {
      updatedUser = await this.prisma.user.update({
        where: { id: userId },
        data: userData,
        select: { email: true, name: true },
      });
    }

    return {
      userId,
      email: updatedUser.email,
      name: updatedUser.name,
      role,
    };
  }

  @Delete(':id/members/:userId')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: '会社メンバー削除' })
  async removeMember(
    @CurrentUser() user: CurrentUserPayload,
    @Param('id') id: string,
    @Param('userId') userId: string,
  ): Promise<void> {
    await this.assertCompanyAdmin(id, user);

    const existing = await this.prisma.organizationMember.findUnique({
      where: { organizationId_userId: { organizationId: id, userId } },
      select: { role: true },
    });
    if (!existing) {
      throw new EntityNotFoundError('OrganizationMember', userId);
    }
    if (existing.role === 'OWNER') await this.assertNotLastOwner(id, userId);

    await this.prisma.organizationMember.delete({
      where: { organizationId_userId: { organizationId: id, userId } },
    });
  }

  // ========== メンバー用APIトークン（会社スコープ） ==========

  // 発行/一覧/失効の対象メンバーを検証: この会社のメンバーであること・super-admin でないこと。
  private async assertTargetMember(organizationId: string, targetUserId: string): Promise<void> {
    const member = await this.prisma.organizationMember.findUnique({
      where: { organizationId_userId: { organizationId, userId: targetUserId } },
      select: { id: true },
    });
    if (!member) {
      throw new ForbiddenError('対象はこの会社のメンバーではありません');
    }
    const target = await this.prisma.user.findUnique({
      where: { id: targetUserId },
      select: { isSuperAdmin: true },
    });
    if (target?.isSuperAdmin) {
      throw new ForbiddenError('全体管理者を対象にしたトークン発行はできません');
    }
  }

  @Post(':id/members/:userId/api-tokens')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'メンバー用APIトークン(会社スコープ)を発行（平文JWTは一度だけ返却）' })
  async issueMemberApiToken(
    @CurrentUser() user: CurrentUserPayload,
    @Param('id') id: string,
    @Param('userId') targetUserId: string,
    @Body() dto: IssueMemberApiTokenDto,
  ) {
    await this.assertCompanyAdmin(id, user);
    await this.assertTargetMember(id, targetUserId);
    return this.userApiTokenService.mint(targetUserId, dto.name, Date.now(), {
      scopeOrgId: id,
      issuedByUserId: user.id,
    });
  }

  @Get(':id/members/:userId/api-tokens')
  @ApiOperation({ summary: 'メンバーの会社スコープAPIトークン一覧（平文は含まない）' })
  async listMemberApiTokens(
    @CurrentUser() user: CurrentUserPayload,
    @Param('id') id: string,
    @Param('userId') targetUserId: string,
  ) {
    await this.assertCompanyAdmin(id, user);
    await this.assertTargetMember(id, targetUserId);
    const tokens = await this.userApiTokenService.listForOrgMember(targetUserId, id);
    // 監査表示用に発行者名を解決（issuedByUserId → users.name/email）。
    const issuerIds = [...new Set(tokens.map((t) => t.issuedByUserId).filter((v): v is string => !!v))];
    const issuers = issuerIds.length
      ? await this.prisma.user.findMany({
          where: { id: { in: issuerIds } },
          select: { id: true, name: true, email: true },
        })
      : [];
    const nameById = new Map(issuers.map((u) => [u.id, u.name || u.email]));
    return tokens.map((t) => ({
      ...t,
      issuedByName: t.issuedByUserId ? (nameById.get(t.issuedByUserId) ?? null) : null,
    }));
  }

  @Delete(':id/members/:userId/api-tokens/:tokenId')
  @ApiOperation({ summary: 'メンバーの会社スコープAPIトークンを失効' })
  async revokeMemberApiToken(
    @CurrentUser() user: CurrentUserPayload,
    @Param('id') id: string,
    @Param('userId') targetUserId: string,
    @Param('tokenId') tokenId: string,
  ) {
    await this.assertCompanyAdmin(id, user);
    await this.assertTargetMember(id, targetUserId);
    await this.userApiTokenService.revokeForOrgMember(targetUserId, id, tokenId);
    return { success: true };
  }
}
