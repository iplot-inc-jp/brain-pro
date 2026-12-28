import { Body, Controller, Get, HttpCode, HttpStatus, Param, Post, Put, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiProperty, ApiPropertyOptional, ApiTags } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize, ArrayMinSize, IsArray, IsBoolean, IsIn, IsInt, IsOptional, IsString, Max, MaxLength, Min, ValidateIf,
} from 'class-validator';
import { ForbiddenError } from '../../domain';
import {
  CRM_INBOX_STATES,
  CrmAssignResult,
  CrmInboxPage,
  CrmInboxService,
  CrmInboxState,
  CrmInboxTree,
  CrmThreadPreview,
  WITHOUT_DEAL,
} from '../../infrastructure/crm-inbox/crm-inbox.service';
import { ProjectAccessService } from '../../infrastructure/services/project-access.service';
import { CurrentUser, CurrentUserPayload } from '../decorators/current-user.decorator';

const MAX_THREADS = 200;
const UNDO_ATTENTIONS = ['CUSTOMER_CHANGED', 'DEAL_CHANGED'] as const;

export class QueryCrmTreeDto {
  @ApiPropertyOptional({ enum: CRM_INBOX_STATES, description: 'unassigned=未割り当て（既定） / all=取り込まないもの以外すべて / ignored=取り込まないもの' })
  @IsOptional()
  @IsIn(CRM_INBOX_STATES)
  state?: CrmInboxState;

  @ApiPropertyOptional({ description: 'お客様・部屋・会議の名前か、案件の名前・ID（例: 345、#345）で探す' })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  q?: string;
}

export class QueryCrmInboxDto extends QueryCrmTreeDto {
  @ApiPropertyOptional({ description: 'このお客様のものだけ（tree の customers[].id）' })
  @IsOptional()
  @IsString()
  companyId?: string;

  @ApiPropertyOptional({ description: `この案件のものだけ（tree の deal.id）。${WITHOUT_DEAL} = 案件のないものだけ` })
  @IsOptional()
  @IsString()
  dealId?: string;

  @ApiPropertyOptional({ description: '件数（1〜100。既定 50）' })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;

  @ApiPropertyOptional({ description: '続きを読むときに、すでに読んだ件数' })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  offset?: number;
}

class CrmThreadIdsDto {
  @ApiProperty({ type: [String], description: `部屋・会議の ID（一覧の threads[].id。${MAX_THREADS}件まで）` })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(MAX_THREADS)
  @IsString({ each: true })
  threadIds!: string[];
}

export class AssignCrmThreadsDto extends CrmThreadIdsDto {
  @ApiProperty({ nullable: true, type: String, description: '届け先のプロジェクト ID。null = 選んだ割り当てを外す（案件のプロジェクトか、お客様の既定があればそれに従う）' })
  @ValidateIf((_dto, value) => value !== null)
  @IsString()
  projectId!: string | null;

  @ApiPropertyOptional({ enum: UNDO_ATTENTIONS, description: '割り当てる前の状態に戻すときだけ使う。一覧の attention にあった値を渡すと、人が確かめるのを待つ状態に戻る' })
  @IsOptional()
  @IsIn(UNDO_ATTENTIONS)
  attention?: (typeof UNDO_ATTENTIONS)[number];
}

export class IgnoreCrmThreadsDto extends CrmThreadIdsDto {
  @ApiProperty({ description: 'true = 取り込まない / false = 取り込みに戻す（前の割り当てに戻る）' })
  @IsBoolean()
  ignored!: boolean;
}

export class CrmFollowedProjectDto {
  @ApiProperty({ nullable: true, type: String, description: 'プロジェクト ID。null = 決めない' })
  @ValidateIf((_dto, value) => value !== null)
  @IsString()
  projectId!: string | null;
}

/** 会社の CRM受信箱。会社管理者だけが見て、チャットと議事録の届け先（プロジェクト）を決める。 */
@ApiTags('CRM受信箱')
@ApiBearerAuth()
@Controller('organizations/:organizationId/crm-inbox')
export class CrmInboxController {
  constructor(
    private readonly inbox: CrmInboxService,
    private readonly access: ProjectAccessService,
  ) {}

  @Get()
  @ApiOperation({ summary: 'CRM から届いたチャットの部屋と会議の一覧（お客様ごとにまとまった順）' })
  async list(
    @CurrentUser() user: CurrentUserPayload,
    @Param('organizationId') organizationId: string,
    @Query() query: QueryCrmInboxDto,
  ): Promise<CrmInboxPage> {
    await this.assertAdmin(organizationId, user);
    return this.inbox.list(organizationId, query);
  }

  @Get('tree')
  @ApiOperation({ summary: 'お客様 → 案件ごとの件数と、プロジェクトごとに何が入ってくるか' })
  async tree(
    @CurrentUser() user: CurrentUserPayload,
    @Param('organizationId') organizationId: string,
    @Query() query: QueryCrmTreeDto,
  ): Promise<CrmInboxTree> {
    await this.assertAdmin(organizationId, user);
    return this.inbox.tree(organizationId, query);
  }

  @Get('threads/:threadId')
  @ApiOperation({ summary: '中身の確認（チャットは新しい50件、会議は議事録）' })
  async preview(
    @CurrentUser() user: CurrentUserPayload,
    @Param('organizationId') organizationId: string,
    @Param('threadId') threadId: string,
  ): Promise<CrmThreadPreview> {
    await this.assertAdmin(organizationId, user);
    return this.inbox.preview(organizationId, threadId);
  }

  @Post('assign')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: '部屋・会議の届け先を決める・変える・外す。それまでの中身も移す' })
  async assign(
    @CurrentUser() user: CurrentUserPayload,
    @Param('organizationId') organizationId: string,
    @Body() dto: AssignCrmThreadsDto,
  ): Promise<CrmAssignResult> {
    await this.assertAdmin(organizationId, user);
    return this.inbox.assign(organizationId, dto.threadIds, dto.projectId, dto.attention);
  }

  @Post('ignore')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: '取り込まない・取り込みに戻す' })
  async ignore(
    @CurrentUser() user: CurrentUserPayload,
    @Param('organizationId') organizationId: string,
    @Body() dto: IgnoreCrmThreadsDto,
  ): Promise<CrmAssignResult> {
    await this.assertAdmin(organizationId, user);
    return this.inbox.setIgnored(organizationId, dto.threadIds, dto.ignored);
  }

  @Put('companies/:companyId')
  @ApiOperation({ summary: 'お客様の既定のプロジェクトを決める（個別に選んだもの・案件にプロジェクトがあるもの以外と、これから届くものに効く）' })
  async setDefault(
    @CurrentUser() user: CurrentUserPayload,
    @Param('organizationId') organizationId: string,
    @Param('companyId') companyId: string,
    @Body() dto: CrmFollowedProjectDto,
  ): Promise<CrmAssignResult> {
    await this.assertAdmin(organizationId, user);
    return this.inbox.setCompanyDefault(organizationId, companyId, dto.projectId);
  }

  @Put('deals/:dealId')
  @ApiOperation({ summary: '案件のプロジェクトを決める（個別に選んだもの以外の、その案件の部屋・会議と、これから届くものに効く。お客様の既定より優先）' })
  async setDealProject(
    @CurrentUser() user: CurrentUserPayload,
    @Param('organizationId') organizationId: string,
    @Param('dealId') dealId: string,
    @Body() dto: CrmFollowedProjectDto,
  ): Promise<CrmAssignResult> {
    await this.assertAdmin(organizationId, user);
    return this.inbox.setDealProject(organizationId, dealId, dto.projectId);
  }

  @Post('resume')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: '写し終えていないもの（unfinished）を続きから写す' })
  async resume(
    @CurrentUser() user: CurrentUserPayload,
    @Param('organizationId') organizationId: string,
  ): Promise<CrmAssignResult> {
    await this.assertAdmin(organizationId, user);
    return this.inbox.resume(organizationId);
  }

  private async assertAdmin(organizationId: string, user: CurrentUserPayload): Promise<void> {
    if (await this.access.isPrincipalOrganizationAdmin(user, organizationId)) return;
    throw new ForbiddenError('CRM受信箱を操作できるのは、この会社の管理者だけです');
  }
}
