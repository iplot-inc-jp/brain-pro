import {
  Controller,
  Get,
  Post,
  Put,
  Delete,
  Body,
  Param,
  Query,
  Res,
  NotFoundException,
  BadRequestException,
  ConflictException,
  UseInterceptors,
  UploadedFile,
  UseGuards,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiTags, ApiOperation, ApiBearerAuth, ApiConsumes } from '@nestjs/swagger';
import { IsString, IsOptional, IsInt, Min, ValidateIf } from 'class-validator';
import { Response } from 'express';
import { v4 as uuid } from 'uuid';
import * as fs from 'fs';
import { PrismaService } from '../../infrastructure/persistence/prisma/prisma.service';
import { Public } from '../decorators/public.decorator';
import {
  CurrentUser,
  CurrentUserPayload,
} from '../decorators/current-user.decorator';
import { EntityNotFoundError, ForbiddenError } from '../../domain';
import { ProjectScopedAccess } from '../decorators/project-scoped-access.decorator';
import { ProjectAccessGuard } from '../guards/project-access.guard';
import { ProjectAccessService } from '../../infrastructure/services/project-access.service';
import { attachmentDiskPath, removeAttachmentFromDisk } from '../../infrastructure/services/attachment-cleanup';
import { decodeUploadFilename } from './upload-filename.util';

// Vercel Functions のリクエストボディ上限（約4.5MB）対策。
// 4MB を超えるアップロードは multer が LIMIT_FILE_SIZE エラーを投げ、
// Nest が 413 Payload Too Large に変換する。
const MAX_UPLOAD_BYTES = 4 * 1024 * 1024;
const UPLOAD_OPTIONS = {
  limits: { fileSize: MAX_UPLOAD_BYTES },
};

// 一覧・作成・更新のレスポンスからファイル本体（data: Bytes）を除外する select。
// data を含めると JSON シリアライズで巨大なレスポンスになるため必ずこれを使う。
const ATTACHMENT_SELECT = {
  id: true,
  projectId: true,
  phaseId: true,
  taskId: true,
  kind: true,
  filename: true,
  displayName: true,
  folder: true,
  mimeType: true,
  url: true,
  size: true,
  pageRange: true,
  caption: true,
  order: true,
  createdAt: true,
  informationTypeId: true,
  flowId: true,
} as const;

// ========== 共通認可ヘルパー ==========

// project → org メンバー確認（スーパー管理者は常に許可）
async function assertProjectMember(
  prisma: PrismaService,
  projectId: string,
  userId: string,
): Promise<void> {
  const project = await prisma.project.findUnique({
    where: { id: projectId },
    select: { organizationId: true },
  });
  if (!project) {
    throw new EntityNotFoundError('Project', projectId);
  }

  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { isSuperAdmin: true },
  });
  if (user?.isSuperAdmin) return;

  const member = await prisma.organizationMember.findUnique({
    where: {
      organizationId_userId: {
        organizationId: project.organizationId,
        userId,
      },
    },
    select: { id: true },
  });
  if (!member) {
    throw new ForbiddenError('You are not a member of this organization');
  }
}

// DTOs
class UpdateAttachmentDto {
  @IsOptional()
  @IsString()
  caption?: string;

  @IsOptional()
  @IsString()
  pageRange?: string;

  @IsOptional()
  @IsInt()
  @Min(0)
  order?: number;

  /** 表示名（null/空文字 = filename 表示に戻す） */
  @IsOptional()
  @ValidateIf((_o, v) => v !== null)
  @IsString()
  displayName?: string | null;

  /** フォルダ名（null/空文字 = 未分類に戻す） */
  @IsOptional()
  @ValidateIf((_o, v) => v !== null)
  @IsString()
  folder?: string | null;
}

/** Drive等の外部リンクを添付として紐付けるDTO。 */
class CreateLinkAttachmentDto {
  @IsString()
  url: string;

  /** 表示名（任意。未指定ならURLを表示） */
  @IsOptional()
  @ValidateIf((_o, v) => v !== null)
  @IsString()
  displayName?: string | null;

  /** フォルダ名（任意） */
  @IsOptional()
  @ValidateIf((_o, v) => v !== null)
  @IsString()
  folder?: string | null;
}

/**
 * displayName / folder の更新値を正規化する。
 * undefined はそのまま（未指定 = 変更しない）、空文字・空白のみは null（未設定に戻す）。
 */
function normalizeNullableText(
  value: string | null | undefined,
): string | null | undefined {
  if (value === undefined) return undefined;
  if (value === null) return null;
  const trimmed = value.trim();
  return trimmed === '' ? null : trimmed;
}

@ApiTags('添付')
@ApiBearerAuth()
@ProjectScopedAccess()
@UseGuards(ProjectAccessGuard)
@Controller()
export class AttachmentController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly projectAccess: ProjectAccessService,
  ) {}

  @Post('projects/:projectId/attachments')
  @ApiOperation({ summary: 'プロジェクト直下に汎用資料ファイルをアップロード' })
  @ApiConsumes('multipart/form-data')
  @UseInterceptors(FileInterceptor('file', UPLOAD_OPTIONS))
  async uploadToProject(
    @CurrentUser() user: CurrentUserPayload,
    @Param('projectId') projectId: string,
    @UploadedFile() file: Express.Multer.File,
  ) {
    if (!file) {
      throw new NotFoundException('ファイルが添付されていません');
    }

    const project = await this.prisma.project.findUnique({
      where: { id: projectId },
    });
    if (!project) {
      throw new EntityNotFoundError('Project', projectId);
    }

    await assertProjectMember(this.prisma, projectId, user.id);

    const id = uuid();

    const kind = file.mimetype.startsWith('image/')
      ? 'IMAGE'
      : file.mimetype === 'application/pdf'
        ? 'PDF'
        : 'FILE';

    // 既存添付数（プロジェクト直下のみ）を order の初期値に
    const order = await this.prisma.attachment.count({
      where: {
        projectId,
        phaseId: null,
        taskId: null,
        informationTypeId: null,
        flowId: null,
      },
    });

    const row = await this.prisma.attachment.create({
      data: {
        id,
        projectId,
        kind: kind as 'IMAGE' | 'PDF' | 'FILE',
        filename: decodeUploadFilename(file.originalname),
        mimeType: file.mimetype,
        url: `/api/attachments/${id}/file`,
        size: file.size,
        order,
        // ファイル本体は DB に保存（serverless の read-only FS 対応。ローカルも統一）
        data: file.buffer,
      },
      select: ATTACHMENT_SELECT,
    });

    return row;
  }

  @Get('projects/:projectId/attachments')
  @ApiOperation({ summary: 'プロジェクト直下の汎用資料ファイル一覧を取得' })
  async listForProject(
    @CurrentUser() user: CurrentUserPayload,
    @Param('projectId') projectId: string,
  ) {
    await assertProjectMember(this.prisma, projectId, user.id);

    return this.prisma.attachment.findMany({
      where: {
        projectId,
        phaseId: null,
        taskId: null,
        informationTypeId: null,
        flowId: null,
      },
      orderBy: { createdAt: 'asc' },
      select: ATTACHMENT_SELECT,
    });
  }

  @Post('projects/:projectId/phases/:phaseId/attachments')
  @ApiOperation({ summary: 'フェーズに添付ファイルをアップロード' })
  @ApiConsumes('multipart/form-data')
  @UseInterceptors(FileInterceptor('file', UPLOAD_OPTIONS))
  async upload(
    @CurrentUser() user: CurrentUserPayload,
    @Param('projectId') projectId: string,
    @Param('phaseId') phaseId: string,
    @UploadedFile() file: Express.Multer.File,
  ) {
    if (!file) {
      throw new NotFoundException('ファイルが添付されていません');
    }

    const phase = await this.prisma.projectPhase.findUnique({
      where: { id: phaseId },
      select: { projectId: true },
    });
    if (!phase) {
      throw new EntityNotFoundError('Phase', phaseId);
    }

    // 認可は URL params の projectId ではなく phase.projectId 基準で行う
    // （越境 projectId を渡して他組織スコープをすり抜けるのを防ぐ）。
    await this.projectAccess.assertPrincipalAccess(
      user,
      phase.projectId,
      'edit',
    );

    const id = uuid();

    const kind = file.mimetype.startsWith('image/')
      ? 'IMAGE'
      : file.mimetype === 'application/pdf'
        ? 'PDF'
        : 'FILE';

    // 既存添付数を order の初期値に
    // NOTE: パスの projectId は検証していないため、必ず phase.projectId を使う
    // （別テナントの projectId を指定して他組織プロジェクトに紐づく行が
    //   作られるのを防ぐ）
    const order = await this.prisma.attachment.count({
      where: { projectId: phase.projectId, phaseId },
    });

    const row = await this.prisma.attachment.create({
      data: {
        id,
        projectId: phase.projectId,
        phaseId,
        kind: kind as 'IMAGE' | 'PDF' | 'FILE',
        filename: decodeUploadFilename(file.originalname),
        mimeType: file.mimetype,
        url: `/api/attachments/${id}/file`,
        size: file.size,
        order,
        // ファイル本体は DB に保存（serverless の read-only FS 対応。ローカルも統一）
        data: file.buffer,
      },
      select: ATTACHMENT_SELECT,
    });

    return row;
  }

  @Get('projects/:projectId/phases/:phaseId/attachments')
  @ApiOperation({ summary: 'フェーズの添付ファイル一覧を取得' })
  async list(
    @CurrentUser() user: CurrentUserPayload,
    @Param('projectId') projectId: string,
    @Param('phaseId') phaseId: string,
  ) {
    const phase = await this.prisma.projectPhase.findUnique({
      where: { id: phaseId },
      select: { projectId: true },
    });
    if (!phase) {
      throw new EntityNotFoundError('Phase', phaseId);
    }

    // 認可は URL params の projectId ではなく phase.projectId 基準で行う。
    await this.projectAccess.assertPrincipalAccess(
      user,
      phase.projectId,
      'view',
    );

    return this.prisma.attachment.findMany({
      where: { projectId: phase.projectId, phaseId },
      orderBy: [{ order: 'asc' }, { createdAt: 'asc' }],
      select: ATTACHMENT_SELECT,
    });
  }

  @Post('tasks/:taskId/attachments')
  @ApiOperation({ summary: 'タスクに添付ファイルをアップロード' })
  @ApiConsumes('multipart/form-data')
  @UseInterceptors(FileInterceptor('file', UPLOAD_OPTIONS))
  async uploadToTask(
    @CurrentUser() user: CurrentUserPayload,
    @Param('taskId') taskId: string,
    @UploadedFile() file: Express.Multer.File,
  ) {
    if (!file) {
      throw new NotFoundException('ファイルが添付されていません');
    }

    const task = await this.prisma.task.findUnique({ where: { id: taskId } });
    if (!task) {
      throw new EntityNotFoundError('Task', taskId);
    }

    await this.projectAccess.assertPrincipalAccess(
      user,
      task.projectId,
      'edit',
    );

    const id = uuid();

    const kind = file.mimetype.startsWith('image/')
      ? 'IMAGE'
      : file.mimetype === 'application/pdf'
        ? 'PDF'
        : 'FILE';

    // 既存添付数を order の初期値に
    const order = await this.prisma.attachment.count({
      where: { taskId },
    });

    const row = await this.prisma.attachment.create({
      data: {
        id,
        projectId: task.projectId,
        taskId,
        kind: kind as 'IMAGE' | 'PDF' | 'FILE',
        filename: decodeUploadFilename(file.originalname),
        mimeType: file.mimetype,
        url: `/api/attachments/${id}/file`,
        size: file.size,
        order,
        // ファイル本体は DB に保存（serverless の read-only FS 対応。ローカルも統一）
        data: file.buffer,
      },
      select: ATTACHMENT_SELECT,
    });

    return row;
  }

  @Get('tasks/:taskId/attachments')
  @ApiOperation({ summary: 'タスクの添付ファイル一覧を取得' })
  async listForTask(
    @CurrentUser() user: CurrentUserPayload,
    @Param('taskId') taskId: string,
  ) {
    const task = await this.prisma.task.findUnique({
      where: { id: taskId },
      select: { projectId: true },
    });
    if (!task) {
      throw new EntityNotFoundError('Task', taskId);
    }

    await this.projectAccess.assertPrincipalAccess(
      user,
      task.projectId,
      'view',
    );

    return this.prisma.attachment.findMany({
      where: { taskId },
      orderBy: [{ order: 'asc' }, { createdAt: 'asc' }],
      select: ATTACHMENT_SELECT,
    });
  }

  @Post('information-types/:informationTypeId/attachments')
  @ApiOperation({ summary: '情報種別に具体帳票ファイルをアップロード' })
  @ApiConsumes('multipart/form-data')
  @UseInterceptors(FileInterceptor('file', UPLOAD_OPTIONS))
  async uploadToInformationType(
    @CurrentUser() user: CurrentUserPayload,
    @Param('informationTypeId') informationTypeId: string,
    @UploadedFile() file: Express.Multer.File,
  ) {
    if (!file) {
      throw new NotFoundException('ファイルが添付されていません');
    }

    const informationType = await this.prisma.informationType.findUnique({
      where: { id: informationTypeId },
    });
    if (!informationType) {
      throw new EntityNotFoundError('InformationType', informationTypeId);
    }

    await this.projectAccess.assertPrincipalAccess(
      user,
      informationType.projectId,
      'edit',
    );

    const id = uuid();

    const kind = file.mimetype.startsWith('image/')
      ? 'IMAGE'
      : file.mimetype === 'application/pdf'
        ? 'PDF'
        : 'FILE';

    // 既存添付数を order の初期値に
    const order = await this.prisma.attachment.count({
      where: { informationTypeId },
    });

    const row = await this.prisma.attachment.create({
      data: {
        id,
        projectId: informationType.projectId,
        informationTypeId,
        kind: kind as 'IMAGE' | 'PDF' | 'FILE',
        filename: decodeUploadFilename(file.originalname),
        mimeType: file.mimetype,
        url: `/api/attachments/${id}/file`,
        size: file.size,
        order,
        // ファイル本体は DB に保存（serverless の read-only FS 対応。ローカルも統一）
        data: file.buffer,
      },
      select: ATTACHMENT_SELECT,
    });

    return row;
  }

  @Post('information-types/:informationTypeId/attachments/link')
  @ApiOperation({ summary: '情報種別にDrive等の外部リンク（ファイル/フォルダ）を紐付け' })
  async addLinkToInformationType(
    @CurrentUser() user: CurrentUserPayload,
    @Param('informationTypeId') informationTypeId: string,
    @Body() dto: CreateLinkAttachmentDto,
  ) {
    const url = (dto.url ?? '').trim();
    if (!/^https?:\/\//i.test(url)) {
      throw new BadRequestException(
        'http(s) から始まるURLを指定してください',
      );
    }

    const informationType = await this.prisma.informationType.findUnique({
      where: { id: informationTypeId },
    });
    if (!informationType) {
      throw new EntityNotFoundError('InformationType', informationTypeId);
    }

    await this.projectAccess.assertPrincipalAccess(
      user,
      informationType.projectId,
      'edit',
    );

    const id = uuid();
    const displayName = normalizeNullableText(dto.displayName) ?? null;
    const folder = normalizeNullableText(dto.folder) ?? null;

    const order = await this.prisma.attachment.count({
      where: { informationTypeId },
    });

    const row = await this.prisma.attachment.create({
      data: {
        id,
        projectId: informationType.projectId,
        informationTypeId,
        // 外部リンクは実体を持たないため FILE 種別で保存し、mimeType をマーカーにする。
        kind: 'FILE',
        filename: displayName || url,
        displayName,
        folder,
        mimeType: 'text/uri-list',
        // url にはリダイレクト用の配信パスではなく、外部リンクそのものを入れる。
        url,
        size: 0,
      },
      select: ATTACHMENT_SELECT,
    });

    return row;
  }

  @Get('information-types/:informationTypeId/attachments')
  @ApiOperation({ summary: '情報種別の具体帳票ファイル一覧を取得' })
  async listForInformationType(
    @CurrentUser() user: CurrentUserPayload,
    @Param('informationTypeId') informationTypeId: string,
  ) {
    const informationType = await this.prisma.informationType.findUnique({
      where: { id: informationTypeId },
      select: { projectId: true },
    });
    if (!informationType) {
      throw new EntityNotFoundError('InformationType', informationTypeId);
    }

    await this.projectAccess.assertPrincipalAccess(
      user,
      informationType.projectId,
      'view',
    );

    return this.prisma.attachment.findMany({
      where: { informationTypeId },
      orderBy: [{ order: 'asc' }, { createdAt: 'asc' }],
      select: ATTACHMENT_SELECT,
    });
  }

  @Post('business-flows/:flowId/attachments')
  @ApiOperation({ summary: '業務フローに添付ファイルをアップロード' })
  @ApiConsumes('multipart/form-data')
  @UseInterceptors(FileInterceptor('file', UPLOAD_OPTIONS))
  async uploadToFlow(
    @CurrentUser() user: CurrentUserPayload,
    @Param('flowId') flowId: string,
    @UploadedFile() file: Express.Multer.File,
  ) {
    if (!file) {
      throw new NotFoundException('ファイルが添付されていません');
    }

    const flow = await this.prisma.businessFlow.findUnique({
      where: { id: flowId },
    });
    if (!flow) {
      throw new EntityNotFoundError('BusinessFlow', flowId);
    }

    await this.projectAccess.assertPrincipalAccess(
      user,
      flow.projectId,
      'edit',
    );

    const id = uuid();

    const kind = file.mimetype.startsWith('image/')
      ? 'IMAGE'
      : file.mimetype === 'application/pdf'
        ? 'PDF'
        : 'FILE';

    // 既存添付数を order の初期値に
    const order = await this.prisma.attachment.count({
      where: { flowId },
    });

    const row = await this.prisma.attachment.create({
      data: {
        id,
        projectId: flow.projectId,
        flowId,
        kind: kind as 'IMAGE' | 'PDF' | 'FILE',
        filename: decodeUploadFilename(file.originalname),
        mimeType: file.mimetype,
        url: `/api/attachments/${id}/file`,
        size: file.size,
        order,
        // ファイル本体は DB に保存（serverless の read-only FS 対応。ローカルも統一）
        data: file.buffer,
      },
      select: ATTACHMENT_SELECT,
    });

    return row;
  }

  @Get('business-flows/:flowId/attachments')
  @ApiOperation({ summary: '業務フローの添付ファイル一覧を取得' })
  async listForFlow(
    @CurrentUser() user: CurrentUserPayload,
    @Param('flowId') flowId: string,
  ) {
    const flow = await this.prisma.businessFlow.findUnique({
      where: { id: flowId },
      select: { projectId: true },
    });
    if (!flow) {
      throw new EntityNotFoundError('BusinessFlow', flowId);
    }

    await this.projectAccess.assertPrincipalAccess(
      user,
      flow.projectId,
      'view',
    );

    return this.prisma.attachment.findMany({
      where: { flowId },
      orderBy: [{ order: 'asc' }, { createdAt: 'asc' }],
      select: ATTACHMENT_SELECT,
    });
  }

  @Public()
  @Get('attachments/:id/file')
  @ApiOperation({ summary: '添付ファイルの実体を配信（認証不要）' })
  async serveFile(@Param('id') id: string, @Res() res: Response, @Query('download') download?: string) {
    const row = await this.prisma.attachment.findUnique({ where: { id } });
    if (!row) {
      throw new EntityNotFoundError('Attachment', id);
    }
    // Chat-imported originals live in a dedicated private Blob store. Never expose
    // their opaque reference or redirect URL through this legacy public endpoint.
    if (
      row.folder === 'LINE・Slack' ||
      row.blobUrl?.startsWith('private-blob:') ||
      row.url?.startsWith('private-blob:')
    ) {
      throw new NotFoundException('添付ファイルが見つかりません');
    }

    res.setHeader('Content-Type', row.mimeType || 'application/octet-stream');
    res.setHeader(
      'Content-Disposition',
      download
        ? `attachment; filename="download"; filename*=UTF-8''${encodeURIComponent(row.filename)}`
        : `inline; filename="${encodeURIComponent(row.filename)}"`,
    );

    // 新方式: ファイル本体が DB（data: Bytes）にあればそのまま送出
    if (row.data != null) {
      res.send(Buffer.from(row.data));
      return;
    }

    // client直アップロード: Blob 公開URLへ 302 リダイレクト（関数を通さず最速）
    if (row.blobUrl) {
      // Blob は ?download=1 を付けると、開かずに保存になる
      res.redirect(302, download ? `${row.blobUrl}?download=1` : row.blobUrl);
      return;
    }

    // 旧方式フォールバック: 既存ローカルデータ（ディスク保存）互換
    const diskPath = attachmentDiskPath(row);
    if (!fs.existsSync(diskPath)) {
      throw new NotFoundException('添付ファイルの実体が見つかりません');
    }
    fs.createReadStream(diskPath).pipe(res);
  }

  @Put('attachments/:id')
  @ApiOperation({ summary: '添付ファイルのメタ情報を更新' })
  async update(
    @CurrentUser() user: CurrentUserPayload,
    @Param('id') id: string,
    @Body() dto: UpdateAttachmentDto,
  ) {
    const row = await this.prisma.attachment.findUnique({
      where: { id },
      select: { projectId: true },
    });
    if (!row) {
      throw new EntityNotFoundError('Attachment', id);
    }

    await this.projectAccess.assertPrincipalAccess(user, row.projectId, 'edit');

    return this.prisma.attachment.update({
      where: { id },
      data: {
        caption: dto.caption,
        pageRange: dto.pageRange,
        order: dto.order,
        displayName: normalizeNullableText(dto.displayName),
        folder: normalizeNullableText(dto.folder),
      },
      select: ATTACHMENT_SELECT,
    });
  }

  @Delete('attachments/:id')
  @ApiOperation({ summary: '添付ファイルを削除' })
  async delete(
    @CurrentUser() user: CurrentUserPayload,
    @Param('id') id: string,
  ) {
    const row = await this.prisma.attachment.findUnique({
      where: { id },
      select: { id: true, projectId: true, filename: true },
    });
    if (!row) {
      throw new EntityNotFoundError('Attachment', id);
    }

    await this.projectAccess.assertPrincipalAccess(user, row.projectId, 'edit');

    const doc = await this.prisma.meetingDocument.findFirst({
      where: { attachmentId: id },
      select: { title: true },
    });
    if (doc) {
      throw new ConflictException(
        `このファイルは会議の資料「${doc.title || row.filename}」で使われています。先に会議の資料のほうを削除してください。`,
      );
    }

    await this.prisma.attachment.delete({ where: { id } });
    removeAttachmentFromDisk(row);

    return { success: true };
  }
}
