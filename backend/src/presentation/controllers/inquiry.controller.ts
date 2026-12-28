import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiParam,
  ApiProperty,
  ApiPropertyOptional,
  ApiTags,
} from '@nestjs/swagger';
import {
  IsArray,
  IsBoolean,
  IsEnum,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  MaxLength,
} from 'class-validator';
import { Transform } from 'class-transformer';
import { InquiryKind, InquiryPriority, InquiryStatus } from '@prisma/client';
import { InquiryService } from '../../infrastructure/services/inquiry.service';
import { ProjectAccessService } from '../../infrastructure/services/project-access.service';
import { CONFIDENCES } from '../../domain/services/record-provenance';
import { CurrentUser, CurrentUserPayload } from '../decorators/current-user.decorator';
import { ProjectScopedAccess } from '../decorators/project-scoped-access.decorator';
import { ProjectAccessGuard } from '../guards/project-access.guard';

// ========== DTO ==========

/** "A,B" → ['A', 'B'] */
const CommaList = () =>
  Transform(({ value }) =>
    typeof value === 'string' ? value.split(',').map((v) => v.trim()).filter(Boolean) : value,
  );

export class InquiryListQueryDto {
  @ApiPropertyOptional({ description: '種類（カンマ区切りで複数）: QUESTION=質問 / DOCUMENT_REQUEST=資料の依頼 / DECISION_REQUEST=決定依頼 / FEEDBACK=ご意見', type: String })
  @IsOptional() @CommaList() @IsEnum(InquiryKind, { each: true })
  kind?: InquiryKind[];

  @ApiPropertyOptional({ description: '状態（カンマ区切りで複数）', type: String })
  @IsOptional() @CommaList() @IsEnum(InquiryStatus, { each: true })
  status?: InquiryStatus[];

  @ApiPropertyOptional({ description: '優先度（カンマ区切りで複数）: HIGH / MEDIUM / LOW', type: String })
  @IsOptional() @CommaList() @IsEnum(InquiryPriority, { each: true })
  priority?: InquiryPriority[];

  @ApiPropertyOptional({ description: '相手の部署（完全一致）' })
  @IsOptional() @IsString()
  department?: string;

  @ApiPropertyOptional({ description: '相手の人（完全一致）' })
  @IsOptional() @IsString()
  person?: string;

  @ApiPropertyOptional({ description: 'true なら、期限を過ぎてまだ終わっていないものだけ' })
  @IsOptional() @Transform(({ value }) => value === true || value === 'true') @IsBoolean()
  overdue?: boolean;

  @ApiPropertyOptional({ description: 'キーワード（題名・本文・理由・想定・相手・回答・対応などを横断）' })
  @IsOptional() @IsString()
  q?: string;
}

export class UpdateInquiryDto {
  @ApiPropertyOptional({ enum: InquiryKind, description: 'QUESTION=質問 / DOCUMENT_REQUEST=資料の依頼 / DECISION_REQUEST=決定依頼 / FEEDBACK=ご意見・要望' })
  @IsOptional() @IsEnum(InquiryKind)
  kind?: InquiryKind;

  @ApiPropertyOptional({ description: '題名（作成時は必須）' })
  @IsOptional() @IsString() @MaxLength(500)
  title?: string;

  @ApiPropertyOptional({ description: '本文', nullable: true, type: String })
  @IsOptional() @IsString()
  body?: string | null;

  @ApiPropertyOptional({ description: '聞く理由', nullable: true, type: String })
  @IsOptional() @IsString()
  reason?: string | null;

  @ApiPropertyOptional({ description: 'こちらの想定', nullable: true, type: String })
  @IsOptional() @IsString()
  assumption?: string | null;

  @ApiPropertyOptional({ description: '分類', nullable: true, type: String })
  @IsOptional() @IsString()
  category?: string | null;

  @ApiPropertyOptional({ description: '相手の部署', nullable: true, type: String })
  @IsOptional() @IsString()
  department?: string | null;

  @ApiPropertyOptional({ description: '相手の人', nullable: true, type: String })
  @IsOptional() @IsString()
  person?: string | null;

  @ApiPropertyOptional({ description: '結ぶステークホルダーの ID', nullable: true, type: String })
  @IsOptional() @IsString()
  stakeholderId?: string | null;

  @ApiPropertyOptional({ enum: InquiryPriority })
  @IsOptional() @IsEnum(InquiryPriority)
  priority?: InquiryPriority;

  @ApiPropertyOptional({ description: '期限（YYYY-MM-DD）', nullable: true, type: String })
  @IsOptional() @IsString()
  dueDate?: string | null;

  @ApiPropertyOptional({
    enum: InquiryStatus,
    description:
      'DRAFT=未送付（ご意見では未対応） / WAITING=回答待ち / ANSWERED=回答あり / IN_PROGRESS=対応中 / PARTIAL=一部対応 / DONE=対応済 / DECLINED=見送り / NOT_NEEDED=不要',
  })
  @IsOptional() @IsEnum(InquiryStatus)
  status?: InquiryStatus;

  @ApiPropertyOptional({ description: '回答。未送付・回答待ちのものに書くと、状態が「回答あり」になり回答日が入る', nullable: true, type: String })
  @IsOptional() @IsString()
  answer?: string | null;

  @ApiPropertyOptional({ description: '回答日（YYYY-MM-DD）', nullable: true, type: String })
  @IsOptional() @IsString()
  answeredAt?: string | null;

  @ApiPropertyOptional({ description: '対応の内容', nullable: true, type: String })
  @IsOptional() @IsString()
  response?: string | null;

  @ApiPropertyOptional({ description: '見送る理由', nullable: true, type: String })
  @IsOptional() @IsString()
  declineReason?: string | null;

  @ApiPropertyOptional({ description: '結ぶ実会議（議事録）の ID', nullable: true, type: String })
  @IsOptional() @IsString()
  meetingOccurrenceId?: string | null;

  @ApiPropertyOptional({ description: '関係する要求の番号', type: [String] })
  @IsOptional() @IsArray() @IsString({ each: true })
  requirementCodes?: string[];

  @ApiPropertyOptional({ description: '関係する画面の番号', type: [String] })
  @IsOptional() @IsArray() @IsString({ each: true })
  screenCodes?: string[];

  @ApiPropertyOptional({ description: '取り込み元の番号（取り込みファイルでは ref）', nullable: true, type: String })
  @IsOptional() @IsString()
  externalRef?: string | null;

  @ApiPropertyOptional({ description: '出どころ { title: 資料名, date: 日付, place: 箇所 }', nullable: true, type: Object })
  @IsOptional()
  source?: unknown;

  @ApiPropertyOptional({ enum: CONFIDENCES, description: 'CONFIRMED=確認済み / HYPOTHESIS=仮説 / UNCONFIRMED=要確認', nullable: true })
  @IsOptional() @IsIn(CONFIDENCES)
  confidence?: string | null;

  @ApiPropertyOptional({ description: '並び順（省略すると最後）' })
  @IsOptional() @IsInt()
  order?: number;
}

/** 作成。題名が無いときのエラーは InquiryService が出す（決まった日本語にするため）。 */
export class CreateInquiryDto extends UpdateInquiryDto {
  @ApiProperty({ description: '題名', required: true })
  title: string;
}

// ========== Controllers ==========

@ApiTags('確認事項・ご意見')
@ApiBearerAuth()
@ProjectScopedAccess()
@UseGuards(ProjectAccessGuard)
@Controller('projects/:projectId/inquiries')
export class InquiryController {
  constructor(private readonly inquiries: InquiryService) {}

  @Get()
  @ApiOperation({ summary: '確認事項・ご意見の一覧。種類・状態・相手・優先度・期限切れ・キーワードで絞れる' })
  @ApiParam({ name: 'projectId', description: 'プロジェクトID' })
  list(@Param('projectId') projectId: string, @Query() query: InquiryListQueryDto) {
    return this.inquiries.list(projectId, query);
  }

  @Post()
  @ApiOperation({ summary: '確認事項・ご意見を足す' })
  @ApiParam({ name: 'projectId', description: 'プロジェクトID' })
  create(@Param('projectId') projectId: string, @Body() dto: CreateInquiryDto) {
    return this.inquiries.create(projectId, dto);
  }
}

@ApiTags('確認事項・ご意見')
@ApiBearerAuth()
@Controller('inquiries')
export class InquiryByIdController {
  constructor(
    private readonly inquiries: InquiryService,
    private readonly projectAccess: ProjectAccessService,
  ) {}

  @Get(':id')
  @ApiOperation({ summary: '確認事項・ご意見 1 件' })
  async get(@CurrentUser() user: CurrentUserPayload, @Param('id') id: string) {
    const row = await this.inquiries.get(id);
    await this.projectAccess.assertPrincipalAccess(user, row.projectId, 'view');
    return row;
  }

  @Patch(':id')
  @ApiOperation({ summary: '確認事項・ご意見を直す（送った項目だけ変わる）' })
  async update(@CurrentUser() user: CurrentUserPayload, @Param('id') id: string, @Body() dto: UpdateInquiryDto) {
    await this.assertEdit(user, id);
    return this.inquiries.update(id, dto);
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: '確認事項・ご意見を消す（決定の記録は残る）' })
  async remove(@CurrentUser() user: CurrentUserPayload, @Param('id') id: string): Promise<void> {
    await this.assertEdit(user, id);
    await this.inquiries.remove(id);
  }

  // user.id だけでなく user 全体を渡す（API キーは、キー自身の範囲で判定するため）。
  private async assertEdit(user: CurrentUserPayload, id: string): Promise<void> {
    const { projectId } = await this.inquiries.get(id);
    await this.projectAccess.assertPrincipalAccess(user, projectId, 'edit');
  }
}
