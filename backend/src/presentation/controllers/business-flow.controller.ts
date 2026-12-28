import {
  Controller,
  Get,
  Post,
  Put,
  Patch,
  Delete,
  Body,
  Param,
  Query,
  Inject,
  Headers,
  HttpException,
  HttpCode,
  HttpStatus,
  BadRequestException,
  UseGuards,
} from '@nestjs/common';
import { ApiTags, ApiOperation, ApiBearerAuth, ApiProperty, ApiParam, ApiQuery } from '@nestjs/swagger';
import {
  IsString,
  IsOptional,
  IsNumber,
  IsIn,
  IsObject,
  IsArray,
  ArrayMaxSize,
  ValidateNested,
  Min,
  Max,
} from 'class-validator';
import { Type } from 'class-transformer';
import {
  CreateNodeLinkUseCase,
  GetNodeLinksUseCase,
  DeleteNodeLinkUseCase,
  CreateNodeChildFlowUseCase,
  GetFlowTreeUseCase,
  FLOW_NODE_TYPES,
  FLOW_ROLE_TYPES,
  ParsedFlowchart,
  checkFlowGraph,
  loadPageImages,
  loadFlowGraphContext,
  mergeFlowchartEdges,
  normalizeNodeScreens,
  type PageImages,
  parseMermaidFlowchart,
  toMermaidFlowchart,
  persistFlowGraph,
  validateFlowGraph,
} from '../../application';
import { CurrentUser, CurrentUserPayload } from '../decorators';
import {
  BUSINESS_FLOW_REPOSITORY,
  IBusinessFlowRepository,
  FLOW_NODE_REPOSITORY,
  IFlowNodeRepository,
  CRUD_MAPPING_REPOSITORY,
  ICrudMappingRepository,
  PROJECT_REPOSITORY,
  ProjectRepository,
  ORGANIZATION_REPOSITORY,
  OrganizationRepository,
  BusinessFlow,
  FlowNode,
  FlowEdge,
  EntityNotFoundError,
  ForbiddenError,
} from '../../domain';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../infrastructure/persistence/prisma/prisma.service';
import { ClaudeService } from '../../infrastructure/services/claude.service';
import { CompanyKeyService } from '../../infrastructure/services/company-key.service';
import { buildProjectContextText } from '../../infrastructure/services/project-context.util';
import { v4 as uuid } from 'uuid';
import { Public } from '../decorators/public.decorator';
import { ShareLinkService } from '../../infrastructure/services/share-link.service';
import { ProjectScopedAccess } from '../decorators/project-scoped-access.decorator';
import { ProjectAccessGuard } from '../guards/project-access.guard';
import { ProjectAccessService } from '../../infrastructure/services/project-access.service';
import { deleteGeneratedDfdNodes } from '../../infrastructure/persistence/generated-dfd-nodes';
import { assertProjectReferences } from '../../application/use-cases/assert-project-references';
import { assertAsisFlowBelongsToProject } from '../../application/use-cases/tobe-vision/create-tobe-vision.use-case';
import { collectRestoreRefIds, pruneRestoreRefs, type NodeRestoreRefs } from './flow-restore.util';

/** 矢印が出入りするノードの辺。null は「自動」（ノードの位置関係から描画時に決まる）。 */
const HANDLE_SIDES = ['top', 'right', 'bottom', 'left'];

// DTOs
class CreateBusinessFlowDto {
  @IsString()
  projectId: string;

  @IsString()
  name: string;

  @IsOptional()
  @IsString()
  description?: string;

  @IsOptional()
  @IsString()
  parentId?: string;

  @IsOptional()
  @IsIn(['ASIS', 'TOBE'])
  kind?: 'ASIS' | 'TOBE';

  @IsOptional()
  @IsIn(['HYPOTHESIS', 'CONFIRMED'])
  confidence?: 'HYPOTHESIS' | 'CONFIRMED';

  @IsOptional()
  @IsString()
  subProjectId?: string | null;

  @ApiProperty({ description: '対応するASISフローID', required: false, nullable: true })
  @IsOptional()
  @IsString()
  asisFlowId?: string | null;

  @ApiProperty({ description: 'フローフォルダID', required: false, nullable: true })
  @IsOptional()
  @IsString()
  folderId?: string | null;
}

class UpdateBusinessFlowDto {
  @IsOptional()
  @IsString()
  name?: string;

  @IsOptional()
  @IsString()
  description?: string;

  @IsOptional()
  @IsIn(['ASIS', 'TOBE'])
  kind?: 'ASIS' | 'TOBE';

  @IsOptional()
  @IsIn(['HYPOTHESIS', 'CONFIRMED'])
  confidence?: 'HYPOTHESIS' | 'CONFIRMED';

  @IsOptional()
  @IsString()
  subProjectId?: string | null;

  @ApiProperty({ description: '対応するASISフローID', required: false, nullable: true })
  @IsOptional()
  @IsString()
  asisFlowId?: string | null;

  @ApiProperty({ description: 'フローフォルダID', required: false, nullable: true })
  @IsOptional()
  @IsString()
  folderId?: string | null;

  @ApiProperty({
    description: 'ロール別スイムレーン高さの手動オーバーライド（{ [roleId]: height }）',
    required: false,
  })
  @IsOptional()
  @IsObject()
  laneHeights?: Record<string, number>;
}

class SetFlowStakeholdersDto {
  @ApiProperty({ description: '担当者(ステークホルダー)IDの配列（置き換え）', type: [String] })
  @IsArray()
  @IsString({ each: true })
  stakeholderIds: string[];
}

class CreateFlowNodeDto {
  @ApiProperty({ description: 'ノード種別', enum: FLOW_NODE_TYPES, required: false })
  @IsOptional()
  @IsIn(FLOW_NODE_TYPES)
  type?: string;

  @IsString()
  label: string;

  @IsOptional()
  @IsString()
  description?: string;

  @ApiProperty({ description: 'X座標。省略すると自動配置', required: false })
  @IsOptional()
  @IsNumber()
  positionX?: number;

  @ApiProperty({ description: 'Y座標。省略すると自動配置', required: false })
  @IsOptional()
  @IsNumber()
  positionY?: number;

  @IsOptional()
  @IsString()
  roleId?: string;

  @ApiProperty({ description: '処理時間', required: false, nullable: true })
  @IsOptional()
  @IsString()
  processingTime?: string | null;

  @ApiProperty({ description: '対応数', required: false, nullable: true })
  @IsOptional()
  @IsString()
  handledCount?: string | null;

  @ApiProperty({ description: '補足', required: false, nullable: true })
  @IsOptional()
  @IsString()
  supplement?: string | null;
}

class UpdateFlowNodeDto {
  @ApiProperty({ description: 'ノード種別', enum: FLOW_NODE_TYPES, required: false })
  @IsOptional()
  @IsIn(FLOW_NODE_TYPES)
  type?: string;

  @IsOptional()
  @IsString()
  label?: string;

  @IsOptional()
  @IsString()
  description?: string;

  @IsOptional()
  @IsNumber()
  positionX?: number;

  @IsOptional()
  @IsNumber()
  positionY?: number;

  @ApiProperty({ description: 'ノード幅（手動リサイズの永続化）', required: false, nullable: true })
  @IsOptional()
  @IsNumber()
  width?: number | null;

  @ApiProperty({ description: 'ノード高さ（手動リサイズの永続化）', required: false, nullable: true })
  @IsOptional()
  @IsNumber()
  height?: number | null;

  @ApiProperty({ description: '担当ロールID（null で未割当）', required: false, nullable: true })
  @IsOptional()
  @IsString()
  roleId?: string;

  @IsOptional()
  @IsNumber()
  order?: number;

  @IsOptional()
  @IsObject()
  metadata?: Record<string, unknown>;

  @ApiProperty({ description: '処理時間', required: false, nullable: true })
  @IsOptional()
  @IsString()
  processingTime?: string | null;

  @ApiProperty({ description: '対応数', required: false, nullable: true })
  @IsOptional()
  @IsString()
  handledCount?: string | null;

  @ApiProperty({ description: '補足', required: false, nullable: true })
  @IsOptional()
  @IsString()
  supplement?: string | null;
}

class NodePositionItemDto {
  @IsString()
  id: string;

  @IsNumber()
  positionX: number;

  @IsNumber()
  positionY: number;

  @ApiProperty({ required: false, nullable: true })
  @IsOptional()
  @IsString()
  roleId?: string | null;

  @IsOptional()
  @IsNumber()
  order?: number;
}

class EdgeHandleItemDto {
  @IsString()
  id: string;

  @ApiProperty({ description: '接続元ノードのハンドル（接続辺）', required: false, nullable: true })
  @IsOptional()
  @IsString()
  sourceHandle?: string | null;

  @ApiProperty({ description: '接続先ノードのハンドル（接続辺）', required: false, nullable: true })
  @IsOptional()
  @IsString()
  targetHandle?: string | null;
}

class UpdateNodePositionsDto {
  @ApiProperty({ type: [NodePositionItemDto] })
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => NodePositionItemDto)
  positions: NodePositionItemDto[];

  @ApiProperty({
    type: [EdgeHandleItemDto],
    required: false,
    description:
      '整形が算出した各エッジの最近接サイド接続ハンドル（任意）。指定があれば同一リクエストで sourceHandle/targetHandle を更新する。',
  })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => EdgeHandleItemDto)
  edges?: EdgeHandleItemDto[];
}

class CreateFlowEdgeDto {
  @IsString()
  sourceNodeId: string;

  @IsString()
  targetNodeId: string;

  @ApiProperty({
    description: '接続元ノードの接続辺。省略 / null で自動（位置関係から決まる）',
    enum: HANDLE_SIDES,
    required: false,
    nullable: true,
  })
  @IsOptional()
  @IsIn(HANDLE_SIDES)
  sourceHandle?: string | null;

  @ApiProperty({
    description: '接続先ノードの接続辺。省略 / null で自動（位置関係から決まる）',
    enum: HANDLE_SIDES,
    required: false,
    nullable: true,
  })
  @IsOptional()
  @IsIn(HANDLE_SIDES)
  targetHandle?: string | null;

  @IsOptional()
  @IsString()
  label?: string;

  @IsOptional()
  @IsString()
  condition?: string;

  @ApiProperty({
    description: 'この矢印上を流れるデータ（情報種別マスタID）',
    required: false,
    nullable: true,
  })
  @IsOptional()
  @IsString()
  informationTypeId?: string | null;

  @ApiProperty({ description: '線の形状 smoothstep|bezier|straight', required: false, nullable: true })
  @IsOptional()
  @IsString()
  pathStyle?: string | null;

  @ApiProperty({ description: 'ラベルのパス上位置(0-1)', required: false, nullable: true })
  @IsOptional()
  @IsNumber()
  labelT?: number | null;

  @ApiProperty({ description: '運ぶ情報チップのパス上位置(0-1)', required: false, nullable: true })
  @IsOptional()
  @IsNumber()
  infoT?: number | null;
}

class UpdateFlowEdgeDto {
  @ApiProperty({ description: '接続元ノードID（再接続用）', required: false })
  @IsOptional()
  @IsString()
  sourceNodeId?: string;

  @ApiProperty({ description: '接続先ノードID（再接続用）', required: false })
  @IsOptional()
  @IsString()
  targetNodeId?: string;

  @ApiProperty({
    description: '接続元ノードの接続辺。省略 / null で自動（位置関係から決まる）',
    enum: HANDLE_SIDES,
    required: false,
    nullable: true,
  })
  @IsOptional()
  @IsIn(HANDLE_SIDES)
  sourceHandle?: string | null;

  @ApiProperty({
    description: '接続先ノードの接続辺。省略 / null で自動（位置関係から決まる）',
    enum: HANDLE_SIDES,
    required: false,
    nullable: true,
  })
  @IsOptional()
  @IsIn(HANDLE_SIDES)
  targetHandle?: string | null;

  @ApiProperty({ description: 'ラベル（null で消す）', required: false, nullable: true })
  @IsOptional()
  @IsString()
  label?: string;

  @ApiProperty({ description: '分岐条件（null で消す）', required: false, nullable: true })
  @IsOptional()
  @IsString()
  condition?: string;

  @ApiProperty({
    description: 'この矢印上を流れるデータ（情報種別マスタID）',
    required: false,
    nullable: true,
  })
  @IsOptional()
  @IsString()
  informationTypeId?: string | null;

  @ApiProperty({ description: '線の形状 smoothstep|bezier|straight', required: false, nullable: true })
  @IsOptional()
  @IsString()
  pathStyle?: string | null;

  @ApiProperty({ description: 'ラベルのパス上位置(0-1)', required: false, nullable: true })
  @IsOptional()
  @IsNumber()
  labelT?: number | null;

  @ApiProperty({ description: '運ぶ情報チップのパス上位置(0-1)', required: false, nullable: true })
  @IsOptional()
  @IsNumber()
  infoT?: number | null;
}

class CreateChildFlowDto {
  @IsOptional()
  @IsString()
  name?: string;

  @IsOptional()
  @IsString()
  description?: string;
}

class ImportFlowMermaidDto {
  @IsOptional()
  @IsString()
  mermaid?: string;

  // 自然言語の業務説明から生成する場合に指定（mermaid と排他。どちらか必須）
  @IsOptional()
  @IsString()
  description?: string;

  @IsOptional()
  @IsIn(['ASIS', 'TOBE'])
  flowKind?: 'ASIS' | 'TOBE';
}

class NodeScreenItemDto {
  @ApiProperty({
    description: '画面の slug（例: /orders/new）。ページ別スクリーンショットの slug と対応',
  })
  @IsString()
  slug: string;

  @ApiProperty({ description: '画面名', required: false, nullable: true })
  @IsOptional()
  @IsString()
  label?: string | null;
}

class ReplaceNodeScreensDto {
  @ApiProperty({ type: [NodeScreenItemDto] })
  @IsArray()
  @ArrayMaxSize(50)
  @ValidateNested({ each: true })
  @Type(() => NodeScreenItemDto)
  screens: NodeScreenItemDto[];
}

class FlowGraphRoleDto {
  @IsString()
  name: string;

  @IsOptional()
  @IsIn(FLOW_ROLE_TYPES)
  type?: string;
}

class FlowGraphNodeDto {
  @ApiProperty({ description: 'リクエスト内での参照名（edges の from / to で使う）' })
  @IsString()
  key: string;

  @IsString()
  label: string;

  @ApiProperty({ enum: FLOW_NODE_TYPES, required: false })
  @IsOptional()
  @IsIn(FLOW_NODE_TYPES)
  type?: string;

  @IsOptional()
  @IsString()
  roleId?: string | null;

  @ApiProperty({ description: 'ロール名。プロジェクトに無ければ作成する', required: false })
  @IsOptional()
  @IsString()
  roleName?: string | null;

  @IsOptional()
  @IsString()
  description?: string | null;

  @IsOptional()
  @IsString()
  processingTime?: string | null;

  @IsOptional()
  @IsString()
  handledCount?: string | null;

  @IsOptional()
  @IsString()
  supplement?: string | null;

  @ApiProperty({ type: [NodeScreenItemDto], required: false })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(50)
  @ValidateNested({ each: true })
  @Type(() => NodeScreenItemDto)
  screens?: NodeScreenItemDto[];
}

class FlowGraphEdgeDto {
  @ApiProperty({ description: '矢印の起点。nodes の key または既存ノードID' })
  @IsString()
  from: string;

  @ApiProperty({ description: '矢印の先。nodes の key または既存ノードID' })
  @IsString()
  to: string;

  @IsOptional()
  @IsString()
  label?: string | null;

  @IsOptional()
  @IsString()
  condition?: string | null;

  @IsOptional()
  @IsString()
  informationTypeId?: string | null;
}

class ImportFlowGraphDto {
  @ApiProperty({ type: [FlowGraphRoleDto], required: false })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => FlowGraphRoleDto)
  roles?: FlowGraphRoleDto[];

  @ApiProperty({ type: [FlowGraphNodeDto] })
  @IsArray()
  @ArrayMaxSize(500)
  @ValidateNested({ each: true })
  @Type(() => FlowGraphNodeDto)
  nodes: FlowGraphNodeDto[];

  @ApiProperty({ type: [FlowGraphEdgeDto] })
  @IsArray()
  @ArrayMaxSize(1000)
  @ValidateNested({ each: true })
  @Type(() => FlowGraphEdgeDto)
  edges: FlowGraphEdgeDto[];
}

class CreateNodeLinkDto {
  @ApiProperty({ description: 'リンク方向', enum: ['INPUT', 'OUTPUT'] })
  @IsIn(['INPUT', 'OUTPUT'])
  direction: 'INPUT' | 'OUTPUT';

  @ApiProperty({ description: '接続先フローID' })
  @IsString()
  targetFlowId: string;

  @ApiProperty({ description: '接続先ノードID（任意）', required: false, nullable: true })
  @IsOptional()
  @IsString()
  targetNodeId?: string | null;

  @ApiProperty({ description: 'リンクラベル（任意）', required: false, nullable: true })
  @IsOptional()
  @IsString()
  label?: string | null;
}

class CreateNodeChildFlowDto {
  @ApiProperty({ description: '子フロー名（省略時はノードラベル+" 詳細"）', required: false })
  @IsOptional()
  @IsString()
  name?: string;
}

class NodeInformationLinkItemDto {
  @ApiProperty({ description: '情報種別マスタID' })
  @IsString()
  informationTypeId: string;

  @ApiProperty({ description: 'リンク方向', enum: ['INPUT', 'OUTPUT'] })
  @IsIn(['INPUT', 'OUTPUT'])
  direction: 'INPUT' | 'OUTPUT';

  @ApiProperty({ description: '並び順', required: false })
  @IsOptional()
  @IsNumber()
  order?: number;
}

class ReplaceNodeInformationLinksDto {
  @ApiProperty({ type: [NodeInformationLinkItemDto] })
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => NodeInformationLinkItemDto)
  links: NodeInformationLinkItemDto[];
}

// ===== Undo/Redo restore / snapshots DTOs =====

class RestoreNodeInformationLinkDto {
  @IsString()
  informationTypeId: string;

  @IsIn(['INPUT', 'OUTPUT'])
  direction: 'INPUT' | 'OUTPUT';

  @IsOptional()
  @IsNumber()
  order?: number;
}

class RestoreNodeLinkDto {
  @IsIn(['INPUT', 'OUTPUT'])
  direction: 'INPUT' | 'OUTPUT';

  @IsString()
  targetFlowId: string;

  @IsOptional()
  @IsString()
  targetNodeId?: string | null;

  @IsOptional()
  @IsString()
  label?: string | null;

  @IsOptional()
  @IsNumber()
  order?: number;
}

class RestoreNodeAttachmentDto {
  @IsString()
  attachmentId: string;

  @IsOptional()
  @IsNumber()
  order?: number;

  @IsOptional()
  @IsString()
  caption?: string | null;
}

/** ノードの削除と一緒に外れる紐づけ（GET フロー詳細の nodes[].restoreRefs をそのまま送り返す）。 */
class NodeRestoreRefsDto implements NodeRestoreRefs {
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => RestoreNodeAttachmentDto)
  attachments?: RestoreNodeAttachmentDto[];

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  knowledgeNodeIds?: string[];

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  crudMappingIds?: string[];

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  inboundLinkIds?: string[];
}

class RestoreEdgeApiLinkDto {
  @IsString()
  apiEndpointId: string;
}

class RestoreNodeDto {
  @IsString()
  id: string;

  @IsOptional()
  @IsString()
  type?: string;

  @IsString()
  label: string;

  @IsOptional()
  @IsNumber()
  positionX?: number;

  @IsOptional()
  @IsNumber()
  positionY?: number;

  // 手動リサイズ後の描画サイズ（null=既定サイズへ戻す / 未指定=現値維持）。
  // リサイズを Undo/Redo で戻せるようスナップショットに含める。
  @ApiProperty({ description: 'ノード幅', required: false, nullable: true })
  @IsOptional()
  @IsNumber()
  width?: number | null;

  @ApiProperty({ description: 'ノード高さ', required: false, nullable: true })
  @IsOptional()
  @IsNumber()
  height?: number | null;

  @IsOptional()
  @IsNumber()
  order?: number;

  @IsOptional()
  @IsString()
  roleId?: string | null;

  @IsOptional()
  @IsString()
  processingTime?: string | null;

  @IsOptional()
  @IsString()
  handledCount?: string | null;

  @IsOptional()
  @IsString()
  supplement?: string | null;

  @IsOptional()
  @IsObject()
  metadata?: Record<string, unknown>;

  @IsOptional()
  @IsString()
  childFlowId?: string | null;

  @ApiProperty({ type: [RestoreNodeInformationLinkDto], required: false })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => RestoreNodeInformationLinkDto)
  informationLinks?: RestoreNodeInformationLinkDto[];

  // 画面の紐づけ（未指定=現値維持。旧スナップショットは持たない）
  @ApiProperty({ type: [NodeScreenItemDto], required: false })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => NodeScreenItemDto)
  screens?: NodeScreenItemDto[];

  // 以下も未指定=現値維持（旧スナップショットは持たない）
  @ApiProperty({ description: '説明', required: false, nullable: true })
  @IsOptional()
  @IsString()
  description?: string | null;

  @ApiProperty({ type: [RestoreNodeLinkDto], description: 'フロー間の連携', required: false })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => RestoreNodeLinkDto)
  links?: RestoreNodeLinkDto[];

  @ApiProperty({
    type: NodeRestoreRefsDto,
    description: '削除で外れる紐づけ。削除済みのノードを作り直すときだけ付け直す',
    required: false,
  })
  @IsOptional()
  @ValidateNested()
  @Type(() => NodeRestoreRefsDto)
  restoreRefs?: NodeRestoreRefsDto;
}

class RestoreEdgeDto {
  @IsString()
  id: string;

  @IsString()
  sourceNodeId: string;

  @IsString()
  targetNodeId: string;

  @IsOptional()
  @IsString()
  sourceHandle?: string | null;

  @IsOptional()
  @IsString()
  targetHandle?: string | null;

  @IsOptional()
  @IsString()
  label?: string | null;

  @IsOptional()
  @IsString()
  condition?: string | null;

  @IsOptional()
  @IsString()
  informationTypeId?: string | null;

  @IsOptional()
  @IsString()
  pathStyle?: string | null;

  @IsOptional()
  @IsNumber()
  labelT?: number | null;

  @IsOptional()
  @IsNumber()
  infoT?: number | null;

  // 矢印に紐づく API（未指定=現値維持）
  @ApiProperty({ type: [RestoreEdgeApiLinkDto], required: false })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => RestoreEdgeApiLinkDto)
  apiLinks?: RestoreEdgeApiLinkDto[];
}

class RestoreFlowDto {
  @ApiProperty({ type: [RestoreNodeDto] })
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => RestoreNodeDto)
  nodes: RestoreNodeDto[];

  @ApiProperty({ type: [RestoreEdgeDto] })
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => RestoreEdgeDto)
  edges: RestoreEdgeDto[];
}

class CreateFlowSnapshotDto {
  @ApiProperty({ description: 'スナップショットの表示ラベル（任意）', required: false })
  @IsOptional()
  @IsString()
  label?: string;

  @ApiProperty({ description: 'フロー編集状態の JSON（nodes/edges 等）' })
  @IsObject()
  data: Record<string, unknown>;
}

// ===== 注釈（付箋・コメント）DTOs =====

class CreateFlowAnnotationDto {
  @ApiProperty({
    description: '注釈種別',
    enum: ['STICKY', 'COMMENT', 'ICON', 'SCOPE'],
    required: false,
  })
  @IsOptional()
  @IsIn(['STICKY', 'COMMENT', 'ICON', 'SCOPE'])
  kind?: 'STICKY' | 'COMMENT' | 'ICON' | 'SCOPE';

  @IsOptional()
  @IsString()
  text?: string;

  @IsOptional()
  @IsNumber()
  positionX?: number;

  @IsOptional()
  @IsNumber()
  positionY?: number;

  @ApiProperty({ description: '幅（手動リサイズの永続化）', required: false, nullable: true })
  @IsOptional()
  @IsNumber()
  width?: number | null;

  @ApiProperty({ description: '高さ（手動リサイズの永続化）', required: false, nullable: true })
  @IsOptional()
  @IsNumber()
  height?: number | null;

  @ApiProperty({ description: '色（任意）', required: false, nullable: true })
  @IsOptional()
  @IsString()
  color?: string | null;

  @ApiProperty({ description: 'アイコン名（kind=ICONのとき）', required: false, nullable: true })
  @IsOptional()
  @IsString()
  icon?: string | null;

  @ApiProperty({
    description: '枠線スタイル（kind=SCOPEのとき）',
    enum: ['dashed', 'solid'],
    required: false,
    nullable: true,
  })
  @IsOptional()
  @IsIn(['dashed', 'solid'])
  borderStyle?: 'dashed' | 'solid' | null;

  @ApiProperty({
    description: '背景塗りの不透明度 0〜1（kind=SCOPEのとき）',
    required: false,
    nullable: true,
  })
  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(1)
  fillOpacity?: number | null;
}

class UpdateFlowAnnotationDto {
  @ApiProperty({
    description: '注釈種別',
    enum: ['STICKY', 'COMMENT', 'ICON', 'SCOPE'],
    required: false,
  })
  @IsOptional()
  @IsIn(['STICKY', 'COMMENT', 'ICON', 'SCOPE'])
  kind?: 'STICKY' | 'COMMENT' | 'ICON' | 'SCOPE';

  @IsOptional()
  @IsString()
  text?: string;

  @IsOptional()
  @IsNumber()
  positionX?: number;

  @IsOptional()
  @IsNumber()
  positionY?: number;

  @ApiProperty({ description: '幅（手動リサイズの永続化）', required: false, nullable: true })
  @IsOptional()
  @IsNumber()
  width?: number | null;

  @ApiProperty({ description: '高さ（手動リサイズの永続化）', required: false, nullable: true })
  @IsOptional()
  @IsNumber()
  height?: number | null;

  @ApiProperty({ description: '色（任意）', required: false, nullable: true })
  @IsOptional()
  @IsString()
  color?: string | null;

  @ApiProperty({ description: 'アイコン名（kind=ICONのとき）', required: false, nullable: true })
  @IsOptional()
  @IsString()
  icon?: string | null;

  @ApiProperty({
    description: '枠線スタイル（kind=SCOPEのとき）',
    enum: ['dashed', 'solid'],
    required: false,
    nullable: true,
  })
  @IsOptional()
  @IsIn(['dashed', 'solid'])
  borderStyle?: 'dashed' | 'solid' | null;

  @ApiProperty({
    description: '背景塗りの不透明度 0〜1（kind=SCOPEのとき）',
    required: false,
    nullable: true,
  })
  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(1)
  fillOpacity?: number | null;
}

@ApiTags('Business Flows')
@ApiBearerAuth()
@ProjectScopedAccess()
@UseGuards(ProjectAccessGuard)
@Controller('business-flows')
export class BusinessFlowController {
  constructor(
    @Inject(BUSINESS_FLOW_REPOSITORY)
    private readonly flowRepository: IBusinessFlowRepository,
    @Inject(FLOW_NODE_REPOSITORY)
    private readonly nodeRepository: IFlowNodeRepository,
    @Inject(CRUD_MAPPING_REPOSITORY)
    private readonly crudMappingRepository: ICrudMappingRepository,
    @Inject(PROJECT_REPOSITORY)
    private readonly projectRepository: ProjectRepository,
    @Inject(ORGANIZATION_REPOSITORY)
    private readonly organizationRepository: OrganizationRepository,
    private readonly prisma: PrismaService,
    private readonly claudeService: ClaudeService,
    private readonly companyKeyService: CompanyKeyService,
    private readonly shareLinkService: ShareLinkService,
    private readonly createNodeLinkUseCase: CreateNodeLinkUseCase,
    private readonly getNodeLinksUseCase: GetNodeLinksUseCase,
    private readonly deleteNodeLinkUseCase: DeleteNodeLinkUseCase,
    private readonly createNodeChildFlowUseCase: CreateNodeChildFlowUseCase,
    private readonly getFlowTreeUseCase: GetFlowTreeUseCase,
    private readonly projectAccess: ProjectAccessService,
  ) {}

  @Get('project/:projectId')
  @ApiOperation({ summary: 'プロジェクトのルートフロー一覧を取得' })
  async getRootFlows(@Param('projectId') projectId: string) {
    const flows = await this.flowRepository.findRootFlowsByProjectId(projectId);
    return flows.map((f) => this.toResponse(f));
  }

  @Get('project/:projectId/all')
  @ApiOperation({ summary: 'プロジェクトの全フロー一覧を取得（階層含む）' })
  async getAllFlows(@Param('projectId') projectId: string) {
    const flows = await this.flowRepository.findByProjectId(projectId);
    const rows = await this.prisma.flowStakeholder.findMany({
      where: { flow: { projectId } },
      include: { stakeholder: { select: { id: true, name: true } } },
      orderBy: { order: 'asc' },
    });
    const byFlow = new Map<string, { stakeholderId: string; name: string; order: number }[]>();
    for (const r of rows) {
      const arr = byFlow.get(r.flowId) ?? [];
      arr.push({ stakeholderId: r.stakeholderId, name: r.stakeholder.name, order: r.order });
      byFlow.set(r.flowId, arr);
    }
    return flows.map((f) => ({ ...this.toResponse(f), assignees: byFlow.get(f.id) ?? [] }));
  }

  @Put(':flowId/stakeholders')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: '業務フローの担当者(ステークホルダー)を設定（置き替え）' })
  @ApiParam({ name: 'flowId', description: '業務フローID' })
  async setStakeholders(
    @CurrentUser() user: CurrentUserPayload,
    @Param('flowId') flowId: string,
    @Body() dto: SetFlowStakeholdersDto,
  ) {
    const flow = await this.assertFlowMembership(flowId, user, 'edit');
    const uniqueIds = Array.from(new Set(dto.stakeholderIds ?? []));
    if (uniqueIds.length > 0) {
      const found = await this.prisma.stakeholder.findMany({
        where: { id: { in: uniqueIds }, projectId: flow.projectId },
        select: { id: true },
      });
      if (found.length !== uniqueIds.length) {
        throw new BadRequestException('担当者に無効なステークホルダーが含まれています');
      }
    }
    await this.prisma.$transaction([
      this.prisma.flowStakeholder.deleteMany({ where: { flowId } }),
      ...(uniqueIds.length > 0
        ? [
            this.prisma.flowStakeholder.createMany({
              data: uniqueIds.map((stakeholderId, i) => ({ flowId, stakeholderId, order: i })),
              skipDuplicates: true,
            }),
          ]
        : []),
    ]);
    return { assignees: await this.loadFlowAssignees(flowId) };
  }

  /** 業務フローの担当者一覧（order 昇順, name 解決済み）。 */
  private async loadFlowAssignees(flowId: string) {
    const rows = await this.prisma.flowStakeholder.findMany({
      where: { flowId },
      include: { stakeholder: { select: { id: true, name: true } } },
      orderBy: { order: 'asc' },
    });
    return rows.map((r) => ({
      stakeholderId: r.stakeholderId,
      name: r.stakeholder.name,
      order: r.order,
    }));
  }

  @Get('project/:projectId/tree')
  @ApiOperation({
    summary:
      'プロジェクト全体のフローツリー（親子階層マップ用のフラット配列）を取得',
  })
  async getFlowTree(
    @CurrentUser() user: CurrentUserPayload,
    @Param('projectId') projectId: string,
  ) {
    return this.getFlowTreeUseCase.execute({
      userId: user.id,
      projectId,
    });
  }

  @Get(':id')
  @ApiOperation({ summary: 'フロー詳細を取得（ノード・エッジ含む）' })
  async getById(
    @CurrentUser() user: CurrentUserPayload,
    @Param('id') id: string,
  ) {
    await this.assertFlowMembership(id, user, 'view');
    return this.loadFlowFull(id);
  }

  /**
   * フロー詳細（ノード・エッジ・子・パンくず・担当者）を組み立てる内部ヘルパー。
   * 認可は呼び出し側で済ませること（@Public な共有閲覧・edit 済みの書込後 GET から呼ばれる）。
   */
  private async loadFlowFull(id: string, options: { includeScreens?: boolean } = {}) {
    const includeScreens = options.includeScreens ?? true;
    const flow = await this.flowRepository.findById(id);
    if (!flow) {
      throw new EntityNotFoundError('BusinessFlow', id);
    }

    // ノードとエッジを取得（クロスフロー入出力リンクも含める）
    const nodes = await this.prisma.flowNode.findMany({
      where: { flowId: id },
      include: {
        role: true,
        childFlow: true,
        links: {
          include: {
            targetFlow: { select: { id: true, name: true } },
            targetNode: { select: { id: true, label: true } },
          },
          orderBy: { order: 'asc' },
        },
        informationLinks: {
          include: {
            informationType: { select: { id: true, name: true, category: true } },
          },
          orderBy: { order: 'asc' },
        },
        screens: { orderBy: { order: 'asc' } },
        crudMappings: { select: { id: true } },
        linkTargets: { select: { id: true } },
      },
      orderBy: { createdAt: 'asc' },
    });
    // 削除の Undo で付け直す紐づけ。画面と同じく共有リンクの閲覧者には見せない。
    const restoreRefsByNode = includeScreens
      ? await this.loadNodeRestoreRefs(nodes)
      : new Map<string, NodeRestoreRefs>();
    const pageImages = await loadPageImages(
      this.prisma,
      flow.projectId,
      includeScreens ? nodes.flatMap((n) => n.screens.map((s) => s.slug)) : [],
    );

    const edges = await this.prisma.flowEdge.findMany({
      where: { flowId: id },
      include: {
        informationType: { select: { id: true, name: true, category: true } },
        apiLinks: {
          include: {
            apiEndpoint: {
              select: { id: true, method: true, path: true, summary: true },
            },
          },
          orderBy: { order: 'asc' },
        },
      },
      orderBy: { createdAt: 'asc' },
    });

    // 子フロー一覧
    const children = await this.flowRepository.findChildrenByParentId(id);

    // パンくず用の親フロー階層を取得
    const breadcrumbs = await this.getBreadcrumbs(flow);

    const assignees = await this.loadFlowAssignees(id);

    return {
      ...this.toResponse(flow),
      nodes: nodes.map((n) => ({
        id: n.id,
        flowId: n.flowId,
        type: n.type,
        label: n.label,
        description: n.description,
        positionX: n.positionX,
        positionY: n.positionY,
        width: n.width,
        height: n.height,
        order: n.order,
        roleId: n.roleId,
        role: n.role
          ? { id: n.role.id, name: n.role.name, color: n.role.color, type: n.role.type }
          : null,
        childFlowId: n.childFlowId,
        childFlow: n.childFlow
          ? { id: n.childFlow.id, name: n.childFlow.name }
          : null,
        hasChildFlow: !!n.childFlowId,
        links: n.links.map((l) => ({
          id: l.id,
          nodeId: l.nodeId,
          direction: l.direction,
          targetFlowId: l.targetFlowId,
          targetFlowName: l.targetFlow?.name ?? null,
          targetNodeId: l.targetNodeId,
          targetNodeLabel: l.targetNode?.label ?? null,
          label: l.label,
          order: l.order,
        })),
        informationLinks: n.informationLinks.map((il) => ({
          id: il.id,
          nodeId: il.nodeId,
          informationTypeId: il.informationTypeId,
          direction: il.direction,
          order: il.order,
          informationType: il.informationType
            ? {
                id: il.informationType.id,
                name: il.informationType.name,
                category: il.informationType.category,
              }
            : null,
        })),
        screens: includeScreens
          ? n.screens.map((s) => this.toScreenResponse(s, pageImages))
          : [],
        processingTime: n.processingTime,
        handledCount: n.handledCount,
        supplement: n.supplement,
        metadata: n.metadata,
        restoreRefs: restoreRefsByNode.get(n.id),
      })),
      edges: edges.map((e) => ({
        id: e.id,
        flowId: e.flowId,
        sourceNodeId: e.sourceNodeId,
        targetNodeId: e.targetNodeId,
        sourceHandle: e.sourceHandle,
        targetHandle: e.targetHandle,
        label: e.label,
        condition: e.condition,
        informationTypeId: e.informationTypeId,
        pathStyle: e.pathStyle,
        labelT: e.labelT,
        infoT: e.infoT,
        informationType: e.informationType
          ? {
              id: e.informationType.id,
              name: e.informationType.name,
              category: e.informationType.category,
            }
          : null,
        // この矢印に紐づくAPIエンドポイント（FlowEdgeApiLink）
        apiLinks: e.apiLinks.map((l) => ({
          id: l.id,
          apiEndpointId: l.apiEndpointId,
          method: l.apiEndpoint.method,
          path: l.apiEndpoint.path,
          summary: l.apiEndpoint.summary,
        })),
      })),
      children: children.map((c) => this.toResponse(c)),
      breadcrumbs,
      assignees,
    };
  }

  /** ノードを削除すると一緒に消える／外れる紐づけを、ノードごとに集める（何も無いノードは含めない）。 */
  private async loadNodeRestoreRefs(
    nodes: Array<{ id: string; crudMappings: { id: string }[]; linkTargets: { id: string }[] }>,
  ): Promise<Map<string, NodeRestoreRefs>> {
    const nodeIds = nodes.map((n) => n.id);
    if (nodeIds.length === 0) return new Map();
    const [attachments, knowledgeLinks] = await Promise.all([
      this.prisma.nodeAttachment.findMany({
        where: { nodeKind: 'FLOW_NODE', nodeId: { in: nodeIds } },
        select: { nodeId: true, attachmentId: true, order: true, caption: true },
        orderBy: { order: 'asc' },
      }),
      this.prisma.knowledgeNodeLink.findMany({
        where: { diagramKind: 'FLOW', diagramNodeId: { in: nodeIds } },
        select: { diagramNodeId: true, knowledgeNodeId: true },
      }),
    ]);
    const refs = new Map<string, NodeRestoreRefs>();
    for (const n of nodes) {
      const own: Required<NodeRestoreRefs> = {
        attachments: attachments
          .filter((a) => a.nodeId === n.id)
          .map(({ attachmentId, order, caption }) => ({ attachmentId, order, caption })),
        knowledgeNodeIds: knowledgeLinks
          .filter((l) => l.diagramNodeId === n.id)
          .map((l) => l.knowledgeNodeId),
        crudMappingIds: n.crudMappings.map((m) => m.id),
        inboundLinkIds: n.linkTargets.map((l) => l.id),
      };
      if (Object.values(own).some((list) => list.length > 0)) refs.set(n.id, own);
    }
    return refs;
  }

  // ===========================================
  // 共有リンク閲覧（発行/無効化は ShareLinkController が担う）
  // 画像出力の代替: ブラウザ描画（ベクタ）なので拡大しても劣化しない。
  // ===========================================

  /**
   * 共有トークンでフローを閲覧。@Public だが、scope=ORG のリンクは
   * ShareLinkService が Authorization ヘッダを検証して組織メンバーを要求する。
   * 図の描画に必要な flow 詳細（getById と同形）・ロール・注釈をまとめて返す。
   */
  @Public()
  @Get('shared/:token')
  @ApiOperation({ summary: '共有リンクから業務フローを閲覧' })
  async getSharedFlow(
    @Param('token') token: string,
    @Headers('authorization') authorization?: string,
  ) {
    const link = await this.shareLinkService.resolveViewableLink(
      'FLOW',
      token,
      authorization,
    );
    const row = await this.prisma.businessFlow.findUnique({
      where: { id: link.targetId },
      select: { id: true, projectId: true },
    });
    if (!row) {
      throw new EntityNotFoundError('SharedFlow', token);
    }

    const [flow, roles, annotations, project] = await Promise.all([
      // 社内画面の slug / スクリーンショットは共有リンクの閲覧者に見せない。
      this.loadFlowFull(row.id, { includeScreens: false }),
      this.prisma.role.findMany({
        where: { projectId: row.projectId },
        orderBy: [{ order: 'asc' }, { createdAt: 'asc' }],
      }),
      this.prisma.flowAnnotation.findMany({
        where: { flowId: row.id },
        orderBy: [{ order: 'asc' }, { createdAt: 'asc' }],
      }),
      this.prisma.project.findUnique({
        where: { id: row.projectId },
        select: { name: true },
      }),
    ]);

    return {
      flow,
      roles: roles.map((r) => ({
        id: r.id,
        name: r.name,
        color: r.color,
        type: r.type,
        order: r.order,
        laneHeight: r.laneHeight,
      })),
      annotations: annotations.map((a) => this.annotationToResponse(a)),
      projectName: project?.name ?? null,
    };
  }

  @Post()
  @ApiOperation({ summary: 'フローを作成' })
  async create(
    @CurrentUser() user: CurrentUserPayload,
    @Body() dto: CreateBusinessFlowDto,
  ) {
    await this.projectAccess.assertPrincipalAccess(user, dto.projectId, 'edit');
    await this.assertFlowReferences(dto.projectId, dto);
    let depth = 0;

    if (dto.parentId) {
      const parent = await this.flowRepository.findById(dto.parentId);
      if (parent?.projectId !== dto.projectId) {
        throw new EntityNotFoundError('BusinessFlow', dto.parentId);
      }
      depth = parent.depth + 1;
    }

    const flow = BusinessFlow.create({
      id: uuid(),
      projectId: dto.projectId,
      name: dto.name,
      description: dto.description,
      kind: dto.kind,
      confidence: dto.confidence,
      subProjectId: dto.subProjectId,
      asisFlowId: dto.asisFlowId,
      folderId: dto.folderId,
      parentId: dto.parentId,
      depth,
    });

    const saved = await this.flowRepository.save(flow);
    return this.toResponse(saved);
  }

  @Put(':id')
  @ApiOperation({ summary: 'フローを更新' })
  async update(
    @CurrentUser() user: CurrentUserPayload,
    @Param('id') id: string,
    @Body() dto: UpdateBusinessFlowDto,
  ) {
    const flow = await this.flowRepository.findById(id);
    if (!flow) {
      throw new EntityNotFoundError('BusinessFlow', id);
    }
    await this.assertFlowMembership(id, user, 'edit');
    if (dto.asisFlowId === id) {
      throw new BadRequestException('対応ASISに自分自身は選択できません');
    }
    await this.assertFlowReferences(flow.projectId, {
      subProjectId: dto.subProjectId,
      folderId: dto.folderId,
      // 変えないときは確かめない（紐づけた後に相手の区分が変わっていても、ほかの項目は保存できる）。
      asisFlowId: dto.asisFlowId === flow.asisFlowId ? null : dto.asisFlowId,
    });

    if (dto.name) flow.updateName(dto.name);
    if (dto.description !== undefined) flow.updateDescription(dto.description);
    if (dto.kind) flow.setKind(dto.kind);
    if (dto.confidence) flow.setConfidence(dto.confidence);
    if (dto.subProjectId !== undefined) flow.setSubProject(dto.subProjectId);
    if (dto.asisFlowId !== undefined) flow.setAsisFlow(dto.asisFlowId);
    if (dto.folderId !== undefined) flow.setFolder(dto.folderId);
    if (dto.laneHeights !== undefined) flow.setLaneHeights(dto.laneHeights);

    const saved = await this.flowRepository.save(flow);
    return this.toResponse(saved);
  }

  @Delete(':id')
  @ApiOperation({ summary: 'フローを削除' })
  async delete(
    @CurrentUser() user: CurrentUserPayload,
    @Param('id') id: string,
  ) {
    await this.assertFlowMembership(id, user, 'edit');
    await this.flowRepository.delete(id);
    return { success: true };
  }

  // ========== Node Endpoints ==========

  @Post(':flowId/nodes')
  @ApiOperation({ summary: 'ノードを作成' })
  async createNode(
    @CurrentUser() user: CurrentUserPayload,
    @Param('flowId') flowId: string,
    @Body() dto: CreateFlowNodeDto,
  ) {
    const flow = await this.assertFlowMembership(flowId, user, 'edit');
    if (dto.roleId) await this.assertRoleInProject(dto.roleId, flow.projectId);
    const node = FlowNode.create({
      id: uuid(),
      flowId,
      type: (dto.type as any) || 'PROCESS',
      label: dto.label,
      description: dto.description,
      // (0,0) は「未配置」。エディタがロール × 前後関係から置き場所を決める。
      positionX: dto.positionX ?? 0,
      positionY: dto.positionY ?? 0,
      roleId: dto.roleId,
      processingTime: dto.processingTime ?? null,
      handledCount: dto.handledCount ?? null,
      supplement: dto.supplement ?? null,
    });

    const saved = await this.nodeRepository.save(node);
    return this.nodeToResponse(saved);
  }

  @Put(':flowId/nodes/positions')
  @ApiOperation({
    summary: 'ノード位置を一括更新（自由ドラッグ保存 / 整形）',
  })
  async updateNodePositions(
    @CurrentUser() user: CurrentUserPayload,
    @Param('flowId') flowId: string,
    @Body() dto: UpdateNodePositionsDto,
  ) {
    // 認可: flow -> project -> organization メンバーシップ
    const flow = await this.flowRepository.findById(flowId);
    if (!flow) {
      throw new EntityNotFoundError('BusinessFlow', flowId);
    }

    const project = await this.projectRepository.findById(flow.projectId);
    if (!project) {
      throw new EntityNotFoundError('Project', flow.projectId);
    }

    const isMember = await this.organizationRepository.isMember(
      project.organizationId,
      user.id,
    );
    if (!isMember) {
      throw new ForbiddenError('You are not a member of this organization');
    }

    // プロジェクト単位 RBAC: 位置一括更新は書込のため edit 強制
    await this.projectAccess.assertPrincipalAccess(user, flow.projectId, 'edit');

    const positions = dto.positions ?? [];
    const edgePatches = dto.edges ?? [];

    // 整形/一括ドラッグ保存は対象が多い（N ノード + M エッジ）。以前の
    // 「1 件ずつ updateMany を $transaction に積む」方式でも Prisma のバッチは
    // 1 コネクション上で逐次実行されるため、Neon へ N+M 本のステートメントが直列に流れ
    // 数十ノードで 1〜2 秒かかっていた。jsonb で行集合を渡す集合 UPDATE 2 文に圧縮する。
    //  - WHERE id = ... AND flow_id = ... は他フロー/存在しない id を「0 件更新」として
    //    安全に弾く（従来の updateMany + where と同じ効果）。
    //  - roleId/order は任意項目のため、キーの有無（u.j ? 'key'）で「未指定なら現値維持」。
    //    JSON の null はそのまま SQL NULL として書き込まれる（未割当レーン）。
    //  - 生 SQL は @updatedAt が効かないため updated_at を明示更新する。
    const ops: Prisma.PrismaPromise<unknown>[] = [];

    if (positions.length > 0) {
      const posJson = JSON.stringify(
        positions.map((p) => ({
          id: p.id,
          x: p.positionX,
          y: p.positionY,
          ...(p.roleId !== undefined ? { roleId: p.roleId } : {}),
          ...(p.order !== undefined ? { order: p.order } : {}),
        })),
      );
      ops.push(this.prisma.$executeRaw`
        UPDATE "flow_nodes" AS n SET
          "position_x" = (u.j ->> 'x')::double precision,
          "position_y" = (u.j ->> 'y')::double precision,
          "role_id"    = CASE WHEN u.j ? 'roleId' THEN u.j ->> 'roleId' ELSE n."role_id" END,
          "order"      = CASE WHEN u.j ? 'order' THEN (u.j ->> 'order')::numeric::int ELSE n."order" END,
          "updated_at" = now()
        FROM jsonb_array_elements(${posJson}::jsonb) AS u(j)
        WHERE n."id" = u.j ->> 'id' AND n."flow_id" = ${flowId}
      `);
    }

    // 整形が算出した最近接サイド接続ハンドル（任意）。同一リクエストで反映する。
    const edgesWithData = edgePatches.filter(
      (p) => p.sourceHandle !== undefined || p.targetHandle !== undefined,
    );
    if (edgesWithData.length > 0) {
      const edgeJson = JSON.stringify(
        edgesWithData.map((p) => ({
          id: p.id,
          ...(p.sourceHandle !== undefined ? { sourceHandle: p.sourceHandle } : {}),
          ...(p.targetHandle !== undefined ? { targetHandle: p.targetHandle } : {}),
        })),
      );
      ops.push(this.prisma.$executeRaw`
        UPDATE "flow_edges" AS e SET
          "source_handle" = CASE WHEN u.j ? 'sourceHandle' THEN u.j ->> 'sourceHandle' ELSE e."source_handle" END,
          "target_handle" = CASE WHEN u.j ? 'targetHandle' THEN u.j ->> 'targetHandle' ELSE e."target_handle" END,
          "updated_at" = now()
        FROM jsonb_array_elements(${edgeJson}::jsonb) AS u(j)
        WHERE e."id" = u.j ->> 'id' AND e."flow_id" = ${flowId}
      `);
    }

    if (ops.length > 0) {
      await this.prisma.$transaction(ops);
    }

    // 更新後のフローのノード一覧を返す
    const nodes = await this.prisma.flowNode.findMany({
      where: { flowId },
      orderBy: { createdAt: 'asc' },
    });

    return {
      success: true,
      count: positions.length,
      nodes: nodes.map((n) => ({
        id: n.id,
        flowId: n.flowId,
        type: n.type,
        label: n.label,
        description: n.description,
        positionX: n.positionX,
        positionY: n.positionY,
        roleId: n.roleId,
        order: n.order,
        metadata: n.metadata,
      })),
    };
  }

  @Put(':flowId/nodes/:nodeId')
  @ApiOperation({ summary: 'ノードを更新' })
  async updateNode(
    @CurrentUser() user: CurrentUserPayload,
    @Param('nodeId') nodeId: string,
    @Body() dto: UpdateFlowNodeDto,
  ) {
    const node = await this.nodeRepository.findById(nodeId);
    if (!node) {
      throw new EntityNotFoundError('FlowNode', nodeId);
    }
    const flow = await this.assertFlowMembership(node.flowId, user, 'edit');
    if (dto.roleId) await this.assertRoleInProject(dto.roleId, flow.projectId);

    if (dto.label) node.updateLabel(dto.label);
    if (dto.description !== undefined) node.updateDescription(dto.description);
    if (dto.positionX !== undefined && dto.positionY !== undefined) {
      node.updatePosition(dto.positionX, dto.positionY);
    }
    if (dto.width !== undefined || dto.height !== undefined) {
      node.updateSize(
        dto.width !== undefined ? dto.width : node.width,
        dto.height !== undefined ? dto.height : node.height,
      );
    }
    if (dto.type) node.updateType(dto.type as any);
    if (dto.roleId !== undefined) node.assignRole(dto.roleId);
    if (dto.metadata !== undefined) node.updateMetadata(dto.metadata);
    if (dto.processingTime !== undefined)
      node.updateProcessingTime(dto.processingTime);
    if (dto.handledCount !== undefined)
      node.updateHandledCount(dto.handledCount);
    if (dto.supplement !== undefined) node.updateSupplement(dto.supplement);

    const saved = await this.nodeRepository.save(node);

    // `order` はドメインエンティティ/リポジトリが保持していないため直接更新する
    if (dto.order !== undefined) {
      await this.prisma.flowNode.update({
        where: { id: nodeId },
        data: { order: dto.order },
      });
    }

    const record = await this.prisma.flowNode.findUnique({
      where: { id: nodeId },
    });

    return { ...this.nodeToResponse(saved), order: record?.order ?? 0 };
  }

  @Delete(':flowId/nodes/:nodeId')
  @ApiOperation({ summary: 'ノードを削除' })
  async deleteNode(
    @CurrentUser() user: CurrentUserPayload,
    @Param('nodeId') nodeId: string,
  ) {
    await this.assertNodeEditAccess(nodeId, user);
    await this.nodeRepository.delete(nodeId);
    return { success: true };
  }

  // ========== Edge Endpoints ==========

  @Post(':flowId/edges')
  @ApiOperation({ summary: 'エッジを作成' })
  async createEdge(
    @CurrentUser() user: CurrentUserPayload,
    @Param('flowId') flowId: string,
    @Body() dto: CreateFlowEdgeDto,
  ) {
    const flow = await this.assertFlowMembership(flowId, user, 'edit');
    await this.assertEdgeEndpoints(flowId, dto.sourceNodeId, dto.targetNodeId);
    if (dto.informationTypeId) {
      await this.assertInformationTypeInProject(dto.informationTypeId, flow.projectId);
    }
    const edge = await this.prisma.flowEdge.create({
      data: {
        id: uuid(),
        flowId,
        sourceNodeId: dto.sourceNodeId,
        targetNodeId: dto.targetNodeId,
        // 未指定は null（自動）。矢印が自然な向きになる辺を、描画時に位置関係から選ぶ。
        sourceHandle: dto.sourceHandle ?? null,
        targetHandle: dto.targetHandle ?? null,
        label: dto.label,
        condition: dto.condition,
        informationTypeId: dto.informationTypeId ?? null,
        pathStyle: dto.pathStyle ?? null,
        labelT: dto.labelT ?? null,
        infoT: dto.infoT ?? null,
      },
      include: {
        informationType: { select: { id: true, name: true, category: true } },
        apiLinks: {
          include: {
            apiEndpoint: {
              select: { id: true, method: true, path: true, summary: true },
            },
          },
          orderBy: { order: 'asc' },
        },
      },
    });

    return this.edgeToResponse(edge);
  }

  @Patch(':flowId/edges/:edgeId')
  @ApiOperation({
    summary: 'エッジを再接続・更新（接続元/先・ハンドル・ラベル）',
  })
  async reconnectEdge(
    @CurrentUser() user: CurrentUserPayload,
    @Param('flowId') flowId: string,
    @Param('edgeId') edgeId: string,
    @Body() dto: UpdateFlowEdgeDto,
  ) {
    // 認可: flow -> project -> organization メンバーシップ + edit 強制
    await this.assertFlowMembership(flowId, user, 'edit');

    // 越境防止(IDOR): 対象 edge が URL の flowId に属することを検証する。
    // これが無いと、edit 権のある flowId 経由で他フローの edge を id 指定で改変できてしまう。
    const existingEdge = await this.prisma.flowEdge.findUnique({
      where: { id: edgeId },
      select: { flowId: true },
    });
    if (!existingEdge || existingEdge.flowId !== flowId) {
      throw new EntityNotFoundError('FlowEdge', edgeId);
    }
    return this.applyEdgeUpdate(edgeId, dto);
  }

  /** エッジ更新の共通処理（PATCH = 再接続 / PUT = 更新）。認可は呼び出し側で済ませること。 */
  private async applyEdgeUpdate(edgeId: string, dto: UpdateFlowEdgeDto) {
    const current = await this.prisma.flowEdge.findUniqueOrThrow({
      where: { id: edgeId },
      select: {
        flowId: true,
        sourceNodeId: true,
        targetNodeId: true,
        flow: { select: { projectId: true } },
      },
    });
    if (dto.informationTypeId) {
      await this.assertInformationTypeInProject(dto.informationTypeId, current.flow.projectId);
    }
    const nextSource = dto.sourceNodeId ?? current.sourceNodeId;
    const nextTarget = dto.targetNodeId ?? current.targetNodeId;
    const repointed =
      nextSource !== current.sourceNodeId || nextTarget !== current.targetNodeId;
    if (repointed) {
      await this.assertEdgeEndpoints(current.flowId, nextSource, nextTarget);
    }

    const data: {
      sourceNodeId?: string;
      targetNodeId?: string;
      sourceHandle?: string | null;
      targetHandle?: string | null;
      label?: string | null;
      condition?: string | null;
      informationTypeId?: string | null;
      pathStyle?: string | null;
      labelT?: number | null;
      infoT?: number | null;
    } = {};
    if (dto.sourceNodeId !== undefined) data.sourceNodeId = dto.sourceNodeId;
    if (dto.targetNodeId !== undefined) data.targetNodeId = dto.targetNodeId;
    if (dto.sourceHandle !== undefined) data.sourceHandle = dto.sourceHandle;
    if (dto.targetHandle !== undefined) data.targetHandle = dto.targetHandle;
    // つなぎ先だけ変えて辺を指定しなかったときは自動へ戻す（前の相手に合わせた辺を残さない）。
    if (repointed && dto.sourceHandle === undefined) data.sourceHandle = null;
    if (repointed && dto.targetHandle === undefined) data.targetHandle = null;
    if (dto.label !== undefined) data.label = dto.label;
    if (dto.condition !== undefined) data.condition = dto.condition;
    if (dto.informationTypeId !== undefined)
      data.informationTypeId = dto.informationTypeId;
    if (dto.pathStyle !== undefined) data.pathStyle = dto.pathStyle;
    if (dto.labelT !== undefined) data.labelT = dto.labelT;
    if (dto.infoT !== undefined) data.infoT = dto.infoT;

    const edge = await this.prisma.flowEdge.update({
      where: { id: edgeId },
      data,
      include: {
        informationType: { select: { id: true, name: true, category: true } },
        apiLinks: {
          include: {
            apiEndpoint: {
              select: { id: true, method: true, path: true, summary: true },
            },
          },
          orderBy: { order: 'asc' },
        },
      },
    });

    return this.edgeToResponse(edge);
  }

  @Put(':flowId/edges/:edgeId')
  @ApiOperation({ summary: 'エッジを更新' })
  async updateEdge(
    @CurrentUser() user: CurrentUserPayload,
    @Param('edgeId') edgeId: string,
    @Body() dto: UpdateFlowEdgeDto,
  ) {
    await this.assertEdgeEditAccess(edgeId, user);
    return this.applyEdgeUpdate(edgeId, dto);
  }

  @Delete(':flowId/edges/:edgeId')
  @ApiOperation({ summary: 'エッジを削除' })
  async deleteEdge(
    @CurrentUser() user: CurrentUserPayload,
    @Param('edgeId') edgeId: string,
  ) {
    await this.assertEdgeEditAccess(edgeId, user);
    await this.prisma.flowEdge.delete({ where: { id: edgeId } });
    return { success: true };
  }

  // ========== 一括作成 / 自動整列 / 構造チェック ==========

  @Post(':flowId/graph')
  @ApiOperation({
    summary: 'ノードと矢印を一括作成（座標不要・ロール名指定可・画面の紐づけ可）',
  })
  async importGraph(
    @CurrentUser() user: CurrentUserPayload,
    @Param('flowId') flowId: string,
    @Body() dto: ImportFlowGraphDto,
  ) {
    const flow = await this.assertFlowMembership(flowId, user, 'edit');
    const problems = validateFlowGraph(dto, await loadFlowGraphContext(this.prisma, flow));
    if (problems.length > 0) {
      throw new BadRequestException(problems);
    }
    const { nodeIds, createdRoles } = await persistFlowGraph(this.prisma, flow, dto);
    return { nodeIds, createdRoles, check: await this.runFlowCheck(flowId) };
  }

  @Post(':flowId/auto-layout')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: '自動整列（全ノードを未配置・全矢印の接続辺を自動に戻し、エディタの整形に任せる）',
  })
  async autoLayout(@CurrentUser() user: CurrentUserPayload, @Param('flowId') flowId: string) {
    await this.assertFlowMembership(flowId, user, 'edit');
    const [nodes, edges] = await this.prisma.$transaction([
      this.prisma.flowNode.updateMany({
        where: { flowId },
        data: { positionX: 0, positionY: 0 },
      }),
      this.prisma.flowEdge.updateMany({
        where: { flowId },
        data: { sourceHandle: null, targetHandle: null },
      }),
    ]);
    return { success: true, nodes: nodes.count, edges: edges.count };
  }

  @Get(':flowId/check')
  @ApiOperation({
    summary: 'フローの構造チェック（矢印の向き・行き止まり・分岐条件・担当の抜け）',
  })
  async check(@CurrentUser() user: CurrentUserPayload, @Param('flowId') flowId: string) {
    await this.assertFlowMembership(flowId, user, 'view');
    return this.runFlowCheck(flowId);
  }

  private async runFlowCheck(flowId: string) {
    const [nodes, edges] = await Promise.all([
      this.prisma.flowNode.findMany({
        where: { flowId },
        select: { id: true, type: true, label: true, roleId: true },
        orderBy: { createdAt: 'asc' },
      }),
      this.prisma.flowEdge.findMany({
        where: { flowId },
        select: { id: true, sourceNodeId: true, targetNodeId: true, label: true, condition: true },
        orderBy: { createdAt: 'asc' },
      }),
    ]);
    return checkFlowGraph(nodes, edges);
  }

  // ========== 画面の紐づけ ==========

  @Put(':flowId/nodes/:nodeId/screens')
  @ApiOperation({ summary: 'ノードで使う画面を一括置換（空配列で全解除）' })
  async replaceNodeScreens(
    @CurrentUser() user: CurrentUserPayload,
    @Param('flowId') flowId: string,
    @Param('nodeId') nodeId: string,
    @Body() dto: ReplaceNodeScreensDto,
  ) {
    const flow = await this.assertFlowMembership(flowId, user, 'edit');
    await this.assertNodeInFlow(nodeId, flowId);
    const screens = normalizeNodeScreens(dto.screens);
    await this.prisma.$transaction([
      this.prisma.flowNodeScreen.deleteMany({ where: { nodeId } }),
      this.prisma.flowNodeScreen.createMany({ data: screens.map((s) => ({ ...s, nodeId })) }),
    ]);
    const [rows, pageImages] = await Promise.all([
      this.prisma.flowNodeScreen.findMany({ where: { nodeId }, orderBy: { order: 'asc' } }),
      loadPageImages(this.prisma, flow.projectId, screens.map((s) => s.slug)),
    ]);
    return rows.map((s) => this.toScreenResponse(s, pageImages));
  }

  private toScreenResponse(
    s: { id: string; slug: string; label: string | null; order: number },
    pageImages: PageImages,
  ) {
    const shot = pageImages.shotOf(s.slug);
    const images = pageImages.imagesOf(s.slug, s.label);
    return {
      id: s.id,
      slug: s.slug,
      label: s.label,
      order: s.order,
      /** 代表の1枚（そのまま表示できるもの）。Figma は埋め込みなので画像ではない。 */
      imageUrl: images.find((i) => i.url)?.url ?? null,
      figmaUrl: shot?.source === 'FIGMA' ? shot.linkUrl : null,
      hasScreenshot: !!shot || images.length > 0,
      /** この URL にある画像の全部。1つの URL に画面が複数あってよい。 */
      images,
    };
  }

  // ========== Child Flow Endpoints ==========

  @Post(':flowId/nodes/:nodeId/child-flow')
  @ApiOperation({ summary: 'ノードに子フローを作成・紐付け' })
  async createChildFlow(
    @CurrentUser() user: CurrentUserPayload,
    @Param('flowId') flowId: string,
    @Param('nodeId') nodeId: string,
    @Body() dto: CreateChildFlowDto,
  ) {
    await this.assertFlowMembership(flowId, user, 'edit');
    // 越境防止(IDOR): 対象ノードが URL の flowId に属することを検証する。
    // これが無いと、自フローの edit 権で他フローのノードに子フローを紐付け（改変）できてしまう。
    if ((await this.nodeRepository.findById(nodeId))?.flowId !== flowId) {
      throw new EntityNotFoundError('FlowNode', nodeId);
    }

    // 作成の規則（区分の引き継ぎ・作れる種別・既にあればそれを返す）は nodes/:nodeId/child-flow と同じ。
    const { childFlow } = await this.createNodeChildFlowUseCase.execute({
      userId: user.id,
      principal: user,
      nodeId,
      name: dto.name,
      description: dto.description,
    });
    const [flow, node] = await Promise.all([
      this.flowRepository.findById(childFlow.id),
      this.nodeRepository.findById(nodeId),
    ]);
    return { childFlow: this.toResponse(flow!), node: this.nodeToResponse(node!) };
  }

  @Delete(':flowId/nodes/:nodeId/child-flow')
  @ApiOperation({ summary: 'ノードから子フローの紐付けを解除' })
  async unlinkChildFlow(
    @CurrentUser() user: CurrentUserPayload,
    @Param('nodeId') nodeId: string,
  ) {
    const node = await this.nodeRepository.findById(nodeId);
    if (!node) {
      throw new EntityNotFoundError('FlowNode', nodeId);
    }
    await this.assertFlowMembership(node.flowId, user, 'edit');

    node.unlinkChildFlow();
    await this.nodeRepository.save(node);

    return { success: true };
  }

  // ========== Node Child-Flow Drill-down (idempotent) ==========

  @Post('nodes/:nodeId/child-flow')
  @ApiOperation({
    summary: 'ノードの子フロー（ドリルダウン）を作成または取得（冪等）',
  })
  async createNodeChildFlow(
    @CurrentUser() user: CurrentUserPayload,
    @Param('nodeId') nodeId: string,
    @Body() dto: CreateNodeChildFlowDto,
  ) {
    return this.createNodeChildFlowUseCase.execute({
      userId: user.id,
      principal: user,
      nodeId,
      name: dto.name,
    });
  }

  // ========== Node Cross-Flow Links ==========

  @Get('nodes/:nodeId/links')
  @ApiOperation({ summary: 'ノードの入出力リンク一覧（双方向）を取得' })
  async getNodeLinks(
    @CurrentUser() user: CurrentUserPayload,
    @Param('nodeId') nodeId: string,
  ) {
    return this.getNodeLinksUseCase.execute({
      userId: user.id,
      principal: user,
      nodeId,
    });
  }

  @Post('nodes/:nodeId/links')
  @ApiOperation({ summary: 'ノードに入出力リンクを作成' })
  async createNodeLink(
    @CurrentUser() user: CurrentUserPayload,
    @Param('nodeId') nodeId: string,
    @Body() dto: CreateNodeLinkDto,
  ) {
    return this.createNodeLinkUseCase.execute({
      userId: user.id,
      principal: user,
      nodeId,
      direction: dto.direction,
      targetFlowId: dto.targetFlowId,
      targetNodeId: dto.targetNodeId,
      label: dto.label,
    });
  }

  @Delete('node-links/:linkId')
  @ApiOperation({ summary: '入出力リンクを削除' })
  async deleteNodeLink(
    @CurrentUser() user: CurrentUserPayload,
    @Param('linkId') linkId: string,
  ) {
    await this.deleteNodeLinkUseCase.execute({
      userId: user.id,
      principal: user,
      linkId,
    });
    return { success: true };
  }

  // ========== Node Information-Type Links (INPUT/OUTPUT) ==========

  @Get(':flowId/nodes/:nodeId/information-links')
  @ApiOperation({ summary: 'ノードの入出力（情報種別マスタ紐づけ）一覧を取得' })
  async getNodeInformationLinks(
    @CurrentUser() user: CurrentUserPayload,
    @Param('flowId') flowId: string,
    @Param('nodeId') nodeId: string,
  ) {
    await this.assertFlowMembership(flowId, user, 'view');
    await this.assertNodeInFlow(nodeId, flowId);
    const links = await this.prisma.nodeInformationLink.findMany({
      where: { nodeId },
      include: {
        informationType: { select: { id: true, name: true, category: true } },
      },
      orderBy: { order: 'asc' },
    });
    return links.map((il) => this.toInformationLinkResponse(il));
  }

  @Put(':flowId/nodes/:nodeId/information-links')
  @ApiOperation({ summary: 'ノードの入出力（情報種別マスタ紐づけ）を一括置換' })
  async replaceNodeInformationLinks(
    @CurrentUser() user: CurrentUserPayload,
    @Param('nodeId') nodeId: string,
    @Body() dto: ReplaceNodeInformationLinksDto,
  ) {
    await this.assertNodeEditAccess(nodeId, user);
    // informationType は node が属するプロジェクトのマスタに限定
    //（他プロジェクトの name/category を GET information-links で読み戻せる越境を防ぐ・
    //   SetKpiInformationTypes と同型のクロス参照スコープ検査）。
    const infoNode = await this.nodeRepository.findById(nodeId);
    const infoFlow = infoNode
      ? await this.flowRepository.findById(infoNode.flowId)
      : null;
    const infoTypeIds = [...new Set(dto.links.map((l) => l.informationTypeId))];
    if (infoFlow && infoTypeIds.length > 0) {
      const validCount = await this.prisma.informationType.count({
        where: { id: { in: infoTypeIds }, projectId: infoFlow.projectId },
      });
      if (validCount !== infoTypeIds.length) {
        throw new EntityNotFoundError('InformationType', infoTypeIds.join(','));
      }
    }
    await this.prisma.$transaction([
      this.prisma.nodeInformationLink.deleteMany({ where: { nodeId } }),
      ...dto.links.map((link, index) =>
        this.prisma.nodeInformationLink.create({
          data: {
            nodeId,
            informationTypeId: link.informationTypeId,
            direction: link.direction,
            order: link.order ?? index,
          },
        }),
      ),
    ]);

    const links = await this.prisma.nodeInformationLink.findMany({
      where: { nodeId },
      include: {
        informationType: { select: { id: true, name: true, category: true } },
      },
      orderBy: { order: 'asc' },
    });
    return links.map((il) => this.toInformationLinkResponse(il));
  }

  // ========== Undo/Redo: Restore + Snapshots ==========

  @Put(':flowId/restore')
  @ApiOperation({
    summary:
      'フローのノード/エッジをスナップショットに一致するよう ID 保持で差分置換（Undo/Redo の核）',
  })
  async restore(
    @CurrentUser() user: CurrentUserPayload,
    @Param('flowId') flowId: string,
    @Body() dto: RestoreFlowDto,
  ) {
    // 認可: flow -> project -> organization メンバーシップ + edit 強制
    const restoreFlow = await this.assertFlowMembership(flowId, user, 'edit');

    const { projectId } = restoreFlow;
    // 消えたロール・情報種別・連携先などを指したままだと FK 違反で restore 全体が失敗し、
    // Undo が効かなくなる。今もこのプロジェクトに在る参照だけを残して復元する。
    const refIds = collectRestoreRefIds(dto.nodes ?? [], dto.edges ?? []);
    const inProject = (ids: string[]) => ({ where: { id: { in: ids }, projectId }, select: { id: true } });
    const idSet = (rows: { id: string }[]) => new Set(rows.map((r) => r.id));
    const [
      liveRoles,
      liveInformationTypes,
      liveFlows,
      childFlowOwners,
      liveTargetNodes,
      liveApiEndpoints,
      liveAttachments,
      liveKnowledgeNodes,
    ] = await Promise.all([
      this.prisma.role.findMany(inProject(refIds.roles)),
      this.prisma.informationType.findMany(inProject(refIds.informationTypes)),
      this.prisma.businessFlow.findMany(inProject([...refIds.flows, ...refIds.childFlows])),
      this.prisma.flowNode.findMany({
        where: { childFlowId: { in: refIds.childFlows }, flowId: { not: flowId } },
        select: { childFlowId: true },
      }),
      this.prisma.flowNode.findMany({
        where: { id: { in: refIds.targetNodes } },
        select: { id: true, flowId: true },
      }),
      this.prisma.apiEndpoint.findMany(inProject(refIds.apiEndpoints)),
      this.prisma.attachment.findMany(inProject(refIds.attachments)),
      this.prisma.knowledgeNode.findMany(inProject(refIds.knowledgeNodes)),
    ]);
    const { nodes, edges } = pruneRestoreRefs(dto.nodes ?? [], dto.edges ?? [], {
      roles: idSet(liveRoles),
      informationTypes: idSet(liveInformationTypes),
      flows: idSet(liveFlows),
      childFlowsTaken: new Set(childFlowOwners.map((n) => n.childFlowId!)),
      targetNodes: new Map([
        ...liveTargetNodes.map((n) => [n.id, n.flowId] as const),
        // このフローの中への連携は、相手のノードもこの復元で作り直されることがある。
        ...(dto.nodes ?? []).map((n) => [n.id, flowId] as const),
      ]),
      apiEndpoints: idSet(liveApiEndpoints),
      attachments: idSet(liveAttachments),
      knowledgeNodes: idSet(liveKnowledgeNodes),
    });
    const keepNodeIds = nodes.map((n) => n.id);
    const keepEdgeIds = edges.map((e) => e.id);

    // 越境防止(IDOR): body の node/edge id が他フローの既存行を指す場合は拒否する。
    // upsert の update 分岐は id で全フロー横断的に一致するため、この検査が無いと
    // 他フローの node/edge を id 指定で上書きできてしまう（存在しない id は create で自フローに固定される）。
    const [existingNodesForIds, existingEdgesForIds] = await Promise.all([
      keepNodeIds.length > 0
        ? this.prisma.flowNode.findMany({
            where: { id: { in: keepNodeIds } },
            select: { id: true, flowId: true },
          })
        : Promise.resolve([] as { id: string; flowId: string }[]),
      keepEdgeIds.length > 0
        ? this.prisma.flowEdge.findMany({
            where: { id: { in: keepEdgeIds } },
            select: { id: true, flowId: true },
          })
        : Promise.resolve([] as { id: string; flowId: string }[]),
    ]);
    const hasForeignNode = existingNodesForIds.some((n) => n.flowId !== flowId);
    const hasForeignEdge = existingEdgesForIds.some((e) => e.flowId !== flowId);
    if (hasForeignNode || hasForeignEdge) {
      throw new ForbiddenError('復元データに他フローの要素が含まれています');
    }
    const existingNodeIds = new Set(existingNodesForIds.map((n) => n.id));

    await this.prisma.$transaction(async (tx) => {
      // ① スナップショットに無い既存 edge を削除（FK 単純化のため先に消す）
      await tx.flowEdge.deleteMany({
        where: {
          flowId,
          ...(keepEdgeIds.length > 0 ? { id: { notIn: keepEdgeIds } } : {}),
        },
      });

      // ② スナップショットに無い既存 node を削除（そのノードの edge/links は Cascade）
      const goneNodes = await tx.flowNode.findMany({
        where: { flowId, id: { notIn: keepNodeIds } },
        select: { id: true },
      });
      await deleteGeneratedDfdNodes(tx, { nodeIds: goneNodes.map((n) => n.id) });
      await tx.flowNode.deleteMany({
        where: {
          flowId,
          ...(keepNodeIds.length > 0 ? { id: { notIn: keepNodeIds } } : {}),
        },
      });

      // 詳細フローは 1 ノードにしか付けられない。付け替えの途中で一意制約に当たらないよう先に外す。
      await tx.flowNode.updateMany({
        where: { flowId, childFlowId: { not: null } },
        data: { childFlowId: null },
      });

      // ③ node を upsert（全フィールド、childFlowId/metadata 含む）
      for (const n of nodes) {
        const nodeData = {
          type: ((n.type as string) || 'PROCESS') as any,
          label: n.label,
          positionX: n.positionX ?? 0,
          positionY: n.positionY ?? 0,
          // order は Int カラム。小数が来ても落ちないよう丸める。
          order: Math.round(n.order ?? 0),
          roleId: n.roleId ?? null,
          // width/height は指定時のみ書く（旧スナップショットは未保持＝現値維持）。
          ...(n.width !== undefined ? { width: n.width } : {}),
          ...(n.height !== undefined ? { height: n.height } : {}),
          ...(n.description !== undefined ? { description: n.description } : {}),
          processingTime: n.processingTime ?? null,
          handledCount: n.handledCount ?? null,
          supplement: n.supplement ?? null,
          metadata: (n.metadata ?? {}) as any,
          childFlowId: n.childFlowId ?? null,
        };
        await tx.flowNode.upsert({
          where: { id: n.id },
          update: nodeData,
          create: { id: n.id, flowId, ...nodeData },
        });

        // ④ NodeInformationLink を replace-all（informationLinks 指定時のみ）
        if (n.informationLinks !== undefined) {
          await tx.nodeInformationLink.deleteMany({ where: { nodeId: n.id } });
          if (n.informationLinks.length > 0) {
            await tx.nodeInformationLink.createMany({
              data: n.informationLinks.map((il, idx) => ({
                nodeId: n.id,
                informationTypeId: il.informationTypeId,
                direction: il.direction,
                order: il.order ?? idx,
              })),
            });
          }
        }

        // 画面の紐づけも同様に replace-all（screens 指定時のみ）
        if (n.screens !== undefined) {
          await tx.flowNodeScreen.deleteMany({ where: { nodeId: n.id } });
          if (n.screens.length > 0) {
            await tx.flowNodeScreen.createMany({
              data: normalizeNodeScreens(n.screens).map((s) => ({ ...s, nodeId: n.id })),
            });
          }
        }
      }

      // フロー間の連携を replace-all（links 指定時のみ）。相手のノードも要るため全ノードを戻してから。
      const linkedNodes = nodes.filter((n) => n.links !== undefined);
      await tx.flowNodeLink.deleteMany({ where: { nodeId: { in: linkedNodes.map((n) => n.id) } } });
      await tx.flowNodeLink.createMany({
        data: linkedNodes.flatMap((n) =>
          n.links!.map((l, idx) => ({
            nodeId: n.id,
            direction: l.direction,
            targetFlowId: l.targetFlowId,
            targetNodeId: l.targetNodeId ?? null,
            label: l.label ?? null,
            order: l.order ?? idx,
          })),
        ),
      });
      // 削除済みだったノードだけ、削除で外れた紐づけを付け直す。残っていたノードには触らない
      // （スナップショットの後に付けた添付などを Undo で消さないため）。
      for (const n of nodes) {
        if (n.restoreRefs && !existingNodeIds.has(n.id)) {
          await this.reattachNodeRefs(tx, { projectId, flowId, nodeId: n.id }, n.restoreRefs);
        }
      }

      // ⑤ edge を upsert（全フィールド）。node 確定後に処理して FK 整合
      for (const e of edges) {
        const edgeData = {
          sourceNodeId: e.sourceNodeId,
          targetNodeId: e.targetNodeId,
          sourceHandle: e.sourceHandle ?? null,
          targetHandle: e.targetHandle ?? null,
          label: e.label ?? null,
          condition: e.condition ?? null,
          informationTypeId: e.informationTypeId ?? null,
          pathStyle: e.pathStyle ?? null,
          labelT: e.labelT ?? null,
          infoT: e.infoT ?? null,
        };
        await tx.flowEdge.upsert({
          where: { id: e.id },
          update: edgeData,
          create: { id: e.id, flowId, ...edgeData },
        });
      }

      // 矢印の API を replace-all（apiLinks 指定時のみ）
      const linkedEdges = edges.filter((e) => e.apiLinks !== undefined);
      await tx.flowEdgeApiLink.deleteMany({ where: { edgeId: { in: linkedEdges.map((e) => e.id) } } });
      await tx.flowEdgeApiLink.createMany({
        data: linkedEdges.flatMap((e) =>
          e.apiLinks!.map((l, order) => ({ edgeId: e.id, apiEndpointId: l.apiEndpointId, order })),
        ),
      });
    });

    // restore 後の GET 相当（フル状態）を返す
    return this.loadFlowFull(flowId);
  }

  /** 作り直したノードへ、削除で消えた／外れた紐づけを戻す。その後に別のノードへ付いたものは奪わない。 */
  private async reattachNodeRefs(
    tx: Prisma.TransactionClient,
    { projectId, flowId, nodeId }: { projectId: string; flowId: string; nodeId: string },
    refs: NodeRestoreRefs,
  ): Promise<void> {
    if (refs.attachments?.length) {
      await tx.nodeAttachment.createMany({
        data: refs.attachments.map((a, idx) => ({
          projectId,
          nodeKind: 'FLOW_NODE' as const,
          nodeId,
          attachmentId: a.attachmentId,
          order: a.order ?? idx,
          caption: a.caption ?? null,
        })),
        skipDuplicates: true,
      });
    }
    if (refs.knowledgeNodeIds?.length) {
      await tx.knowledgeNodeLink.createMany({
        data: refs.knowledgeNodeIds.map((knowledgeNodeId) => ({
          projectId,
          knowledgeNodeId,
          diagramKind: 'FLOW' as const,
          diagramNodeId: nodeId,
        })),
        skipDuplicates: true,
      });
    }
    if (refs.crudMappingIds?.length) {
      await tx.crudMapping.updateMany({
        where: { id: { in: refs.crudMappingIds }, flowNodeId: null, role: { projectId } },
        data: { flowNodeId: nodeId },
      });
    }
    if (refs.inboundLinkIds?.length) {
      await tx.flowNodeLink.updateMany({
        where: { id: { in: refs.inboundLinkIds }, targetNodeId: null, targetFlowId: flowId },
        data: { targetNodeId: nodeId },
      });
    }
  }

  @Get(':flowId/snapshots')
  @ApiQuery({ name: 'limit', required: false })
  @ApiOperation({
    summary: 'フローのスナップショット履歴（直近 N を seq 昇順、data 同梱）を取得',
  })
  async getSnapshots(
    @CurrentUser() user: CurrentUserPayload,
    @Param('flowId') flowId: string,
    @Query('limit') limit?: string,
  ) {
    await this.assertFlowMembership(flowId, user);

    const take = Math.min(Math.max(parseInt(limit ?? '50', 10) || 50, 1), 200);

    // 直近 N 件を seq 降順で取得 → seq 昇順で返す
    const rows = await this.prisma.flowSnapshot.findMany({
      where: { flowId },
      orderBy: { seq: 'desc' },
      take,
    });

    return rows
      .sort((a, b) => a.seq - b.seq)
      .map((s) => ({
        id: s.id,
        seq: s.seq,
        label: s.label,
        data: s.data,
        createdAt: s.createdAt,
      }));
  }

  @Post(':flowId/snapshots')
  @ApiOperation({
    summary: 'スナップショットを1件作成（保持上限 50 超過分は古い seq を間引き）',
  })
  async createSnapshot(
    @CurrentUser() user: CurrentUserPayload,
    @Param('flowId') flowId: string,
    @Body() dto: CreateFlowSnapshotDto,
  ) {
    await this.assertFlowMembership(flowId, user, 'edit');

    const MAX_SNAPSHOTS = 50;

    const created = await this.prisma.$transaction(async (tx) => {
      const latest = await tx.flowSnapshot.findFirst({
        where: { flowId },
        orderBy: { seq: 'desc' },
        select: { seq: true },
      });
      const seq = (latest?.seq ?? 0) + 1;

      const row = await tx.flowSnapshot.create({
        data: {
          flowId,
          seq,
          label: dto.label ?? null,
          data: (dto.data ?? {}) as any,
        },
      });

      // 保持上限超過分（古い seq）を間引き
      const stale = await tx.flowSnapshot.findMany({
        where: { flowId },
        orderBy: { seq: 'desc' },
        skip: MAX_SNAPSHOTS,
        select: { id: true },
      });
      if (stale.length > 0) {
        await tx.flowSnapshot.deleteMany({
          where: { id: { in: stale.map((r) => r.id) } },
        });
      }

      return row;
    });

    return {
      id: created.id,
      seq: created.seq,
      label: created.label,
      data: created.data,
      createdAt: created.createdAt,
    };
  }

  // ========== Annotations (付箋・コメント) ==========

  @Get(':flowId/annotations')
  @ApiOperation({ summary: 'フローの注釈（付箋・コメント）一覧を取得' })
  async getAnnotations(
    @CurrentUser() user: CurrentUserPayload,
    @Param('flowId') flowId: string,
  ) {
    // 認可: flow -> project -> organization メンバーシップ
    await this.assertFlowMembership(flowId, user);

    const rows = await this.prisma.flowAnnotation.findMany({
      where: { flowId },
      orderBy: [{ order: 'asc' }, { createdAt: 'asc' }],
    });

    return rows.map((a) => this.annotationToResponse(a));
  }

  @Post(':flowId/annotations')
  @ApiOperation({ summary: '注釈（付箋・コメント）を作成' })
  async createAnnotation(
    @CurrentUser() user: CurrentUserPayload,
    @Param('flowId') flowId: string,
    @Body() dto: CreateFlowAnnotationDto,
  ) {
    // 認可: flow -> project -> organization メンバーシップ + edit 強制
    await this.assertFlowMembership(flowId, user, 'edit');

    const created = await this.prisma.flowAnnotation.create({
      data: {
        flowId,
        kind: dto.kind ?? 'STICKY',
        text: dto.text ?? '',
        positionX: dto.positionX ?? 0,
        positionY: dto.positionY ?? 0,
        width: dto.width ?? null,
        height: dto.height ?? null,
        color: dto.color ?? null,
        icon: dto.icon ?? null,
        borderStyle: dto.borderStyle ?? null,
        fillOpacity: dto.fillOpacity ?? null,
      },
    });

    return this.annotationToResponse(created);
  }

  @Patch(':flowId/annotations/:id')
  @ApiOperation({ summary: '注釈（付箋・コメント）を部分更新' })
  async updateAnnotation(
    @CurrentUser() user: CurrentUserPayload,
    @Param('flowId') flowId: string,
    @Param('id') id: string,
    @Body() dto: UpdateFlowAnnotationDto,
  ) {
    // 認可: flow -> project -> organization メンバーシップ + edit 強制
    await this.assertFlowMembership(flowId, user, 'edit');

    const data: {
      kind?: 'STICKY' | 'COMMENT' | 'ICON' | 'SCOPE';
      text?: string;
      positionX?: number;
      positionY?: number;
      width?: number | null;
      height?: number | null;
      color?: string | null;
      icon?: string | null;
      borderStyle?: string | null;
      fillOpacity?: number | null;
    } = {};
    if (dto.kind !== undefined) data.kind = dto.kind;
    if (dto.text !== undefined) data.text = dto.text;
    if (dto.positionX !== undefined) data.positionX = dto.positionX;
    if (dto.positionY !== undefined) data.positionY = dto.positionY;
    if (dto.width !== undefined) data.width = dto.width;
    if (dto.height !== undefined) data.height = dto.height;
    if (dto.color !== undefined) data.color = dto.color;
    if (dto.icon !== undefined) data.icon = dto.icon;
    if (dto.borderStyle !== undefined) data.borderStyle = dto.borderStyle;
    if (dto.fillOpacity !== undefined) data.fillOpacity = dto.fillOpacity;

    // 越境防止(IDOR): 対象注釈が URL の flowId に属することを検証してから更新する。
    const existing = await this.prisma.flowAnnotation.findUnique({
      where: { id },
      select: { flowId: true },
    });
    if (!existing || existing.flowId !== flowId) {
      throw new EntityNotFoundError('FlowAnnotation', id);
    }

    const updated = await this.prisma.flowAnnotation.update({
      where: { id },
      data,
    });

    return this.annotationToResponse(updated);
  }

  @Delete(':flowId/annotations/:id')
  @ApiOperation({ summary: '注釈（付箋・コメント）を削除' })
  async deleteAnnotation(
    @CurrentUser() user: CurrentUserPayload,
    @Param('flowId') flowId: string,
    @Param('id') id: string,
  ) {
    // 認可: flow -> project -> organization メンバーシップ + edit 強制
    await this.assertFlowMembership(flowId, user, 'edit');

    // 越境防止(IDOR): 対象注釈が URL の flowId に属することを where に含めて削除する。
    const deleted = await this.prisma.flowAnnotation.deleteMany({
      where: { id, flowId },
    });
    if (deleted.count === 0) {
      throw new EntityNotFoundError('FlowAnnotation', id);
    }
    return { success: true };
  }

  private annotationToResponse(a: {
    id: string;
    kind: string;
    text: string;
    positionX: number;
    positionY: number;
    width: number | null;
    height: number | null;
    color: string | null;
    icon: string | null;
    borderStyle: string | null;
    fillOpacity: number | null;
    order: number;
    createdAt: Date;
    updatedAt: Date;
  }) {
    return {
      id: a.id,
      kind: a.kind,
      text: a.text,
      positionX: a.positionX,
      positionY: a.positionY,
      width: a.width,
      height: a.height,
      color: a.color,
      icon: a.icon,
      borderStyle: a.borderStyle,
      fillOpacity: a.fillOpacity,
      order: a.order,
      createdAt: a.createdAt,
      updatedAt: a.updatedAt,
    };
  }

  private edgeToResponse(e: {
    id: string;
    flowId: string;
    sourceNodeId: string;
    targetNodeId: string;
    sourceHandle: string | null;
    targetHandle: string | null;
    label: string | null;
    condition: string | null;
    informationTypeId: string | null;
    pathStyle?: string | null;
    labelT?: number | null;
    infoT?: number | null;
    informationType?: { id: string; name: string; category: string } | null;
    apiLinks?: Array<{
      id: string;
      apiEndpointId: string;
      apiEndpoint: {
        id: string;
        method: string;
        path: string;
        summary: string | null;
      };
    }>;
  }) {
    return {
      id: e.id,
      flowId: e.flowId,
      sourceNodeId: e.sourceNodeId,
      targetNodeId: e.targetNodeId,
      sourceHandle: e.sourceHandle,
      targetHandle: e.targetHandle,
      label: e.label,
      condition: e.condition,
      informationTypeId: e.informationTypeId,
      pathStyle: e.pathStyle ?? null,
      labelT: e.labelT ?? null,
      infoT: e.infoT ?? null,
      informationType: e.informationType
        ? {
            id: e.informationType.id,
            name: e.informationType.name,
            category: e.informationType.category,
          }
        : null,
      // この矢印に紐づくAPIエンドポイント（FlowEdgeApiLink）
      apiLinks: (e.apiLinks ?? []).map((l) => ({
        id: l.id,
        apiEndpointId: l.apiEndpointId,
        method: l.apiEndpoint.method,
        path: l.apiEndpoint.path,
        summary: l.apiEndpoint.summary,
      })),
    };
  }

  private toInformationLinkResponse(il: {
    id: string;
    nodeId: string;
    informationTypeId: string;
    direction: string;
    order: number;
    informationType: { id: string; name: string; category: string } | null;
  }) {
    return {
      id: il.id,
      nodeId: il.nodeId,
      informationTypeId: il.informationTypeId,
      direction: il.direction,
      order: il.order,
      informationType: il.informationType
        ? {
            id: il.informationType.id,
            name: il.informationType.name,
            category: il.informationType.category,
          }
        : null,
    };
  }

  // ========== CRUD Mappings for Flow ==========

  @Get(':flowId/crud-mappings')
  @ApiOperation({ summary: 'フローに紐づくCRUDマッピング一覧を取得' })
  async getCrudMappings(
    @CurrentUser() user: CurrentUserPayload,
    @Param('flowId') flowId: string,
  ) {
    await this.assertFlowMembership(flowId, user, 'view');
    const mappings = await this.crudMappingRepository.findByFlowId(flowId);
    return mappings.map((m) => ({
      id: m.id,
      columnId: m.columnId,
      operation: m.operation,
      roleId: m.roleId,
      flowId: m.flowId,
      flowNodeId: m.flowNodeId,
      how: m.how,
      condition: m.condition,
      description: m.description,
    }));
  }

  @Get(':flowId/nodes/:nodeId/crud-mappings')
  @ApiOperation({ summary: 'ノードに紐づくCRUDマッピング一覧を取得' })
  async getNodeCrudMappings(
    @CurrentUser() user: CurrentUserPayload,
    @Param('flowId') flowId: string,
    @Param('nodeId') nodeId: string,
  ) {
    await this.assertFlowMembership(flowId, user, 'view');
    await this.assertNodeInFlow(nodeId, flowId);
    const mappings = await this.crudMappingRepository.findByFlowNodeId(nodeId);
    return mappings.map((m) => ({
      id: m.id,
      columnId: m.columnId,
      operation: m.operation,
      roleId: m.roleId,
      flowId: m.flowId,
      flowNodeId: m.flowNodeId,
      how: m.how,
      condition: m.condition,
      description: m.description,
    }));
  }

  // ========== Mermaid Export ==========

  @Get(':id/mermaid')
  @ApiOperation({ summary: 'フローをMermaid形式でエクスポート' })
  async exportMermaid(
    @CurrentUser() user: CurrentUserPayload,
    @Param('id') id: string,
  ) {
    await this.assertFlowMembership(id, user, 'view');
    const flow = await this.flowRepository.findById(id);
    if (!flow) {
      throw new EntityNotFoundError('BusinessFlow', id);
    }

    const [nodes, edges] = await Promise.all([
      this.prisma.flowNode.findMany({
        where: { flowId: id },
        include: { role: { select: { name: true } } },
        orderBy: [{ role: { order: 'asc' } }, { positionX: 'asc' }, { positionY: 'asc' }],
      }),
      this.prisma.flowEdge.findMany({ where: { flowId: id } }),
    ]);
    const mermaid = toMermaidFlowchart(
      nodes.map((n) => ({ id: n.id, type: n.type, label: n.label, roleName: n.role?.name ?? null })),
      edges,
    );

    return {
      flowId: id,
      flowName: flow.name,
      mermaid,
    };
  }

  // ========== Mermaid Import (AI) ==========

  @Post(':id/import-mermaid')
  @ApiOperation({ summary: 'Mermaid図をフローに取り込み（flowchart は記述どおりの向きで読む）' })
  async importMermaid(
    @CurrentUser() user: CurrentUserPayload,
    @Param('id') id: string,
    @Body() dto: ImportFlowMermaidDto,
  ) {
    const flow = await this.flowRepository.findById(id);
    if (!flow) {
      throw new EntityNotFoundError('BusinessFlow', id);
    }

    // プロジェクト単位 RBAC: Mermaid 取り込みは書込のため edit 強制
    await this.projectAccess.assertPrincipalAccess(user, flow.projectId, 'edit');

    const mermaidText = dto.mermaid?.trim();
    const description = dto.description?.trim();
    if (!mermaidText && !description) {
      throw new HttpException(
        'mermaid または description が必要です',
        HttpStatus.BAD_REQUEST,
      );
    }

    // 矢印の向きは構文で一意に決まるので、flowchart は機械的に読む（LLM に向きを推測させない）。
    // レーン（subgraph）まで書かれていれば LLM は不要。無ければロールの推定だけ LLM に任せる。
    const flowchart = mermaidText ? parseMermaidFlowchart(mermaidText) : null;
    const needsAi = !flowchart || flowchart.roles.length === 0;

    // APIキーを取得（会社(Organization)キー > ユーザー設定 > 環境変数）
    const apiKey = needsAi
      ? await this.companyKeyService.resolveForProject(flow.projectId, user.id)
      : null;
    if (!flowchart && !apiKey) {
      throw new HttpException(
        'Anthropic APIキーが未設定です',
        HttpStatus.BAD_REQUEST,
      );
    }

    const usageCtx = {
      projectId: flow.projectId,
      area: 'MERMAID_FLOW' as const,
      userId: user.id,
    };
    let parsed: ParsedFlowchart;
    if (flowchart && !apiKey) {
      parsed = flowchart;
    } else if (mermaidText) {
      const ai: ParsedFlowchart = await this.claudeService.parseMermaidToFlow(
        mermaidText,
        apiKey!,
        usageCtx,
      );
      parsed = flowchart ? mergeFlowchartEdges(ai, flowchart) : ai;
    } else {
      parsed = await this.claudeService.generateFlowFromText(
        description!,
        await buildProjectContextText(this.prisma, flow.projectId),
        dto.flowKind ?? (flow.kind === 'TOBE' ? 'TOBE' : 'ASIS'),
        apiKey!,
        usageCtx,
      );
    }

    // LLM の出力は欠けや参照切れがあり得るため、使える要素だけを残して保存する。
    const keys = new Set<string>();
    const nodes = parsed.nodes.filter((n) => {
      if (!n?.key || keys.has(n.key)) return false;
      keys.add(n.key);
      return true;
    });
    await persistFlowGraph(this.prisma, flow, {
      roles: parsed.roles.filter((r) => !!r?.name?.trim()),
      nodes: nodes.map((n) => ({
        key: n.key,
        label: n.label?.trim() || n.key,
        type: n.type,
        roleName: n.roleName,
      })),
      edges: parsed.edges
        .filter(
          (e) => keys.has(e?.sourceKey) && keys.has(e?.targetKey) && e.sourceKey !== e.targetKey,
        )
        .map((e) => ({ from: e.sourceKey, to: e.targetKey, label: e.label })),
    });

    // 更新後のフロー（ノード・エッジ含む）を返す
    return this.loadFlowFull(id);
  }

  /** 矢印の両端がこのフローのノードで、別々のノードであることを検証する。 */
  private async assertEdgeEndpoints(
    flowId: string,
    sourceNodeId: string,
    targetNodeId: string,
  ): Promise<void> {
    if (sourceNodeId === targetNodeId) {
      throw new BadRequestException('接続元と接続先に同じノードは指定できません');
    }
    const found = await this.prisma.flowNode.findMany({
      where: { flowId, id: { in: [sourceNodeId, targetNodeId] } },
      select: { id: true },
    });
    const ids = new Set(found.map((n) => n.id));
    for (const id of [sourceNodeId, targetNodeId]) {
      if (!ids.has(id)) throw new EntityNotFoundError('FlowNode', id);
    }
  }

  private async assertInformationTypeInProject(id: string, projectId: string): Promise<void> {
    const type = await this.prisma.informationType.findFirst({
      where: { id, projectId },
      select: { id: true },
    });
    if (!type) throw new EntityNotFoundError('InformationType', id);
  }

  /** 領域・フォルダ・対応ASIS が同じプロジェクトのものか確かめる（未指定・null は対象外）。 */
  private async assertFlowReferences(
    projectId: string,
    refs: { subProjectId?: string | null; folderId?: string | null; asisFlowId?: string | null },
  ): Promise<void> {
    await assertProjectReferences(this.prisma, projectId, [{ subProjectId: refs.subProjectId }]);
    if (refs.folderId) {
      const folder = await this.prisma.flowFolder.findFirst({
        where: { id: refs.folderId, projectId },
        select: { id: true },
      });
      if (!folder) throw new EntityNotFoundError('FlowFolder', refs.folderId);
    }
    await assertAsisFlowBelongsToProject(this.flowRepository, refs.asisFlowId, projectId);
  }

  private async assertRoleInProject(roleId: string, projectId: string): Promise<void> {
    const role = await this.prisma.role.findFirst({
      where: { id: roleId, projectId },
      select: { id: true },
    });
    if (!role) throw new EntityNotFoundError('Role', roleId);
  }

  // 認可ヘルパー: flow -> project -> organization メンバーシップを検証
  // 併せてプロジェクト単位 RBAC（VIEW/EDIT）を強制する（既定 view、書込は edit）。
  private async assertFlowMembership(
    flowId: string,
    principal: CurrentUserPayload,
    required: 'view' | 'edit' = 'view',
  ): Promise<BusinessFlow> {
    const flow = await this.flowRepository.findById(flowId);
    if (!flow) {
      throw new EntityNotFoundError('BusinessFlow', flowId);
    }

    const project = await this.projectRepository.findById(flow.projectId);
    if (!project) {
      throw new EntityNotFoundError('Project', flow.projectId);
    }

    const isMember = await this.organizationRepository.isMember(
      project.organizationId,
      principal.id,
    );
    if (!isMember) {
      throw new ForbiddenError('You are not a member of this organization');
    }

    await this.projectAccess.assertPrincipalAccess(principal, flow.projectId, required);

    return flow;
  }

  // 認可ヘルパー: nodeId -> flow -> project の edit 強制（書込ルート用）
  private async assertNodeEditAccess(nodeId: string, principal: CurrentUserPayload): Promise<void> {
    const node = await this.nodeRepository.findById(nodeId);
    if (!node) {
      throw new EntityNotFoundError('FlowNode', nodeId);
    }
    await this.assertFlowMembership(node.flowId, principal, 'edit');
  }

  // 認可ヘルパー: nodeId が指定 flow に属することを検証（読取ルートの cross-flow IDOR 防止）。
  // flow への view 認可は呼び出し側の assertFlowMembership(flowId,'view') で別途行う前提。
  private async assertNodeInFlow(nodeId: string, flowId: string): Promise<void> {
    const node = await this.nodeRepository.findById(nodeId);
    if (!node || node.flowId !== flowId) {
      throw new EntityNotFoundError('FlowNode', nodeId);
    }
  }

  // 認可ヘルパー: edgeId -> flow -> project の edit 強制（書込ルート用）
  private async assertEdgeEditAccess(edgeId: string, principal: CurrentUserPayload): Promise<void> {
    const edge = await this.prisma.flowEdge.findUnique({
      where: { id: edgeId },
      select: { flowId: true },
    });
    if (!edge) {
      throw new EntityNotFoundError('FlowEdge', edgeId);
    }
    await this.assertFlowMembership(edge.flowId, principal, 'edit');
  }

  private async getBreadcrumbs(flow: BusinessFlow): Promise<{ id: string; name: string }[]> {
    const breadcrumbs: { id: string; name: string }[] = [];
    let currentFlow: BusinessFlow | null = flow;

    while (currentFlow) {
      breadcrumbs.unshift({ id: currentFlow.id, name: currentFlow.name });

      if (currentFlow.parentId) {
        currentFlow = await this.flowRepository.findById(currentFlow.parentId);
      } else {
        currentFlow = null;
      }
    }

    return breadcrumbs;
  }

  private toResponse(flow: BusinessFlow) {
    return {
      id: flow.id,
      projectId: flow.projectId,
      name: flow.name,
      description: flow.description,
      version: flow.version,
      kind: flow.kind,
      confidence: flow.confidence,
      subProjectId: flow.subProjectId,
      asisFlowId: flow.asisFlowId,
      folderId: flow.folderId,
      parentId: flow.parentId,
      depth: flow.depth,
      laneHeights: flow.laneHeights,
      isRootFlow: flow.isRootFlow,
      isChildFlow: flow.isChildFlow,
      createdAt: flow.createdAt,
      updatedAt: flow.updatedAt,
    };
  }

  private nodeToResponse(node: FlowNode) {
    return {
      id: node.id,
      flowId: node.flowId,
      type: node.type,
      label: node.label,
      description: node.description,
      positionX: node.positionX,
      positionY: node.positionY,
      width: node.width,
      height: node.height,
      roleId: node.roleId,
      childFlowId: node.childFlowId,
      hasChildFlow: node.hasChildFlow,
      isBusinessBlock: node.isBusinessBlock,
      processingTime: node.processingTime,
      handledCount: node.handledCount,
      supplement: node.supplement,
      metadata: node.metadata,
      createdAt: node.createdAt,
      updatedAt: node.updatedAt,
    };
  }
}

