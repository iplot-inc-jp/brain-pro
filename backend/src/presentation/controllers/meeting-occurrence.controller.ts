import {
  Controller,
  Get,
  Post,
  Patch,
  Delete,
  Body,
  Param,
  Query,
  HttpCode,
  HttpStatus,
  BadRequestException,
  NotFoundException,
  UseGuards,
} from '@nestjs/common';
import {
  ApiTags,
  ApiOperation,
  ApiBearerAuth,
  ApiParam,
  ApiPropertyOptional,
  ApiQuery,
} from '@nestjs/swagger';
import { IsString, IsOptional, IsNumber, IsDateString, MaxLength } from 'class-validator';
import { Prisma } from '@prisma/client';
import { jstDayStart } from '../../domain';
import { PrismaService } from '../../infrastructure/persistence/prisma/prisma.service';
import { ProjectAccessService } from '../../infrastructure/services/project-access.service';
import { CurrentUser, CurrentUserPayload } from '../decorators/current-user.decorator';
import { ProjectScopedAccess } from '../decorators/project-scoped-access.decorator';
import { ProjectAccessGuard } from '../guards/project-access.guard';

// 実会議（MeetingOccurrence）= 会議帯(Meeting)の「1回分の開催実体」。議事録・決定事項・
// ネクストアクションを持つ。会議帯に紐づく（meetingId）のが基本だが、単発/例外会議は meetingId 省略で作れる。
// API は Swagger（@ApiTags）に載るので ipro-agent の brainpro_list_capabilities から発見・利用できる。
// 画面（frontend）からの手動追加もこの API を使う。

// ========== DTO ==========
const TRANSCRIPT = '話したことの全文（文字起こし）';
const MAX_TRANSCRIPT = 1_000_000;

class CreateMeetingOccurrenceDto {
  @ApiPropertyOptional({ description: '会議名/タイトル' })
  @IsString()
  title: string;

  @ApiPropertyOptional({ description: '紐づく会議帯(Meeting)ID。省略＝単発/例外会議' })
  @IsOptional()
  @IsString()
  meetingId?: string;

  @ApiPropertyOptional({ description: '開催日時(ISO8601)' })
  @IsOptional()
  @IsDateString()
  heldAt?: string;

  @ApiPropertyOptional({ description: '出席者' })
  @IsOptional()
  @IsString()
  attendees?: string;

  @ApiPropertyOptional() @IsOptional() @IsString() agenda?: string;
  @ApiPropertyOptional({ description: '議事録本文' }) @IsOptional() @IsString() minutes?: string;
  @ApiPropertyOptional({ description: TRANSCRIPT }) @IsOptional() @IsString() @MaxLength(MAX_TRANSCRIPT) transcript?: string | null;
  @ApiPropertyOptional({ description: '決定事項' }) @IsOptional() @IsString() decisions?: string;
  @ApiPropertyOptional({ description: 'ネクストアクション（生テキスト）' }) @IsOptional() @IsString() nextActions?: string;
  @ApiPropertyOptional({ description: '出典（例: ipro-db:recording:42）' }) @IsOptional() @IsString() source?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() sourceRef?: string;
}

class PatchMeetingOccurrenceDto {
  @ApiPropertyOptional() @IsOptional() @IsString() title?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() meetingId?: string | null;
  @ApiPropertyOptional() @IsOptional() @IsDateString() heldAt?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() attendees?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() agenda?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() minutes?: string;
  @ApiPropertyOptional({ description: `${TRANSCRIPT}。空にすると消える` }) @IsOptional() @IsString() @MaxLength(MAX_TRANSCRIPT) transcript?: string | null;
  @ApiPropertyOptional() @IsOptional() @IsString() decisions?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() nextActions?: string;
  @ApiPropertyOptional() @IsOptional() @IsNumber() order?: number;
}

type OccRow = {
  id: string;
  projectId: string;
  meetingId: string | null;
  title: string;
  heldAt: Date | null;
  attendees: string | null;
  agenda: string | null;
  minutes: string | null;
  decisions: string | null;
  nextActions: string | null;
  transcript?: string | null;
  source: string | null;
  sourceRef: string | null;
  order: number;
  createdAt: Date;
  updatedAt: Date;
};

// 検索の from/to をゆるく解釈（日付 or ISO8601）。不正・空は条件を付けない。
// 日付だけのときは日本時間の 1 日として扱う（from はその日の 0 時から、to は翌日 0 時の手前まで）。
function heldAtRange(from?: string, to?: string): Prisma.DateTimeNullableFilter | undefined {
  const at = (raw: string) => {
    const d = new Date(raw);
    return raw === '' || Number.isNaN(d.getTime()) ? undefined : d;
  };
  const f = (from ?? '').trim();
  const t = (to ?? '').trim();
  const gte = jstDayStart(f) ?? at(f);
  const lt = jstDayStart(t, 1);
  const lte = lt ? undefined : at(t);
  if (!gte && !lt && !lte) return undefined;
  return { ...(gte ? { gte } : {}), ...(lt ? { lt } : {}), ...(lte ? { lte } : {}) };
}

/** 全文以外の列。全文は長いので、一覧では読まない。 */
const LIST_COLUMNS = {
  id: true, projectId: true, meetingId: true, title: true, heldAt: true, attendees: true, agenda: true, minutes: true,
  decisions: true, nextActions: true, source: true, sourceRef: true, order: true, createdAt: true, updatedAt: true,
} satisfies Prisma.MeetingOccurrenceSelect;

/** 空白だけの全文は、入っていないものとして扱う。 */
const transcriptOf = (text: string | null | undefined) => (text?.trim() ? text : null);

function toResponse(o: OccRow, hasTranscript = !!o.transcript) {
  return {
    id: o.id,
    projectId: o.projectId,
    meetingId: o.meetingId,
    title: o.title,
    heldAt: o.heldAt ? o.heldAt.toISOString() : null,
    attendees: o.attendees,
    agenda: o.agenda,
    minutes: o.minutes,
    decisions: o.decisions,
    nextActions: o.nextActions,
    hasTranscript,
    source: o.source,
    sourceRef: o.sourceRef,
    order: o.order,
    createdAt: o.createdAt.toISOString(),
    updatedAt: o.updatedAt.toISOString(),
  };
}

// ========================================================================
// プロジェクト配下（一覧 / 新規作成）
// ========================================================================
@ApiTags('実会議（議事録）')
@ApiBearerAuth()
@ProjectScopedAccess()
@UseGuards(ProjectAccessGuard)
@Controller('projects/:projectId/meeting-occurrences')
export class MeetingOccurrenceController {
  constructor(private readonly prisma: PrismaService) {}

  @Get()
  @ApiQuery({ name: 'meetingId', required: false })
  @ApiQuery({ name: 'q', required: false })
  @ApiQuery({ name: 'from', required: false })
  @ApiQuery({ name: 'to', required: false })
  @ApiOperation({
    summary: '実会議（議事録）一覧・検索。全文は含まない（hasTranscript で有無が分かる）。会議帯ID / キーワード q / 開催日 from,to で絞り込み',
  })
  @ApiParam({ name: 'projectId', description: 'プロジェクトID' })
  async list(
    @Param('projectId') projectId: string,
    @Query('meetingId') meetingId?: string,
    @Query('q') q?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
  ) {
    const where: Prisma.MeetingOccurrenceWhereInput = { projectId };
    if (meetingId) where.meetingId = meetingId;

    // キーワードは題名・議事録・全文・決定・ネクストアクション・出席者・アジェンダを横断（大小無視）。
    const term = (q ?? '').trim();
    if (term) {
      const like = { contains: term, mode: 'insensitive' as const };
      where.OR = [
        { title: like },
        { minutes: like },
        { decisions: like },
        { nextActions: like },
        { attendees: like },
        { agenda: like },
        { transcript: like },
      ];
    }

    // 開催日レンジ（heldAt）。from/to は日付 or ISO8601。不正値は無視して壊さない。
    const heldAt = heldAtRange(from, to);
    if (heldAt) where.heldAt = heldAt;

    const withTranscript = await this.prisma.meetingOccurrence.findMany({
      where: { projectId, transcript: { not: null } },
      select: { id: true },
    });
    const rows = await this.prisma.meetingOccurrence.findMany({
      where,
      select: LIST_COLUMNS,
      // 新しい会議を上に、開催日の無いものは後ろに。同じ日の会議も、直したあとで並びが変わらないようにする
      orderBy: [{ heldAt: { sort: 'desc', nulls: 'last' } }, { createdAt: 'desc' }, { id: 'asc' }],
    });
    const full = new Set(withTranscript.map((o) => o.id));
    return rows.map((r) => toResponse(r, full.has(r.id)));
  }

  @Post()
  @ApiOperation({ summary: '実会議（議事録）を作成。meetingId 省略で単発/例外会議' })
  @ApiParam({ name: 'projectId', description: 'プロジェクトID' })
  async create(@Param('projectId') projectId: string, @Body() dto: CreateMeetingOccurrenceDto) {
    if (!dto.title?.trim()) throw new BadRequestException('title は必須です');
    // 会議帯を指定するなら同一プロジェクトのものか検証（誤紐付け/クロステナント防止）。
    if (dto.meetingId) await this.assertMeetingInProject(dto.meetingId, projectId);
    const row = await this.prisma.meetingOccurrence.create({
      data: {
        projectId,
        meetingId: dto.meetingId ?? null,
        title: dto.title.trim(),
        heldAt: dto.heldAt ? new Date(dto.heldAt) : null,
        attendees: dto.attendees ?? null,
        agenda: dto.agenda ?? null,
        minutes: dto.minutes ?? null,
        transcript: transcriptOf(dto.transcript),
        decisions: dto.decisions ?? null,
        nextActions: dto.nextActions ?? null,
        source: dto.source ?? null,
        sourceRef: dto.sourceRef ?? null,
      },
    });
    return toResponse(row as OccRow);
  }

  private async assertMeetingInProject(meetingId: string, projectId: string) {
    const m = await this.prisma.meeting.findFirst({ where: { id: meetingId, projectId }, select: { id: true } });
    if (!m) throw new BadRequestException('会議帯が見つからないか、別プロジェクトです');
  }
}

// ========================================================================
// 単一（:id）。occ→projectId をロードして明示認可。
// ========================================================================
@ApiTags('実会議（議事録）')
@ApiBearerAuth()
@Controller('meeting-occurrences')
export class MeetingOccurrenceByIdController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly projectAccess: ProjectAccessService,
  ) {}

  @Get(':id')
  @ApiOperation({ summary: '実会議（議事録）1件。全文（transcript）つき' })
  async get(@CurrentUser() user: CurrentUserPayload, @Param('id') id: string) {
    await this.assertAccess(id, user, 'view');
    const row = await this.load(id);
    return { ...toResponse(row), transcript: row.transcript ?? null };
  }

  @Patch(':id')
  @ApiOperation({ summary: '実会議（議事録）を更新' })
  async patch(@CurrentUser() user: CurrentUserPayload, @Param('id') id: string, @Body() dto: PatchMeetingOccurrenceDto) {
    const { projectId } = await this.assertAccess(id, user, 'edit');
    if (dto.meetingId) await this.assertMeetingInProject(dto.meetingId, projectId);
    const update = this.prisma.meetingOccurrence.update({
      where: { id },
      data: {
        ...(dto.title !== undefined ? { title: dto.title } : {}),
        ...(dto.meetingId !== undefined ? { meetingId: dto.meetingId || null } : {}),
        ...(dto.heldAt !== undefined ? { heldAt: dto.heldAt ? new Date(dto.heldAt) : null } : {}),
        ...(dto.attendees !== undefined ? { attendees: dto.attendees } : {}),
        ...(dto.agenda !== undefined ? { agenda: dto.agenda } : {}),
        ...(dto.minutes !== undefined ? { minutes: dto.minutes } : {}),
        ...(dto.transcript !== undefined ? { transcript: transcriptOf(dto.transcript) } : {}),
        ...(dto.decisions !== undefined ? { decisions: dto.decisions } : {}),
        ...(dto.nextActions !== undefined ? { nextActions: dto.nextActions } : {}),
        ...(dto.order !== undefined ? { order: dto.order } : {}),
      },
    });
    if (dto.meetingId === undefined) return toResponse((await update) as OccRow);
    // この回の資料は同じ会議のものでなければならないので、会議を変えたら一緒に移す（会議から外したら回との紐づけを外す）
    const [row] = await this.prisma.$transaction([
      update,
      this.prisma.meetingDocument.updateMany({
        where: { occurrenceId: id },
        data: dto.meetingId ? { meetingId: dto.meetingId } : { occurrenceId: null },
      }),
    ]);
    return toResponse(row as OccRow);
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: '実会議（議事録）を削除' })
  async remove(@CurrentUser() user: CurrentUserPayload, @Param('id') id: string) {
    await this.assertAccess(id, user, 'edit');
    await this.prisma.meetingOccurrence.delete({ where: { id } });
  }

  private async load(id: string): Promise<OccRow> {
    const row = await this.prisma.meetingOccurrence.findUnique({ where: { id } });
    if (!row) throw new NotFoundException('実会議が見つかりません');
    return row as OccRow;
  }

  // 実会議→projectId をロードしてプロジェクトアクセスを明示検証（by-id ルートの認可）。
  // ★ principal 全体（＝APIキーのスコープを含む）で判定する assertPrincipalAccess を使うこと。
  //   user.id だけ渡すと、APIキー時に発行者(会社管理者)の会員権限で通り、キーのプロジェクトスコープが
  //   効かない（別プロジェクトの議事録を read/edit/DELETE できてしまう）。
  private async assertAccess(
    id: string,
    principal: CurrentUserPayload,
    required: 'view' | 'edit',
  ): Promise<{ projectId: string }> {
    const row = await this.prisma.meetingOccurrence.findUnique({ where: { id }, select: { projectId: true } });
    if (!row) throw new NotFoundException('実会議が見つかりません');
    await this.projectAccess.assertPrincipalAccess(principal, row.projectId, required);
    return row;
  }

  private async assertMeetingInProject(meetingId: string, projectId: string) {
    const m = await this.prisma.meeting.findFirst({ where: { id: meetingId, projectId }, select: { id: true } });
    if (!m) throw new BadRequestException('会議帯が見つからないか、別プロジェクトです');
  }
}
