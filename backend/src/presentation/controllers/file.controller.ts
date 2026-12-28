import { Controller, Get, HttpCode, HttpStatus, Param, Post, Query, Req, Res } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import type { Request, Response } from 'express';
import { EntityNotFoundError, ForbiddenError } from '../../domain';
import { PrismaService } from '../../infrastructure/persistence/prisma/prisma.service';
import { attachmentDiskPath } from '../../infrastructure/services/attachment-cleanup';
import { FileDeliveryService, type DeliverableFile } from '../../infrastructure/services/file-delivery.service';
import { FileTicketService } from '../../infrastructure/services/file-ticket.service';
import { ProjectAccessService } from '../../infrastructure/services/project-access.service';
import { CurrentUser, type CurrentUserPayload } from '../decorators/current-user.decorator';
import { FileTicketAccess } from '../decorators/file-ticket-access.decorator';
import { assertInteractiveLogin } from '../guards/interactive-login';

/**
 * 保管したファイルの受け渡し口。
 *
 * ログイン（または API キー、短命の券 `?t=`）で人を確かめ、そのプロジェクトを見られるときだけ中身を返す。
 * 見られないものと無いものは、同じ 404 にする（あるかどうかも知らせない）。
 */
@ApiTags('ファイルの受け渡し')
@ApiBearerAuth()
@ApiQuery({ name: 'download', required: false, description: '1 を付けると、開かずに保存になる' })
@FileTicketAccess()
@Controller()
export class FileController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly projectAccess: ProjectAccessService,
    private readonly delivery: FileDeliveryService,
    private readonly tickets: FileTicketService,
  ) {}

  @Post('auth/file-ticket')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: '画像・リンクでファイルを開くための短命の券を発行（画面ログインのみ。URL に ?t= で付ける）' })
  ticket(@CurrentUser() user: CurrentUserPayload): { ticket: string; expiresIn: number } {
    // 券には「だれか」しか入らない。範囲を絞った API キー・トークンから広い券を作れないようにする
    assertInteractiveLogin(user);
    return this.tickets.issue(user.id);
  }

  @Get('attachments/:id/file')
  @ApiOperation({ summary: '添付ファイルの実体' })
  async attachment(
    @CurrentUser() user: CurrentUserPayload,
    @Param('id') id: string,
    @Req() req: Request,
    @Res() res: Response,
    @Query('download') download?: string,
  ): Promise<void> {
    const row = await this.prisma.attachment.findUnique({
      where: { id },
      select: { projectId: true, filename: true, mimeType: true, folder: true, url: true, blobUrl: true },
    });
    // チャットから取り込んだ原本は、専用の口（external-materials の download-url）からだけ渡す
    const sealed =
      row?.folder === 'LINE・Slack' || [row?.url, row?.blobUrl].some((ref) => ref?.startsWith('private-blob:'));
    await this.assertViewable(user, 'Attachment', id, sealed ? null : row);

    // 本体は DB → 保管庫 → 以前のディスクの順に探す
    const body = await this.prisma.attachment.findUnique({ where: { id }, select: { data: true } });
    await this.send(req, res, 'Attachment', download, {
      id,
      filename: row!.filename,
      mimeType: row!.mimeType,
      data: body?.data,
      ref: row!.blobUrl ?? attachmentDiskPath({ id, filename: row!.filename }),
    });
  }

  @Get('screen-images/:id/file')
  @ApiOperation({ summary: '画面一覧の画像の実体' })
  async screenImage(
    @CurrentUser() user: CurrentUserPayload,
    @Param('id') id: string,
    @Req() req: Request,
    @Res() res: Response,
    @Query('download') download?: string,
  ): Promise<void> {
    const row = await this.prisma.screenImage.findUnique({
      where: { id },
      select: { projectId: true, filename: true, mimeType: true, blobUrl: true },
    });
    await this.assertViewable(user, 'ScreenImage', id, row);
    await this.send(req, res, 'ScreenImage', download, { id, ...row!, ref: row!.blobUrl });
  }

  @Get('page-screenshots/:id/file')
  @ApiOperation({ summary: 'ページ別スクリーンショットの画像の実体' })
  async pageScreenshot(
    @CurrentUser() user: CurrentUserPayload,
    @Param('id') id: string,
    @Req() req: Request,
    @Res() res: Response,
    @Query('download') download?: string,
  ): Promise<void> {
    const row = await this.prisma.pageScreenshot.findUnique({
      where: { id },
      select: { projectId: true, caption: true, slug: true, filePath: true, mimeType: true, blobUrl: true },
    });
    await this.assertViewable(user, 'PageScreenshot', id, row);
    const filename = row!.filePath?.split('/').pop() || row!.caption || row!.slug;
    await this.send(req, res, 'PageScreenshot', download, { id, filename, mimeType: row!.mimeType, ref: row!.blobUrl });
  }

  @Get('knowledge-documents/:id/file')
  @ApiOperation({ summary: 'ナレッジ文書の元のファイル' })
  async knowledgeDocument(
    @CurrentUser() user: CurrentUserPayload,
    @Param('id') id: string,
    @Req() req: Request,
    @Res() res: Response,
    @Query('download') download?: string,
  ): Promise<void> {
    const row = await this.prisma.knowledgeDocument.findUnique({
      where: { id },
      select: { projectId: true, title: true, mimeType: true, blobUrl: true, ingestionFileId: true },
    });
    await this.assertViewable(user, 'KnowledgeDocument', id, row);
    const source = row!.ingestionFileId
      ? await this.prisma.ingestionFile.findUnique({ where: { id: row!.ingestionFileId }, select: { filename: true } })
      : null;
    const filename = source?.filename ?? row!.title;
    await this.send(req, res, 'KnowledgeDocument', download, { id, filename, mimeType: row!.mimeType, ref: row!.blobUrl });
  }

  @Get('ingestion-files/:id/file')
  @ApiOperation({ summary: '取り込んだ原本' })
  async ingestionFile(
    @CurrentUser() user: CurrentUserPayload,
    @Param('id') id: string,
    @Req() req: Request,
    @Res() res: Response,
    @Query('download') download?: string,
  ): Promise<void> {
    const row = await this.prisma.ingestionFile.findUnique({
      where: { id },
      select: { projectId: true, filename: true, mimeType: true, blobUrl: true },
    });
    await this.assertViewable(user, 'IngestionFile', id, row);
    await this.send(req, res, 'IngestionFile', download, { id, ...row!, ref: row!.blobUrl });
  }

  private async assertViewable(
    user: CurrentUserPayload,
    entity: string,
    id: string,
    row: { projectId: string } | null,
  ): Promise<void> {
    if (!row) throw new EntityNotFoundError(entity, id);
    try {
      await this.projectAccess.assertPrincipalAccess(user, row.projectId, 'view');
    } catch (error) {
      if (error instanceof ForbiddenError) throw new EntityNotFoundError(entity, id);
      throw error;
    }
  }

  private async send(
    req: Request,
    res: Response,
    entity: string,
    download: string | undefined,
    file: DeliverableFile,
  ): Promise<void> {
    if (!(await this.delivery.send(req, res, file, !!download))) throw new EntityNotFoundError(entity, file.id);
  }
}
