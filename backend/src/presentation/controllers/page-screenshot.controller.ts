import {
  Controller,
  Get,
  Post,
  Patch,
  Delete,
  Body,
  Param,
  HttpCode,
  HttpStatus,
  BadRequestException,
  NotFoundException,
  UseGuards,
  UseInterceptors,
  UploadedFile,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { Prisma } from '@prisma/client';
import { ApiTags, ApiOperation, ApiBearerAuth, ApiConsumes } from '@nestjs/swagger';
import { IsString, IsOptional, IsIn, IsNumber } from 'class-validator';
import { normalizeScreenSlug, screenPageImage, screenSlugs } from '../../application';
import { pageScreenshotFilePath } from '../../application/file-paths';
import { PrismaService } from '../../infrastructure/persistence/prisma/prisma.service';
import { ProjectAccessService } from '../../infrastructure/services/project-access.service';
import { ScreenshotImportService } from '../../infrastructure/services/screenshot-import.service';
import { BlobStorageService } from '../../infrastructure/services/blob-storage.service';
import { CurrentUser, CurrentUserPayload } from '../decorators/current-user.decorator';
import { ProjectScopedAccess } from '../decorators/project-scoped-access.decorator';
import { ProjectAccessGuard } from '../guards/project-access.guard';
import { decodeUploadFilename } from './upload-filename.util';

const LINK_SOURCES = ['IMAGE_URL', 'FIGMA'] as const;
type LinkSource = (typeof LINK_SOURCES)[number];

const MAX_UPLOAD_BYTES = 4 * 1024 * 1024; // Vercel Functions のボディ上限対策（~4.5MB）
const UPLOAD_OPTIONS = { limits: { fileSize: MAX_UPLOAD_BYTES } };

class CreateLinkDto {
  @IsIn(LINK_SOURCES)
  source: LinkSource;

  @IsString()
  slug: string;

  @IsString()
  linkUrl: string;

  @IsOptional()
  @IsString()
  caption?: string;
}

class UpdateScreenshotDto {
  @IsOptional()
  @IsString()
  slug?: string;

  @IsOptional()
  @IsString()
  caption?: string;

  @IsOptional()
  @IsString()
  linkUrl?: string;

  @IsOptional()
  @IsNumber()
  order?: number;
}

type Row = {
  id: string;
  projectId: string;
  source: string;
  slug: string;
  caption: string;
  blobUrl: string | null;
  linkUrl: string | null;
  mimeType: string | null;
  filePath: string | null;
  order: number;
  importedAt: Date;
};

function toResponse(r: Row) {
  return {
    id: r.id,
    projectId: r.projectId,
    source: r.source,
    slug: r.slug,
    caption: r.caption,
    blobUrl: pageScreenshotFilePath(r.id, r.blobUrl),
    linkUrl: r.linkUrl,
    mimeType: r.mimeType,
    filePath: r.filePath,
    order: r.order,
    importedAt: r.importedAt.toISOString(),
  };
}

// ========================================================================
// プロジェクト配下ルート（一覧 / 取り込み / リンク追加 / アップロード）
// ========================================================================
@ApiTags('ページ別スクリーンショット')
@ApiBearerAuth()
@ProjectScopedAccess()
@UseGuards(ProjectAccessGuard)
@Controller('projects/:projectId/page-screenshots')
export class PageScreenshotController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly importer: ScreenshotImportService,
    private readonly blob: BlobStorageService,
  ) {}

  @Get()
  @ApiOperation({
    summary: 'ページ別スクリーンショット一覧',
    description:
      'items（画像）のほかに、GitHub 連携の有無、同じ URL で結び付く画面一覧の画面と画像（screens）、' +
      'その URL を使う業務フローの工程（usedIn）を返す。',
  })
  async list(@Param('projectId') projectId: string) {
    const [items, connection, screens, links] = await Promise.all([
      this.prisma.pageScreenshot.findMany({
        where: { projectId },
        orderBy: [{ slug: 'asc' }, { order: 'asc' }, { caption: 'asc' }],
      }),
      this.prisma.githubConnection.findFirst({
        where: { projectId },
        orderBy: { createdAt: 'asc' },
      }),
      this.prisma.screen.findMany({
        where: { projectId, path: { not: null } },
        select: {
          id: true,
          code: true,
          name: true,
          path: true,
          images: {
            select: { id: true, blobUrl: true, caption: true },
            orderBy: [{ order: 'asc' }, { createdAt: 'asc' }],
          },
        },
        orderBy: [{ order: 'asc' }, { code: 'asc' }],
      }),
      this.prisma.flowNodeScreen.findMany({
        where: { node: { flow: { projectId } } },
        select: {
          slug: true,
          node: { select: { id: true, label: true, flow: { select: { id: true, name: true } } } },
        },
        orderBy: [{ node: { flow: { name: 'asc' } } }, { node: { order: 'asc' } }],
      }),
    ]);
    return {
      connected: !!connection,
      repoFullName: connection?.repoFullName ?? null,
      branch: connection?.branch ?? null,
      items: items.map((i) => toResponse(i as Row)),
      screens: screens.flatMap((s) =>
        screenSlugs(s.path).map((slug) => ({
          id: s.id,
          code: s.code,
          name: s.name,
          slug,
          images: s.images.map((image) => screenPageImage(s, image)),
        })),
      ),
      usedIn: links.map(({ slug, node }) => ({
        slug,
        nodeId: node.id,
        nodeLabel: node.label,
        flowId: node.flow.id,
        flowName: node.flow.name,
      })),
    };
  }

  @Post('import')
  @ApiOperation({ summary: 'GitHub連携の docs/screenshots/ から取り込み' })
  async import(@Param('projectId') projectId: string) {
    try {
      const summary = await this.importer.importForProject(projectId);
      return summary;
    } catch (err) {
      throw new BadRequestException((err as Error)?.message ?? '取込に失敗しました');
    }
  }

  @Post('link')
  @ApiOperation({ summary: '画像URL / Figma リンクをページに追加' })
  async createLink(
    @Param('projectId') projectId: string,
    @Body() dto: CreateLinkDto,
  ) {
    const url = dto.linkUrl.trim();
    if (!/^https?:\/\//.test(url)) {
      throw new BadRequestException('http(s) の URL を指定してください');
    }
    if (dto.source === 'FIGMA' && !/figma\.com/.test(url)) {
      throw new BadRequestException('Figma の共有URL（figma.com）を指定してください');
    }
    const order = await this.prisma.pageScreenshot.count({
      where: { projectId, slug: normalizeScreenSlug(dto.slug) },
    });
    const row = await this.prisma.pageScreenshot.create({
      data: {
        projectId,
        source: dto.source,
        slug: normalizeScreenSlug(dto.slug),
        caption: dto.caption?.trim() || '',
        linkUrl: url,
        order,
      },
    });
    return toResponse(row as Row);
  }

  @Post('upload')
  @ApiOperation({ summary: '画像を直接アップロードしてページに追加' })
  @ApiConsumes('multipart/form-data')
  @UseInterceptors(FileInterceptor('file', UPLOAD_OPTIONS))
  async upload(
    @Param('projectId') projectId: string,
    @UploadedFile() file: Express.Multer.File,
    @Body() body: { slug?: string; caption?: string },
  ) {
    if (!file) throw new BadRequestException('ファイルがありません');
    if (!file.mimetype.startsWith('image/')) {
      throw new BadRequestException('画像ファイルをアップロードしてください');
    }
    const slug = normalizeScreenSlug(body.slug ?? '/');
    const filename = decodeUploadFilename(file.originalname || 'upload.png');
    const key = `screenshots/${projectId}/upload/${Date.now()}-${filename}`;
    const { url } = await this.blob.save(key, file.buffer, file.mimetype);
    const order = await this.prisma.pageScreenshot.count({ where: { projectId, slug } });
    const row = await this.prisma.pageScreenshot.create({
      data: {
        projectId,
        source: 'UPLOAD',
        slug,
        caption: (body.caption ?? '').trim() || filename.replace(/\.[^.]+$/, ''),
        blobUrl: url,
        mimeType: file.mimetype,
        size: file.size,
        order,
      },
    });
    return toResponse(row as Row);
  }
}

// ========================================================================
// 単一ルート（:id）。screenshot→projectId をロードして明示認可。
// ========================================================================
@ApiTags('ページ別スクリーンショット')
@ApiBearerAuth()
@Controller('page-screenshots')
export class PageScreenshotByIdController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly projectAccess: ProjectAccessService,
  ) {}

  @Patch(':id')
  @ApiOperation({ summary: 'スクリーンショットを更新（slug/caption/linkUrl/order）' })
  async patch(
    @CurrentUser() user: CurrentUserPayload,
    @Param('id') id: string,
    @Body() dto: UpdateScreenshotDto,
  ) {
    const current = await this.assertAccess(id, user, 'edit');
    const data: {
      slug?: string;
      caption?: string;
      linkUrl?: string;
      order?: number;
    } = {};
    if (dto.slug !== undefined) data.slug = normalizeScreenSlug(dto.slug);
    if (dto.caption !== undefined) data.caption = dto.caption;
    if (dto.linkUrl !== undefined) data.linkUrl = dto.linkUrl;
    if (dto.order !== undefined) data.order = dto.order;
    const nextSlug = data.slug;
    const updated = await this.prisma.$transaction(async (tx) => {
      const row = await tx.pageScreenshot.update({ where: { id }, data });
      if (nextSlug !== undefined && nextSlug !== current.slug) {
        await this.followRenamedSlug(tx, current.projectId, current.slug, nextSlug);
      }
      return row;
    });
    return toResponse(updated as Row);
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'スクリーンショットを削除' })
  async remove(@CurrentUser() user: CurrentUserPayload, @Param('id') id: string) {
    await this.assertAccess(id, user, 'edit');
    await this.prisma.pageScreenshot.delete({ where: { id } });
  }

  private async assertAccess(id: string, principal: CurrentUserPayload, required: 'view' | 'edit') {
    const row = await this.prisma.pageScreenshot.findUnique({
      where: { id },
      select: { projectId: true, slug: true },
    });
    if (!row) throw new NotFoundException('スクリーンショットが見つかりません');
    await this.projectAccess.assertPrincipalAccess(principal, row.projectId, required);
    return row;
  }

  /**
   * ページの slug が変わったら、業務フローの工程からの紐づけも新しい slug へ移す。
   * 元の slug に別の画像が残っている間は、その画面がまだあるとみなして動かさない。
   */
  private async followRenamedSlug(
    tx: Prisma.TransactionClient,
    projectId: string,
    from: string,
    to: string,
  ) {
    if ((await tx.pageScreenshot.count({ where: { projectId, slug: from } })) > 0) return;
    const inProject = { flow: { projectId } };
    // 既に新しい slug も紐づいている工程では、重複になるので古い方を消すだけにする。
    await tx.flowNodeScreen.deleteMany({
      where: { slug: from, node: { ...inProject, screens: { some: { slug: to } } } },
    });
    await tx.flowNodeScreen.updateMany({
      where: { slug: from, node: inProject },
      data: { slug: to },
    });
  }
}
