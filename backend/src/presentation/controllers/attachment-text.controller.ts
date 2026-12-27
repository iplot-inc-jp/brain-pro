import * as fs from 'fs';
import {
  BadRequestException,
  Controller,
  DefaultValuePipe,
  Get,
  NotFoundException,
  Param,
  ParseIntPipe,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import { FileExtractionService } from '../../infrastructure/knowledge/file-extraction.service';
import { PrismaService } from '../../infrastructure/persistence/prisma/prisma.service';
import { attachmentDiskPath } from '../../infrastructure/services/attachment-cleanup';
import { BlobStorageService } from '../../infrastructure/services/blob-storage.service';
import { ProjectAccessService } from '../../infrastructure/services/project-access.service';
import { CurrentUser, CurrentUserPayload } from '../decorators';

const DEFAULT_CHARS = 50_000;
const MAX_CHARS = 200_000;

/** 添付ファイル（会議の資料・タスクやフローの添付など）の中身を、画面を開かずに文字で読む。 */
@ApiTags('添付')
@ApiBearerAuth()
@Controller('attachments')
export class AttachmentTextController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly projectAccess: ProjectAccessService,
    private readonly blob: BlobStorageService,
    private readonly extraction: FileExtractionService,
  ) {}

  @Get(':id/text')
  @ApiOperation({ summary: '添付ファイルの中身を文字で返す（PowerPoint / Word / Excel / CSV / テキスト。AI は使わない）' })
  @ApiQuery({ name: 'offset', required: false, description: '何文字目から読むか。続きは、前の応答の nextOffset を渡す' })
  @ApiQuery({ name: 'limit', required: false, description: `一度に返す文字数（既定 ${DEFAULT_CHARS}、最大 ${MAX_CHARS}）` })
  async read(
    @CurrentUser() user: CurrentUserPayload,
    @Param('id') id: string,
    @Query('offset', new DefaultValuePipe(0), ParseIntPipe) offset: number,
    @Query('limit', new DefaultValuePipe(DEFAULT_CHARS), ParseIntPipe) limit: number,
  ) {
    if (offset < 0 || limit < 1) throw new BadRequestException('offset は0以上、limit は1以上で指定してください');
    const file = await this.prisma.attachment.findUnique({
      where: { id },
      select: { projectId: true, filename: true, mimeType: true, folder: true, url: true, blobUrl: true },
    });
    // チャットから取り込んだ原本は、ほかの配信と同じく見せない（attachment.controller の serveFile）
    if (!file || file.folder === 'LINE・Slack' || [file.url, file.blobUrl].some((u) => u?.startsWith('private-blob:'))) {
      throw new NotFoundException('添付ファイルが見つかりません');
    }
    await this.projectAccess.assertPrincipalAccess(user, file.projectId, 'view');

    const kind = this.extraction.classify(file.mimeType, file.filename);
    if (['pdf', 'image', 'archive', 'unsupported'].includes(kind)) {
      throw new BadRequestException(
        `「${file.filename}」は文字で返せない種類です。ファイルを保存して、中身を直接見てください`,
      );
    }
    const text = await this.extract(kind, id, file);
    const part = text.slice(offset, offset + Math.min(limit, MAX_CHARS));
    const end = offset + part.length;
    return {
      attachmentId: id,
      filename: file.filename,
      kind,
      text: part,
      offset,
      totalChars: text.length,
      nextOffset: end < text.length ? end : null,
    };
  }

  private async extract(
    kind: ReturnType<FileExtractionService['classify']>,
    id: string,
    file: { filename: string; blobUrl: string | null },
  ): Promise<string> {
    const bytes = await this.bytes(id, file);
    const result = await this.extraction.extractText(kind, bytes).catch(() => null);
    if (!result?.text?.trim()) {
      throw new BadRequestException(
        `「${file.filename}」から文字を読み取れませんでした。画像だけの資料か、古い形式（.doc / .ppt）か、壊れている可能性があります`,
      );
    }
    return result.text;
  }

  /** 本体は DB → Blob → 以前のディスクの順に探す（serveFile と同じ）。 */
  private async bytes(id: string, file: { filename: string; blobUrl: string | null }): Promise<Buffer> {
    const row = await this.prisma.attachment.findUnique({ where: { id }, select: { data: true } });
    if (row?.data) return Buffer.from(row.data);
    if (file.blobUrl) return this.blob.read(file.blobUrl);
    const path = attachmentDiskPath({ id, filename: file.filename });
    if (!fs.existsSync(path)) {
      throw new NotFoundException('ファイルの本体がありません（外部のリンクとして登録した資料は、リンク先で開いてください）');
    }
    return fs.promises.readFile(path);
  }
}
