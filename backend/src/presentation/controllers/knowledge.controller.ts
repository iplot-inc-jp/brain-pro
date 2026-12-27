import {
  BadRequestException,
  Controller,
  Get,
  Post,
  Patch,
  Put,
  Delete,
  Body,
  Param,
  Query,
  HttpCode,
  HttpStatus,
  UseGuards,
} from '@nestjs/common';
import {
  ApiTags,
  ApiOperation,
  ApiResponse,
  ApiBearerAuth,
  ApiParam,
  ApiQuery,
  ApiProperty,
  ApiPropertyOptional,
} from '@nestjs/swagger';
import { ArrayMaxSize, IsArray, IsString, IsOptional, IsNumber, IsIn, IsBoolean, IsObject, ValidateNested } from 'class-validator';
import { Type } from 'class-transformer';
import {
  GetKnowledgeGraphUseCase,
  GetKnowledgeNodeUseCase,
  SearchKnowledgeUseCase,
  UpdateKnowledgeNodeUseCase,
  DeleteKnowledgeNodeUseCase,
  MergeKnowledgeNodesUseCase,
  UpdateDocumentPositionUseCase,
  UpdateKnowledgeDocumentUseCase,
  GetKnowledgeDocumentUseCase,
  ListKnowledgeDocumentsUseCase,
  DeleteKnowledgeDocumentUseCase,
  UpdateKnowledgeRelationUseCase,
  DeleteKnowledgeRelationUseCase,
  KnowledgeGraphOutput,
  KnowledgeNodeDetailOutput,
  KnowledgeNodeOutput,
  KnowledgeDocumentOutput,
  KnowledgeDocumentContentOutput,
  KnowledgeDocumentDetailOutput,
  KnowledgeDocumentListItem,
  KnowledgeEdgeOutput,
  KnowledgeSearchOutput,
} from '../../application';
import {
  CurrentUser,
  CurrentUserPayload,
} from '../decorators/current-user.decorator';
import { ProjectScopedAccess } from '../decorators/project-scoped-access.decorator';
import { ProjectAccessGuard } from '../guards/project-access.guard';
import { PrismaService } from '../../infrastructure/persistence/prisma/prisma.service';
import { ProjectAccessService } from '../../infrastructure/services/project-access.service';
import { KnowledgeGraphService, type GraphWriteResult } from '../../infrastructure/knowledge/knowledge-graph.service';
import { KnowledgeDocumentExtractService } from '../../infrastructure/knowledge/knowledge-document-extract.service';
import { JobService } from '../../infrastructure/services/job.service';
import { CONFIDENCES, EntityNotFoundError } from '../../domain';

// ========== DTOs ==========

class UpdateKnowledgeNodeDto {
  @ApiPropertyOptional({ description: 'ラベル' })
  @IsOptional()
  @IsString()
  label?: string;

  @ApiPropertyOptional({ description: '説明' })
  @IsOptional()
  @IsString()
  description?: string | null;

  @ApiPropertyOptional({ description: '色' })
  @IsOptional()
  @IsString()
  color?: string | null;

  @ApiPropertyOptional({ description: 'X座標' })
  @IsOptional()
  @IsNumber()
  positionX?: number | null;

  @ApiPropertyOptional({ description: 'Y座標' })
  @IsOptional()
  @IsNumber()
  positionY?: number | null;

  @ApiPropertyOptional({ description: '実体種別（PERSON/SYSTEM/ORG など）' })
  @IsOptional()
  @IsString()
  entityKind?: string | null;

  @ApiPropertyOptional({ description: 'ノード種別', enum: ['TAG', 'ENTITY'] })
  @IsOptional()
  @IsIn(['TAG', 'ENTITY'])
  type?: 'TAG' | 'ENTITY';
}

class MergeKnowledgeNodeDto {
  @ApiProperty({ description: 'マージ先（残る側）ノードID' })
  @IsString()
  targetNodeId!: string;
}

class UpdateDocumentPositionDto {
  @ApiPropertyOptional({ description: 'X座標' })
  @IsOptional()
  @IsNumber()
  positionX?: number | null;

  @ApiPropertyOptional({ description: 'Y座標' })
  @IsOptional()
  @IsNumber()
  positionY?: number | null;
}

class UpdateKnowledgeDocumentDto {
  @ApiPropertyOptional({ description: 'タイトル' })
  @IsOptional()
  @IsString()
  title?: string;

  @ApiPropertyOptional({ description: '要約' })
  @IsOptional()
  @IsString()
  summary?: string | null;

  @ApiPropertyOptional({ description: '全文（Markdown）', nullable: true })
  @IsOptional()
  @IsString()
  contentText?: string | null;

  @ApiPropertyOptional({
    description: '直し始めたときの contentHash。違っていたら 409（ほかの人の変更を上書きしない）',
  })
  @IsOptional()
  @IsString()
  baseContentHash?: string;

  @ApiPropertyOptional({ description: '資料の日付（YYYY-MM-DD）', nullable: true })
  @IsOptional()
  @IsString()
  docDate?: string | null;

  @ApiPropertyOptional({ description: '版（例: 第3版）', nullable: true })
  @IsOptional()
  @IsString()
  version?: string | null;

  @ApiPropertyOptional({ description: 'true=最新 / false=旧版 / null=未設定', nullable: true })
  @IsOptional()
  @IsBoolean()
  isLatest?: boolean | null;

  @ApiPropertyOptional({ description: '取り込み元の番号（案件の中で重ねられない）', nullable: true })
  @IsOptional()
  @IsString()
  externalRef?: string | null;

  @ApiPropertyOptional({ description: '出どころ { title, date, place }', nullable: true, type: Object })
  @IsOptional()
  @IsObject()
  source?: Record<string, unknown> | null;

  @ApiPropertyOptional({ description: '確認済み / 仮説 / 要確認', enum: CONFIDENCES, nullable: true })
  @IsOptional()
  @IsIn(CONFIDENCES as unknown as string[])
  confidence?: string | null;
}

class GraphEntityDto {
  @ApiProperty({ description: '名前' }) @IsString() label: string;
  @ApiPropertyOptional({ description: 'PERSON / SYSTEM / ORG / CONCEPT / PRODUCT / EVENT / LOCATION / TERM / OTHER' })
  @IsOptional() @IsString() kind?: string;
  @ApiPropertyOptional({ description: '説明' }) @IsOptional() @IsString() description?: string;
}

class GraphRelationDto {
  @ApiProperty({ description: '元の名前' }) @IsString() from: string;
  @ApiProperty({ description: '先の名前' }) @IsString() to: string;
  @ApiPropertyOptional({ description: '関係（例: 承認する）' }) @IsOptional() @IsString() label?: string;
}

class WriteDocumentGraphDto {
  @ApiPropertyOptional({ description: '主題のタグ', type: [String] })
  @IsOptional() @IsArray() @ArrayMaxSize(100) @IsString({ each: true })
  tags?: string[];

  @ApiPropertyOptional({ description: '文書に出てくるもの', type: [GraphEntityDto] })
  @IsOptional() @IsArray() @ArrayMaxSize(200) @ValidateNested({ each: true }) @Type(() => GraphEntityDto)
  entities?: GraphEntityDto[];

  @ApiPropertyOptional({ description: 'ものどうしの関係', type: [GraphRelationDto] })
  @IsOptional() @IsArray() @ArrayMaxSize(300) @ValidateNested({ each: true }) @Type(() => GraphRelationDto)
  relations?: GraphRelationDto[];
}

class UpdateKnowledgeRelationDto {
  @ApiPropertyOptional({ description: 'ラベル' })
  @IsOptional()
  @IsString()
  label?: string | null;

  @ApiPropertyOptional({ description: '関係の種別' })
  @IsOptional()
  @IsString()
  type?: string | null;
}

@ApiTags('ナレッジグラフ')
@ApiBearerAuth()
@ProjectScopedAccess()
@UseGuards(ProjectAccessGuard)
@Controller('projects/:projectId/knowledge')
export class KnowledgeProjectController {
  constructor(
    private readonly getKnowledgeGraphUseCase: GetKnowledgeGraphUseCase,
    private readonly searchKnowledgeUseCase: SearchKnowledgeUseCase,
    private readonly listKnowledgeDocumentsUseCase: ListKnowledgeDocumentsUseCase,
    private readonly knowledgeGraph: KnowledgeGraphService,
  ) {}

  @Get('documents')
  @ApiOperation({ summary: 'ナレッジ文書の一覧（全文は含まない。hasContent で有無が分かる）' })
  @ApiParam({ name: 'projectId', description: 'プロジェクトID' })
  async documents(
    @CurrentUser() user: CurrentUserPayload,
    @Param('projectId') projectId: string,
  ): Promise<KnowledgeDocumentListItem[]> {
    return this.listKnowledgeDocumentsUseCase.execute({ principal: user, projectId });
  }

  @Get('graph')
  @ApiOperation({ summary: 'ナレッジグラフ取得（nodes + edges + documents + mentions）' })
  @ApiParam({ name: 'projectId', description: 'プロジェクトID' })
  @ApiResponse({ status: 403, description: '権限がありません' })
  async graph(
    @CurrentUser() user: CurrentUserPayload,
    @Param('projectId') projectId: string,
  ): Promise<KnowledgeGraphOutput> {
    return this.getKnowledgeGraphUseCase.execute({
      userId: user.id,
      principal: user,
      projectId,
    });
  }

  @Get('graph/pending')
  @ApiOperation({ summary: 'まだナレッジグラフにつながっていない文書と、つないだあとに文が変わった文書' })
  @ApiParam({ name: 'projectId', description: 'プロジェクトID' })
  async pendingForGraph(@Param('projectId') projectId: string) {
    return this.knowledgeGraph.pending(projectId);
  }

  @Get('search')
  @ApiOperation({ summary: 'ナレッジ検索（ラベル/タイトル部分一致）' })
  @ApiParam({ name: 'projectId', description: 'プロジェクトID' })
  @ApiQuery({ name: 'q', description: '検索クエリ', required: false })
  async search(
    @CurrentUser() user: CurrentUserPayload,
    @Param('projectId') projectId: string,
    @Query('q') q: string,
  ): Promise<KnowledgeSearchOutput> {
    return this.searchKnowledgeUseCase.execute({
      userId: user.id,
      principal: user,
      projectId,
      query: q ?? '',
    });
  }
}

@ApiTags('ナレッジグラフ')
@ApiBearerAuth()
@ProjectScopedAccess()
@UseGuards(ProjectAccessGuard)
@Controller('knowledge-nodes')
export class KnowledgeNodeController {
  constructor(
    private readonly getKnowledgeNodeUseCase: GetKnowledgeNodeUseCase,
    private readonly updateKnowledgeNodeUseCase: UpdateKnowledgeNodeUseCase,
    private readonly deleteKnowledgeNodeUseCase: DeleteKnowledgeNodeUseCase,
    private readonly mergeKnowledgeNodesUseCase: MergeKnowledgeNodesUseCase,
  ) {}

  @Get(':id')
  @ApiOperation({ summary: 'ナレッジノード詳細取得（mentions 込み）' })
  @ApiParam({ name: 'id', description: 'ノードID' })
  @ApiResponse({ status: 404, description: 'ノードが見つかりません' })
  async detail(
    @CurrentUser() user: CurrentUserPayload,
    @Param('id') id: string,
  ): Promise<KnowledgeNodeDetailOutput> {
    return this.getKnowledgeNodeUseCase.execute({
      userId: user.id,
      principal: user,
      id,
    });
  }

  @Patch(':id')
  @ApiOperation({
    summary:
      'ナレッジノード更新（label/description/color/position/entityKind/type）',
  })
  @ApiParam({ name: 'id', description: 'ノードID' })
  @ApiResponse({ status: 404, description: 'ノードが見つかりません' })
  async update(
    @CurrentUser() user: CurrentUserPayload,
    @Param('id') id: string,
    @Body() dto: UpdateKnowledgeNodeDto,
  ): Promise<KnowledgeNodeOutput> {
    return this.updateKnowledgeNodeUseCase.execute({
      userId: user.id,
      principal: user,
      id,
      label: dto.label,
      description: dto.description,
      color: dto.color,
      positionX: dto.positionX,
      positionY: dto.positionY,
      entityKind: dto.entityKind,
      type: dto.type,
    });
  }

  @Post(':id/merge')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'ナレッジノードマージ（:id を targetNodeId に統合して削除）',
  })
  @ApiParam({ name: 'id', description: 'マージ元ノードID' })
  @ApiResponse({ status: 404, description: 'ノードが見つかりません' })
  @ApiResponse({
    status: 400,
    description: '同一 / 別type / 別project はマージ不可',
  })
  async merge(
    @CurrentUser() user: CurrentUserPayload,
    @Param('id') id: string,
    @Body() dto: MergeKnowledgeNodeDto,
  ): Promise<KnowledgeNodeOutput> {
    return this.mergeKnowledgeNodesUseCase.execute({
      userId: user.id,
      principal: user,
      id,
      targetNodeId: dto.targetNodeId,
    });
  }

  @Delete(':id')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'ナレッジノード削除' })
  @ApiParam({ name: 'id', description: 'ノードID' })
  @ApiResponse({ status: 404, description: 'ノードが見つかりません' })
  async remove(
    @CurrentUser() user: CurrentUserPayload,
    @Param('id') id: string,
  ): Promise<{ success: boolean }> {
    await this.deleteKnowledgeNodeUseCase.execute({
      userId: user.id,
      principal: user,
      id,
    });
    return { success: true };
  }
}

@ApiTags('ナレッジグラフ')
@ApiBearerAuth()
@ProjectScopedAccess()
@UseGuards(ProjectAccessGuard)
@Controller('knowledge-documents')
export class KnowledgeDocumentController {
  constructor(
    private readonly updateDocumentPositionUseCase: UpdateDocumentPositionUseCase,
    private readonly updateKnowledgeDocumentUseCase: UpdateKnowledgeDocumentUseCase,
    private readonly deleteKnowledgeDocumentUseCase: DeleteKnowledgeDocumentUseCase,
    private readonly prisma: PrismaService,
    private readonly projectAccess: ProjectAccessService,
    private readonly extractService: KnowledgeDocumentExtractService,
    private readonly getKnowledgeDocumentUseCase: GetKnowledgeDocumentUseCase,
    private readonly knowledgeGraph: KnowledgeGraphService,
  ) {}

  @Get(':id')
  @ApiOperation({ summary: 'ナレッジ文書 1 件（全文つき）' })
  @ApiParam({ name: 'id', description: '文書ID' })
  @ApiResponse({ status: 404, description: '文書が見つかりません' })
  async detail(
    @CurrentUser() user: CurrentUserPayload,
    @Param('id') id: string,
  ): Promise<KnowledgeDocumentContentOutput> {
    return this.getKnowledgeDocumentUseCase.execute({ principal: user, id });
  }

  @Get(':id/pages')
  @ApiOperation({ summary: '文書のページ／スライド抽出結果をページ順で取得' })
  @ApiParam({ name: 'id', description: '文書ID' })
  @ApiResponse({ status: 404, description: '文書が見つかりません' })
  async pages(
    @CurrentUser() user: CurrentUserPayload,
    @Param('id') id: string,
  ) {
    const document = await this.prisma.knowledgeDocument.findUnique({
      where: { id },
      select: { id: true, projectId: true },
    });
    if (!document) throw new EntityNotFoundError('KnowledgeDocument', id);
    await this.projectAccess.assertPrincipalAccess(
      user,
      document.projectId,
      'view',
    );
    const pages = await this.prisma.knowledgeDocumentPage.findMany({
      where: { projectId: document.projectId, knowledgeDocumentId: id },
      orderBy: { pageNumber: 'asc' },
      select: {
        id: true,
        pageNumber: true,
        pageKind: true,
        status: true,
        summary: true,
        contentText: true,
        error: true,
        job: {
          select: {
            status: true,
            type: true,
            parentJobId: true,
            projectId: true,
          },
        },
      },
    });
    return pages.map(({ job, ...page }) => ({
      ...page,
      retryable:
        page.status === 'FAILED' &&
        job?.status === 'FAILED' &&
        job.type === 'KG_INGEST_PAGE' &&
        job.projectId === document.projectId &&
        job.parentJobId !== null,
    }));
  }

  @Patch(':id/position')
  @ApiOperation({ summary: '文書ノードの位置更新（キャンバスのドラッグ位置永続化）' })
  @ApiParam({ name: 'id', description: '文書ID' })
  @ApiResponse({ status: 404, description: '文書が見つかりません' })
  async updatePosition(
    @CurrentUser() user: CurrentUserPayload,
    @Param('id') id: string,
    @Body() dto: UpdateDocumentPositionDto,
  ): Promise<KnowledgeDocumentOutput> {
    return this.updateDocumentPositionUseCase.execute({
      userId: user.id,
      principal: user,
      id,
      positionX: dto.positionX,
      positionY: dto.positionY,
    });
  }

  @Patch(':id')
  @ApiOperation({ summary: 'ナレッジ文書更新（題名・要約・全文・資料の情報。送った項目だけ）' })
  @ApiParam({ name: 'id', description: '文書ID' })
  @ApiResponse({ status: 404, description: '文書が見つかりません' })
  @ApiResponse({ status: 409, description: 'ほかの人が先に全文を直した / 番号が重なっている' })
  async update(
    @CurrentUser() user: CurrentUserPayload,
    @Param('id') id: string,
    @Body() dto: UpdateKnowledgeDocumentDto,
  ): Promise<KnowledgeDocumentDetailOutput> {
    return this.updateKnowledgeDocumentUseCase.execute({ ...dto, principal: user, id });
  }

  @Post(':id/extract')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      '文書1件を AI に読ませ、タグ・実体・関係をナレッジグラフにつなぐ（AI の料金がかかる）',
  })
  @ApiParam({ name: 'id', description: '文書ID' })
  @ApiResponse({ status: 404, description: '文書が見つかりません' })
  @ApiResponse({ status: 403, description: '編集権限がありません' })
  async extract(
    @CurrentUser() user: CurrentUserPayload,
    @Param('id') id: string,
  ): Promise<{ created: GraphWriteResult; skipped?: 'NO_SOURCE' | 'AI_DISABLED' }> {
    await this.projectOf(id, user);
    return this.extractService.extract(id, user.id);
  }

  @Put(':id/graph')
  @ApiOperation({
    summary: '文書1件から取り出したタグ・実体・関係を渡して、ナレッジグラフにつなぐ（AI は使わない。その文書の前の分は入れ替わる）',
  })
  @ApiParam({ name: 'id', description: '文書ID' })
  async writeGraph(
    @CurrentUser() user: CurrentUserPayload,
    @Param('id') id: string,
    @Body() dto: WriteDocumentGraphDto,
  ): Promise<GraphWriteResult> {
    const projectId = await this.projectOf(id, user);
    return this.knowledgeGraph.write(projectId, id, {
      summary: '',
      tags: dto.tags ?? [],
      entities: (dto.entities ?? []).map((e) => ({ ...e, kind: e.kind ?? 'OTHER' })),
      relations: dto.relations ?? [],
    });
  }

  /** 文書のプロジェクトを引き、編集できる人かを確かめる。 */
  private async projectOf(id: string, user: CurrentUserPayload): Promise<string> {
    const doc = await this.prisma.knowledgeDocument.findUnique({ where: { id }, select: { projectId: true } });
    if (!doc) throw new EntityNotFoundError('KnowledgeDocument', id);
    await this.projectAccess.assertPrincipalAccess(user, doc.projectId, 'edit');
    return doc.projectId;
  }

  @Delete(':id')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'ナレッジ文書削除（mentions も削除・mentionCount 再計算）',
  })
  @ApiParam({ name: 'id', description: '文書ID' })
  @ApiResponse({ status: 404, description: '文書が見つかりません' })
  async remove(
    @CurrentUser() user: CurrentUserPayload,
    @Param('id') id: string,
  ): Promise<{ success: boolean }> {
    await this.deleteKnowledgeDocumentUseCase.execute({
      userId: user.id,
      principal: user,
      id,
    });
    return { success: true };
  }
}

@ApiTags('ナレッジグラフ')
@ApiBearerAuth()
@ProjectScopedAccess()
@UseGuards(ProjectAccessGuard)
@Controller('knowledge-document-pages')
export class KnowledgeDocumentPageController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly projectAccess: ProjectAccessService,
    private readonly jobService: JobService,
  ) {}

  @Post(':id/retry')
  @HttpCode(HttpStatus.ACCEPTED)
  @ApiOperation({ summary: '失敗したページ／スライドだけを再実行' })
  @ApiParam({ name: 'id', description: 'ページID' })
  @ApiResponse({ status: 202, description: 'ページ子ジョブの再起票成功' })
  @ApiResponse({ status: 400, description: '失敗ページ以外は再実行不可' })
  @ApiResponse({ status: 404, description: 'ページが見つかりません' })
  async retry(
    @CurrentUser() user: CurrentUserPayload,
    @Param('id') id: string,
  ) {
    const page = await this.prisma.knowledgeDocumentPage.findUnique({
      where: { id },
      include: {
        job: {
          include: {
            parent: {
              select: {
                id: true,
                projectId: true,
                parentJobId: true,
                type: true,
              },
            },
          },
        },
      },
    });
    if (!page) throw new EntityNotFoundError('KnowledgeDocumentPage', id);
    await this.projectAccess.assertPrincipalAccess(user, page.projectId, 'edit');
    const job = page.job;
    const parent = job?.parent;
    if (
      page.status !== 'FAILED' ||
      !page.jobId ||
      !job ||
      job.id !== page.jobId ||
      job.status !== 'FAILED' ||
      job.type !== 'KG_INGEST_PAGE' ||
      job.projectId !== page.projectId ||
      !job.parentJobId ||
      !parent ||
      parent.id !== job.parentJobId ||
      parent.projectId !== page.projectId ||
      parent.parentJobId !== null ||
      parent.type !== 'KG_INGEST_FILE'
    ) {
      throw new BadRequestException(
        'FAILED のページ子ジョブだけ再実行できます',
      );
    }
    return this.jobService.retry(job.id);
  }
}

@ApiTags('ナレッジグラフ')
@ApiBearerAuth()
@ProjectScopedAccess()
@UseGuards(ProjectAccessGuard)
@Controller('knowledge-relations')
export class KnowledgeRelationController {
  constructor(
    private readonly updateKnowledgeRelationUseCase: UpdateKnowledgeRelationUseCase,
    private readonly deleteKnowledgeRelationUseCase: DeleteKnowledgeRelationUseCase,
  ) {}

  @Patch(':id')
  @ApiOperation({ summary: 'ナレッジ関係（エッジ）更新（label / type）' })
  @ApiParam({ name: 'id', description: '関係ID' })
  @ApiResponse({ status: 404, description: '関係が見つかりません' })
  async update(
    @CurrentUser() user: CurrentUserPayload,
    @Param('id') id: string,
    @Body() dto: UpdateKnowledgeRelationDto,
  ): Promise<KnowledgeEdgeOutput> {
    return this.updateKnowledgeRelationUseCase.execute({
      userId: user.id,
      principal: user,
      id,
      label: dto.label,
      type: dto.type,
    });
  }

  @Delete(':id')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'ナレッジ関係（エッジ）削除' })
  @ApiParam({ name: 'id', description: '関係ID' })
  @ApiResponse({ status: 404, description: '関係が見つかりません' })
  async remove(
    @CurrentUser() user: CurrentUserPayload,
    @Param('id') id: string,
  ): Promise<{ success: boolean }> {
    await this.deleteKnowledgeRelationUseCase.execute({
      userId: user.id,
      principal: user,
      id,
    });
    return { success: true };
  }
}
