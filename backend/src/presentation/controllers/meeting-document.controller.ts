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
  HttpException,
  NotFoundException,
  PayloadTooLargeException,
  Res,
  ServiceUnavailableException,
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
import { IsString, IsOptional, IsNumber, IsIn } from 'class-validator';
import { Prisma } from '@prisma/client';
import type { Response } from 'express';
import { PrismaService } from '../../infrastructure/persistence/prisma/prisma.service';
import { ProjectAccessService } from '../../infrastructure/services/project-access.service';
import { deleteAttachmentIfUnused, removeAttachmentFromDisk } from '../../infrastructure/services/attachment-cleanup';
import { DriveService } from '../../infrastructure/knowledge/drive.service';
import { FileExtractionService } from '../../infrastructure/knowledge/file-extraction.service';
import { classifyDriveFetchError } from '../../infrastructure/knowledge/lib/drive-error';
import {
  CurrentUser,
  CurrentUserPayload,
} from '../decorators/current-user.decorator';
import { ProjectScopedAccess } from '../decorators/project-scoped-access.decorator';
import { ProjectAccessGuard } from '../guards/project-access.guard';

const DOC_KINDS = ['INTERNAL', 'GOOGLE_DOC', 'FILE'] as const;
type DocKind = (typeof DOC_KINDS)[number];

// ========== DTOs ==========

class CreateMeetingDocumentDto {
  @ApiPropertyOptional({ description: '会議ID（このドキュメントが属する会議）' })
  @IsString()
  meetingId: string;

  @ApiPropertyOptional({ enum: DOC_KINDS })
  @IsOptional()
  @IsIn(DOC_KINDS)
  kind?: DocKind;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  title?: string;

  @ApiPropertyOptional({ nullable: true, description: 'GOOGLE_DOC の URL' })
  @IsOptional()
  @IsString()
  googleDocUrl?: string | null;

  @ApiPropertyOptional({ nullable: true, description: 'FILE のファイル（先にアップロードした添付のID）' })
  @IsOptional()
  @IsString()
  attachmentId?: string | null;

  @ApiPropertyOptional({ nullable: true, description: 'どの開催回の資料か（同じ会議の実会議ID）' })
  @IsOptional()
  @IsString()
  occurrenceId?: string | null;
}

class PatchMeetingDocumentDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  title?: string;

  @ApiPropertyOptional({ nullable: true, description: 'GOOGLE_DOC の URL' })
  @IsOptional()
  @IsString()
  googleDocUrl?: string | null;

  @ApiPropertyOptional({ description: '別の会議へ移動する場合の会議ID' })
  @IsOptional()
  @IsString()
  meetingId?: string;

  @ApiPropertyOptional({ nullable: true, description: 'どの開催回の資料か（同じ会議の実会議ID。null で外す）' })
  @IsOptional()
  @IsString()
  occurrenceId?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsNumber()
  order?: number;
}

// Google 側のタブ構成（googleTabsJson の中身。Docs のタブ / Sheets のシート）。
// id は Docs なら tabId（"t.xxx"）、Sheets なら gid（数値の文字列）。
type GoogleTabs = {
  kind: 'document' | 'spreadsheet' | 'other';
  tabs: { id: string; title: string; index: number; level: number }[];
};

/** Vercel の関数が返せる大きさ（約4.5MB）に収める */
const MAX_RESPONSE_BYTES = 4.4 * 1024 * 1024;

// ファイル本体（data）は読まない。
const DOC_INCLUDE = {
  attachment: { select: { id: true, filename: true, mimeType: true, size: true, url: true } },
} satisfies Prisma.MeetingDocumentInclude;

type DocRow = {
  id: string;
  projectId: string;
  meetingId: string;
  occurrenceId?: string | null;
  attachment?: { id: string; filename: string; mimeType: string; size: number | null; url: string } | null;
  kind: string;
  title: string;
  googleDocUrl: string | null;
  fetchedContent: string | null;
  fetchedTitle: string | null;
  fetchedMime: string | null;
  fetchedAt: Date | null;
  googleTabsJson: Prisma.JsonValue | null;
  googleTabsAt: Date | null;
  order: number;
  createdAt: Date;
  updatedAt: Date;
};

// includeContent=false（一覧）では巨大になりうる fetchedContent 本文は返さず、
// 取得済みかどうか（fetched* メタ）だけ返す。単体取得/取り込み時のみ本文を含める。
function docToResponse(d: DocRow, includeContent = false) {
  return {
    id: d.id,
    projectId: d.projectId,
    meetingId: d.meetingId,
    occurrenceId: d.occurrenceId ?? null,
    kind: d.kind,
    title: d.title,
    googleDocUrl: d.googleDocUrl,
    file: d.attachment
      ? {
          attachmentId: d.attachment.id,
          filename: d.attachment.filename,
          mimeType: d.attachment.mimeType,
          size: d.attachment.size,
          url: d.attachment.url,
        }
      : null,
    order: d.order,
    // Liveblocks のルームID（INTERNAL の本文はこのルームの Yjs が真実源）。
    roomId: `meetingdoc:${d.id}`,
    // 取得済みGoogle本文のメタ（一覧でも「取り込み済み」表示に使う）。
    hasFetchedContent: !!d.fetchedContent,
    fetchedTitle: d.fetchedTitle,
    fetchedMime: d.fetchedMime,
    fetchedAt: d.fetchedAt ? d.fetchedAt.toISOString() : null,
    // Google 側のタブ構成キャッシュ（サイドメニューの第3階層表示に使う。一覧でも返す）。
    googleTabs: (d.googleTabsJson as GoogleTabs | null) ?? null,
    googleTabsAt: d.googleTabsAt ? d.googleTabsAt.toISOString() : null,
    ...(includeContent ? { fetchedContent: d.fetchedContent } : {}),
    createdAt: d.createdAt.toISOString(),
    updatedAt: d.updatedAt.toISOString(),
  };
}

// Google ドキュメント/シート/スライド/Drive の共有URLから Drive ファイルIDを抽出。
function parseDriveFileId(url: string): string | null {
  const byPath = url.match(/\/d\/([A-Za-z0-9_-]+)/);
  if (byPath) return byPath[1];
  const byQuery = url.match(/[?&]id=([A-Za-z0-9_-]+)/);
  if (byQuery) return byQuery[1];
  return null;
}

// URL からタブを持ちうる Google ファイル種別を判定（スライド/Drive ファイル等は 'other'）。
function googleDocTypeOf(url: string): GoogleTabs['kind'] {
  if (/docs\.google\.com\/document\//.test(url)) return 'document';
  if (/docs\.google\.com\/spreadsheets\//.test(url)) return 'spreadsheet';
  return 'other';
}

/** 開催回が、資料と同じプロジェクト・同じ会議のものか確かめる。 */
async function assertOccurrenceInMeeting(
  prisma: PrismaService,
  projectId: string,
  meetingId: string,
  occurrenceId: string,
): Promise<void> {
  const row = await prisma.meetingOccurrence.findFirst({
    where: { id: occurrenceId, projectId, meetingId },
    select: { id: true },
  });
  if (!row) throw new BadRequestException('開催回が見つからないか、この会議の開催回ではありません');
}

// ========================================================================
// プロジェクト配下ルート（一覧 / 新規作成）
// ========================================================================
@ApiTags('ミーティングドキュメント')
@ApiBearerAuth()
@ProjectScopedAccess()
@UseGuards(ProjectAccessGuard)
@Controller('projects/:projectId/meeting-documents')
export class MeetingDocumentController {
  constructor(private readonly prisma: PrismaService) {}

  @Get()
  @ApiQuery({ name: 'meetingId', required: false })
  @ApiOperation({ summary: 'ミーティングドキュメント一覧（会議別フィルタ可）' })
  @ApiParam({ name: 'projectId', description: 'プロジェクトID' })
  async list(
    @Param('projectId') projectId: string,
    @Query('meetingId') meetingId?: string,
  ) {
    const where: Prisma.MeetingDocumentWhereInput = { projectId };
    if (meetingId) where.meetingId = meetingId;
    const docs = await this.prisma.meetingDocument.findMany({
      where,
      orderBy: [{ order: 'asc' }, { createdAt: 'asc' }],
      include: DOC_INCLUDE,
    });
    return docs.map((d) => docToResponse(d as DocRow));
  }

  @Post()
  @ApiOperation({ summary: 'ミーティングドキュメントを新規作成' })
  @ApiParam({ name: 'projectId', description: 'プロジェクトID' })
  async create(
    @Param('projectId') projectId: string,
    @Body() dto: CreateMeetingDocumentDto,
  ) {
    // 会議が同一プロジェクトに属することを検証（クロステナント/誤紐付け防止）。
    await this.assertMeetingInProject(dto.meetingId, projectId);
    const occurrenceId = dto.occurrenceId || null;
    if (occurrenceId) {
      await assertOccurrenceInMeeting(this.prisma, projectId, dto.meetingId, occurrenceId);
    }
    const kind = dto.kind ?? 'INTERNAL';
    if (kind !== 'FILE' && dto.attachmentId) {
      throw new BadRequestException('ファイル（attachmentId）は、種類が FILE の資料でだけ指定できます');
    }
    const file = kind === 'FILE' ? await this.loadFile(projectId, dto.attachmentId) : null;
    const doc = await this.prisma.meetingDocument.create({
      data: {
        projectId,
        meetingId: dto.meetingId,
        occurrenceId,
        kind,
        title: file ? dto.title?.trim() || file.displayName || file.filename : (dto.title ?? ''),
        googleDocUrl: file ? null : (dto.googleDocUrl ?? null),
        attachmentId: file?.id ?? null,
      },
      include: DOC_INCLUDE,
    });
    return docToResponse(doc);
  }

  private async loadFile(projectId: string, attachmentId: string | null | undefined) {
    if (!attachmentId) {
      throw new BadRequestException('資料にするファイルを指定してください（attachmentId）');
    }
    const file = await this.prisma.attachment.findFirst({
      where: { id: attachmentId, projectId },
      select: { id: true, filename: true, displayName: true, folder: true, url: true, blobUrl: true },
    });
    if (!file) throw new BadRequestException('ファイルが見つからないか、別プロジェクトのファイルです');
    // チャットから取り込んだ原本は配信しない（attachment.controller の serveFile）ので、資料にしても開けない
    if (file.folder === 'LINE・Slack' || [file.url, file.blobUrl].some((u) => u?.startsWith('private-blob:'))) {
      throw new BadRequestException(
        'チャットから取り込んだファイルは、そのままでは会議の資料にできません。一度保存してから、アップロードし直してください',
      );
    }
    return file;
  }

  private async assertMeetingInProject(meetingId: string, projectId: string) {
    const m = await this.prisma.meeting.findFirst({
      where: { id: meetingId, projectId },
      select: { id: true },
    });
    if (!m) throw new BadRequestException('会議が見つからないか、別プロジェクトです');
  }
}

// ========================================================================
// 単一ドキュメントルート（:id）。doc→projectId をロードして明示認可。
// ========================================================================
@ApiTags('ミーティングドキュメント')
@ApiBearerAuth()
@Controller('meeting-documents')
export class MeetingDocumentByIdController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly projectAccess: ProjectAccessService,
    private readonly drive: DriveService,
    private readonly fileExtraction: FileExtractionService,
  ) {}

  @Get(':id')
  @ApiOperation({ summary: 'ミーティングドキュメント取得' })
  @ApiParam({ name: 'id', description: 'ドキュメントID' })
  async get(
    @CurrentUser() user: CurrentUserPayload,
    @Param('id') id: string,
  ) {
    await this.assertDocAccess(id, user, 'view');
    const doc = await this.prisma.meetingDocument.findUnique({ where: { id }, include: DOC_INCLUDE });
    if (!doc) throw new NotFoundException('ドキュメントが見つかりません');
    return docToResponse(doc, true);
  }

  @Get(':id/google-file')
  @ApiOperation({
    summary: 'GOOGLE_DOC の中身を Office の形（docx / xlsx / pptx）で返す。画面での表示用（保存はしない）',
  })
  @ApiParam({ name: 'id', description: 'ドキュメントID' })
  async googleFile(@CurrentUser() user: CurrentUserPayload, @Param('id') id: string, @Res() res: Response) {
    const { projectId, googleDocUrl } = await this.assertDocAccess(id, user, 'view');
    const file = await this.downloadGoogle(projectId, googleDocUrl);
    if (file.bytes.length > MAX_RESPONSE_BYTES) {
      throw new PayloadTooLargeException('ファイルが大きいため、ここには表示できません。「Google で開く」を押してください');
    }
    res.setHeader('Content-Type', file.mimeType);
    res.setHeader('Content-Disposition', `inline; filename="${encodeURIComponent(file.filename)}"`);
    res.setHeader('Cache-Control', 'private, no-store');
    res.send(file.bytes);
  }

  @Post(':id/fetch')
  @ApiOperation({
    summary: 'GOOGLE_DOC の本文を Drive 連携経由で取得し DB に保存（要プロジェクトの Drive 連携、またはサービスアカウントの招待）',
  })
  @ApiParam({ name: 'id', description: 'ドキュメントID' })
  async fetch(
    @CurrentUser() user: CurrentUserPayload,
    @Param('id') id: string,
  ) {
    const { projectId, googleDocUrl } = await this.assertDocAccess(id, user, 'edit');
    const download = await this.downloadGoogle(projectId, googleDocUrl);
    const kind = this.fileExtraction.classify(download.mimeType, download.filename);
    const extracted = await this.fileExtraction.extractText(kind, download.bytes);
    const text =
      typeof extracted.text === 'string' && extracted.text.trim() !== ''
        ? extracted.text
        : null;
    if (text === null) {
      // 画像/PDF や未対応形式は本文抽出できない（メタだけ更新して理由を返す）。
      throw new BadRequestException(
        'この形式のファイルからは本文テキストを抽出できませんでした（画像/PDF/未対応形式）。',
      );
    }

    const updated = await this.prisma.meetingDocument.update({
      where: { id },
      data: {
        fetchedContent: text,
        fetchedTitle: download.filename,
        fetchedMime: download.mimeType,
        fetchedAt: new Date(),
      },
      include: DOC_INCLUDE,
    });
    return docToResponse(updated as DocRow, true);
  }

  @Post(':id/google-tabs')
  @ApiOperation({
    summary:
      'GOOGLE_DOC のタブ構成（Docsのタブ / Sheetsのシート）を Google から再取得してキャッシュ（要プロジェクトの Drive 連携、またはサービスアカウントの招待）',
  })
  @ApiParam({ name: 'id', description: 'ドキュメントID' })
  async refreshGoogleTabs(
    @CurrentUser() user: CurrentUserPayload,
    @Param('id') id: string,
  ) {
    // タブ構成は閲覧側のキャッシュなので view 権限で更新可（閲覧のみのユーザーにもタブを出す）。
    const { projectId } = await this.assertDocAccess(id, user, 'view');
    const doc = await this.prisma.meetingDocument.findUnique({ where: { id } });
    if (!doc) throw new NotFoundException('ドキュメントが見つかりません');
    if (doc.kind !== 'GOOGLE_DOC' || !doc.googleDocUrl) {
      throw new BadRequestException('GOOGLE_DOC のドキュメントのみタブ構成を取得できます');
    }
    const fileId = parseDriveFileId(doc.googleDocUrl);
    if (!fileId) {
      throw new BadRequestException('URL から Google ファイルIDを特定できませんでした');
    }

    const type = googleDocTypeOf(doc.googleDocUrl);
    let tabs: GoogleTabs['tabs'] = [];
    if (type !== 'other') {
      try {
        tabs =
          type === 'document'
            ? await this.drive.listDocumentTabs(projectId, fileId, { serviceAccount: 'ANY' })
            : await this.drive.listSpreadsheetSheets(projectId, fileId, { serviceAccount: 'ANY' });
      } catch (e) {
        throw await this.driveFailure(projectId, e);
      }
    }
    // スライド/Drive ファイル等（other）もタブ0件として保存し、サイドバーが再取得を繰り返さないようにする。
    const googleTabs: GoogleTabs = { kind: type, tabs };
    const updated = await this.prisma.meetingDocument.update({
      where: { id },
      data: {
        googleTabsJson: googleTabs as unknown as Prisma.InputJsonValue,
        googleTabsAt: new Date(),
      },
      include: DOC_INCLUDE,
    });
    return docToResponse(updated as DocRow);
  }

  @Patch(':id')
  @ApiOperation({ summary: 'ドキュメント更新（title/googleDocUrl/meetingId/occurrenceId/order）' })
  @ApiParam({ name: 'id', description: 'ドキュメントID' })
  async patch(
    @CurrentUser() user: CurrentUserPayload,
    @Param('id') id: string,
    @Body() dto: PatchMeetingDocumentDto,
  ) {
    const doc = await this.assertDocAccess(id, user, 'edit');
    const data: Prisma.MeetingDocumentUncheckedUpdateInput = {};
    if (dto.title !== undefined) data.title = dto.title;
    if (dto.googleDocUrl !== undefined) {
      data.googleDocUrl = dto.googleDocUrl;
      if (dto.googleDocUrl !== doc.googleDocUrl) {
        // URL が変わると、旧ファイルから取り込んだ本文とタブ構成は無効。
        // 残すと検索や AI が、新しい URL の内容として旧ファイルの本文を読んでしまう。
        data.fetchedContent = null;
        data.fetchedTitle = null;
        data.fetchedMime = null;
        data.fetchedAt = null;
        data.googleTabsJson = Prisma.DbNull;
        data.googleTabsAt = null;
      }
    }
    if (dto.order !== undefined) data.order = dto.order;
    if (dto.meetingId !== undefined) {
      // 移動先の会議も同一プロジェクトであること。
      const m = await this.prisma.meeting.findFirst({
        where: { id: dto.meetingId, projectId: doc.projectId },
        select: { id: true },
      });
      if (!m) throw new BadRequestException('会議が見つからないか、別プロジェクトです');
      data.meetingId = dto.meetingId;
    }
    if (dto.occurrenceId) {
      await assertOccurrenceInMeeting(this.prisma, doc.projectId, dto.meetingId ?? doc.meetingId, dto.occurrenceId);
      data.occurrenceId = dto.occurrenceId;
    } else if (dto.occurrenceId !== undefined || (dto.meetingId && dto.meetingId !== doc.meetingId)) {
      // 会議を移すと、前の会議の開催回とは合わなくなる
      data.occurrenceId = null;
    }
    const updated = await this.prisma.meetingDocument.update({
      where: { id },
      data,
      include: DOC_INCLUDE,
    });
    return docToResponse(updated);
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'ドキュメント削除（ファイルの資料は、ほかで使っていなければファイルも消す）' })
  @ApiParam({ name: 'id', description: 'ドキュメントID' })
  async remove(
    @CurrentUser() user: CurrentUserPayload,
    @Param('id') id: string,
  ) {
    const { attachmentId } = await this.assertDocAccess(id, user, 'edit');
    const removed = await this.prisma.$transaction(async (tx) => {
      await tx.meetingDocument.delete({ where: { id } });
      return attachmentId ? deleteAttachmentIfUnused(tx, attachmentId) : null;
    });
    if (removed) removeAttachmentFromDisk(removed);
  }

  /** Google ネイティブ形式（ドキュメント・シート・スライド）は、Office の形（docx / xlsx / pptx）で受け取る。 */
  private async downloadGoogle(projectId: string, url: string | null) {
    if (!url) throw new BadRequestException('Google の資料（GOOGLE_DOC）だけが中身を取得できます');
    const fileId = parseDriveFileId(url);
    if (!fileId) throw new BadRequestException('URL から Google ファイルIDを特定できませんでした');
    try {
      return await this.drive.downloadFile(projectId, fileId, { serviceAccount: 'ANY' });
    } catch (e) {
      // 生エラーを握りつぶさず、原因（未連携 / 未構成 / 共有漏れ）を具体化して返す。
      throw await this.driveFailure(projectId, e);
    }
  }

  /** Google から読めなかった理由（未連携 / 未構成 / 共有漏れ）と、次にすることを利用者向けに返す。 */
  private async driveFailure(projectId: string, error: unknown): Promise<HttpException> {
    const accounts = await this.drive.shareAccounts(projectId);
    const info = classifyDriveFetchError(
      error instanceof Error ? error.message : String(error),
      accounts.map((account) => account.email),
    );
    return info.kind === 'unconfigured' || info.kind === 'api_disabled'
      ? new ServiceUnavailableException(info.userMessage)
      : new BadRequestException(info.userMessage);
  }

  /** doc をロードして projectId を求め、明示的に認可する。 */
  private async assertDocAccess(
    id: string,
    principal: CurrentUserPayload,
    required: 'view' | 'edit',
  ): Promise<{ projectId: string; meetingId: string; googleDocUrl: string | null; attachmentId: string | null }> {
    const doc = await this.prisma.meetingDocument.findUnique({
      where: { id },
      select: { projectId: true, meetingId: true, googleDocUrl: true, attachmentId: true },
    });
    if (!doc) throw new NotFoundException('ドキュメントが見つかりません');
    await this.projectAccess.assertPrincipalAccess(principal, doc.projectId, required);
    return doc;
  }
}
