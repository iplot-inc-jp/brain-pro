import {
  Controller,
  Get,
  Post,
  Put,
  Delete,
  Body,
  Param,
  Query,
  HttpCode,
  HttpStatus,
  UseGuards,
  UseInterceptors,
  UploadedFile,
  BadRequestException,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { CompanyKeyService } from '../../infrastructure/services/company-key.service';
import { ExcelTaskImportService } from '../../infrastructure/services/excel-task-import.service';
import {
  ApiTags,
  ApiOperation,
  ApiResponse,
  ApiBearerAuth,
  ApiParam,
  ApiProperty,
  ApiPropertyOptional,
  ApiQuery,
  ApiConsumes,
  PickType,
} from '@nestjs/swagger';
import {
  IsString,
  IsOptional,
  IsInt,
  IsNumber,
  IsIn,
  IsDateString,
  IsArray,
  IsBoolean,
  ArrayMinSize,
  ArrayMaxSize,
  ArrayNotEmpty,
  ValidateNested,
  MaxLength,
  Min,
  Max,
} from 'class-validator';
import { Type } from 'class-transformer';
import {
  CreateTaskUseCase,
  GetTasksUseCase,
  GetTaskUseCase,
  UpdateTaskUseCase,
  BulkUpdateTasksUseCase,
  SetTaskBaselineUseCase,
  DeleteTaskUseCase,
  AddTaskDependencyUseCase,
  RemoveTaskDependencyUseCase,
  GenerateTasksFromIssueTreeUseCase,
  ImportBacklogTasksUseCase,
  ImportBacklogTasksOutput,
  ImportJiraTasksUseCase,
  ImportJiraTasksOutput,
  SuggestMeetingTasksUseCase,
  SuggestMeetingTasksOutput,
  CheckTaskDatesUseCase,
  CheckTaskDatesOutput,
  TaskOutput,
  TaskListOutput,
  TaskDependencyOutput,
} from '../../application';
import {
  TASK_DEPENDENCY_TYPES,
  TaskDependencyType,
  TaskIssueType,
  TaskPriority,
  TaskStatus,
  toJstDay,
} from '../../domain';
import {
  CurrentUser,
  CurrentUserPayload,
} from '../decorators/current-user.decorator';
import { ProjectScopedAccess } from '../decorators/project-scoped-access.decorator';
import { ProjectAccessGuard } from '../guards/project-access.guard';

const TASK_STATUSES: TaskStatus[] = [
  'OPEN',
  'IN_PROGRESS',
  'RESOLVED',
  'CLOSED',
];
const TASK_PRIORITIES: TaskPriority[] = ['HIGH', 'MEDIUM', 'LOW'];
const TASK_ISSUE_TYPES: TaskIssueType[] = [
  'EPIC',
  'STORY',
  'TASK',
  'SUBTASK',
  'BUG',
  'OTHER',
];

// ========== DTOs ==========

class CreateTaskDto {
  @ApiProperty({ description: 'タスク名', example: '要件定義書の作成' })
  @IsString()
  title: string;

  @ApiProperty({ description: '説明', required: false, nullable: true })
  @IsOptional()
  @IsString()
  description?: string | null;

  @ApiProperty({
    description: '親タスクID（subtask 用）',
    required: false,
    nullable: true,
  })
  @IsOptional()
  @IsString()
  parentId?: string | null;

  @ApiProperty({
    description: 'ステータス',
    enum: TASK_STATUSES,
    required: false,
  })
  @IsOptional()
  @IsIn(TASK_STATUSES)
  status?: TaskStatus;

  @ApiProperty({
    description: '優先度',
    enum: TASK_PRIORITIES,
    required: false,
  })
  @IsOptional()
  @IsIn(TASK_PRIORITIES)
  priority?: TaskPriority;

  @ApiProperty({
    description: 'イシュー種別（EPIC/STORY/TASK/SUBTASK/BUG/OTHER）',
    enum: TASK_ISSUE_TYPES,
    required: false,
  })
  @IsOptional()
  @IsIn(TASK_ISSUE_TYPES)
  issueType?: TaskIssueType;

  @ApiProperty({
    description: '所属 Epic の TaskId（null で未紐付け）',
    required: false,
    nullable: true,
  })
  @IsOptional()
  @IsString()
  epicId?: string | null;

  @ApiProperty({
    description: 'ストーリーポイント（見積もり）',
    required: false,
    nullable: true,
  })
  @IsOptional()
  @IsNumber()
  @Min(0)
  storyPoints?: number | null;

  @ApiProperty({ description: 'スプリント識別子', required: false, nullable: true })
  @IsOptional()
  @IsString()
  sprint?: string | null;

  @ApiProperty({ description: '担当者名', required: false, nullable: true })
  @IsOptional()
  @IsString()
  assigneeName?: string | null;

  @ApiProperty({
    description: '担当ロールID',
    required: false,
    nullable: true,
  })
  @IsOptional()
  @IsString()
  assigneeRoleId?: string | null;

  @ApiProperty({
    description:
      '紐付けるイシューノードID（ISSUE/CAUSE/COUNTERMEASURE）。null で未紐付け',
    required: false,
    nullable: true,
  })
  @IsOptional()
  @IsString()
  issueNodeId?: string | null;

  @ApiProperty({
    description: '達成条件（自由記述）。null で未設定',
    required: false,
    nullable: true,
  })
  @IsOptional()
  @IsString()
  acceptanceCriteria?: string | null;

  @ApiProperty({
    description: '領域（SubProject）ID。null で未設定',
    required: false,
    nullable: true,
  })
  @IsOptional()
  @IsString()
  subProjectId?: string | null;

  @ApiProperty({
    description: '紐付けるリスクID（リスク対応タスク）。null で未紐付け',
    required: false,
    nullable: true,
  })
  @IsOptional()
  @IsString()
  riskId?: string | null;

  @ApiProperty({
    description: '紐付ける GAP（課題）ID。null で未紐付け',
    required: false,
    nullable: true,
  })
  @IsOptional()
  @IsString()
  gapItemId?: string | null;

  @ApiProperty({
    description: '開始日（YYYY-MM-DD。日時は日本時間の日付に直す）',
    required: false,
    nullable: true,
    example: '2026-06-01',
  })
  @IsOptional()
  @IsDateString()
  startDate?: string | null;

  @ApiProperty({
    description: '期限日（YYYY-MM-DD。日時は日本時間の日付に直す）',
    required: false,
    nullable: true,
    example: '2026-06-30',
  })
  @IsOptional()
  @IsDateString()
  dueDate?: string | null;

  @ApiProperty({
    description: '進捗（0-100）',
    required: false,
    minimum: 0,
    maximum: 100,
  })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(100)
  progress?: number;

  @ApiProperty({ description: '予定工数（時間）', required: false, nullable: true })
  @IsOptional()
  @IsNumber()
  @Min(0)
  estimatedHours?: number | null;

  @ApiProperty({ description: '実績工数（時間）', required: false, nullable: true })
  @IsOptional()
  @IsNumber()
  @Min(0)
  actualHours?: number | null;

  @ApiProperty({ description: 'マイルストーン', required: false, nullable: true })
  @IsOptional()
  @IsString()
  milestone?: string | null;

  @ApiProperty({ description: 'カテゴリ', required: false, nullable: true })
  @IsOptional()
  @IsString()
  category?: string | null;

  @ApiProperty({ description: '並び順', required: false })
  @IsOptional()
  @IsInt()
  order?: number;
}

class UpdateTaskDto {
  @ApiProperty({ description: 'タスク名', required: false })
  @IsOptional()
  @IsString()
  title?: string;

  @ApiProperty({ description: '説明', required: false, nullable: true })
  @IsOptional()
  @IsString()
  description?: string | null;

  @ApiProperty({
    description: '親タスクID（null でルート化 / 付け替え）',
    required: false,
    nullable: true,
  })
  @IsOptional()
  @IsString()
  parentId?: string | null;

  @ApiProperty({
    description: 'ステータス',
    enum: TASK_STATUSES,
    required: false,
  })
  @IsOptional()
  @IsIn(TASK_STATUSES)
  status?: TaskStatus;

  @ApiProperty({
    description: '優先度',
    enum: TASK_PRIORITIES,
    required: false,
  })
  @IsOptional()
  @IsIn(TASK_PRIORITIES)
  priority?: TaskPriority;

  @ApiProperty({
    description: 'イシュー種別（EPIC/STORY/TASK/SUBTASK/BUG/OTHER）',
    enum: TASK_ISSUE_TYPES,
    required: false,
  })
  @IsOptional()
  @IsIn(TASK_ISSUE_TYPES)
  issueType?: TaskIssueType;

  @ApiProperty({
    description: '所属 Epic の TaskId。指定で差し替え / null で解除 / 省略で変更なし',
    required: false,
    nullable: true,
  })
  @IsOptional()
  @IsString()
  epicId?: string | null;

  @ApiProperty({
    description: 'ストーリーポイント。指定で更新 / null で解除 / 省略で変更なし',
    required: false,
    nullable: true,
  })
  @IsOptional()
  @IsNumber()
  @Min(0)
  storyPoints?: number | null;

  @ApiProperty({
    description: 'スプリント識別子。指定で更新 / null で解除 / 省略で変更なし',
    required: false,
    nullable: true,
  })
  @IsOptional()
  @IsString()
  sprint?: string | null;

  @ApiProperty({ description: '担当者名', required: false, nullable: true })
  @IsOptional()
  @IsString()
  assigneeName?: string | null;

  @ApiProperty({
    description: '担当ロールID',
    required: false,
    nullable: true,
  })
  @IsOptional()
  @IsString()
  assigneeRoleId?: string | null;

  @ApiProperty({
    description:
      '紐付けるイシューノードID。指定で紐付け差し替え / null で紐付け解除 / 省略で変更なし',
    required: false,
    nullable: true,
  })
  @IsOptional()
  @IsString()
  issueNodeId?: string | null;

  @ApiProperty({
    description: '達成条件（自由記述）。指定で更新 / null で解除 / 省略で変更なし',
    required: false,
    nullable: true,
  })
  @IsOptional()
  @IsString()
  acceptanceCriteria?: string | null;

  @ApiProperty({
    description: '領域（SubProject）ID。null で未設定',
    required: false,
    nullable: true,
  })
  @IsOptional()
  @IsString()
  subProjectId?: string | null;

  @ApiProperty({
    description:
      '紐付けるリスクID。指定で紐付け差し替え / null で紐付け解除 / 省略で変更なし',
    required: false,
    nullable: true,
  })
  @IsOptional()
  @IsString()
  riskId?: string | null;

  @ApiProperty({
    description:
      '紐付ける GAP（課題）ID。指定で紐付け差し替え / null で紐付け解除 / 省略で変更なし',
    required: false,
    nullable: true,
  })
  @IsOptional()
  @IsString()
  gapItemId?: string | null;

  @ApiProperty({
    description: '開始日（YYYY-MM-DD。日時は日本時間の日付に直す）',
    required: false,
    nullable: true,
  })
  @IsOptional()
  @IsDateString()
  startDate?: string | null;

  @ApiProperty({
    description: '期限日（YYYY-MM-DD。日時は日本時間の日付に直す）',
    required: false,
    nullable: true,
  })
  @IsOptional()
  @IsDateString()
  dueDate?: string | null;

  @ApiProperty({
    description: '進捗（0-100）',
    required: false,
    minimum: 0,
    maximum: 100,
  })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(100)
  progress?: number;

  @ApiProperty({ description: '予定工数（時間）', required: false, nullable: true })
  @IsOptional()
  @IsNumber()
  @Min(0)
  estimatedHours?: number | null;

  @ApiProperty({ description: '実績工数（時間）', required: false, nullable: true })
  @IsOptional()
  @IsNumber()
  @Min(0)
  actualHours?: number | null;

  @ApiProperty({ description: 'マイルストーン', required: false, nullable: true })
  @IsOptional()
  @IsString()
  milestone?: string | null;

  @ApiProperty({ description: 'カテゴリ', required: false, nullable: true })
  @IsOptional()
  @IsString()
  category?: string | null;

  @ApiProperty({ description: '並び順', required: false })
  @IsOptional()
  @IsInt()
  order?: number;
}

/** 一括更新で変えられる項目（計画・分類まわり）。検証規則は UpdateTaskDto と同じ。 */
class BulkTaskUpdateItemDto extends PickType(UpdateTaskDto, [
  'parentId',
  'status',
  'priority',
  'issueType',
  'epicId',
  'storyPoints',
  'sprint',
  'assigneeName',
  'assigneeRoleId',
  'subProjectId',
  'startDate',
  'dueDate',
  'progress',
  'milestone',
  'category',
  'order',
] as const) {
  @ApiProperty({ description: 'タスクID' })
  @IsString()
  id: string;
}

class BulkUpdateTasksDto {
  @ApiProperty({ type: [BulkTaskUpdateItemDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(1000)
  @ValidateNested({ each: true })
  @Type(() => BulkTaskUpdateItemDto)
  updates: BulkTaskUpdateItemDto[];
}

class SetBaselineDto {
  @ApiProperty({
    description: '対象のタスクID（省略でプロジェクト全体）',
    type: [String],
    required: false,
  })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  taskIds?: string[];

  @ApiProperty({ description: 'true でベースラインを消す', required: false })
  @IsOptional()
  @IsBoolean()
  clear?: boolean;
}

class AddDependencyDto {
  @ApiProperty({ description: '先行タスクID' })
  @IsString()
  predecessorId: string;

  @ApiProperty({
    description:
      '依存タイプ。FS=先行の終了後に開始（既定） / SS=先行の開始後に開始 / FF=先行の終了後に終了 / SF=先行の開始後に終了',
    enum: TASK_DEPENDENCY_TYPES,
    required: false,
  })
  @IsOptional()
  @IsIn(TASK_DEPENDENCY_TYPES)
  type?: TaskDependencyType;

  @ApiProperty({ description: 'ラグ（日）。負値は前倒し', required: false })
  @IsOptional()
  @IsInt()
  @Min(-365)
  @Max(365)
  lagDays?: number;
}

class ImportBacklogDto {
  @ApiProperty({
    description:
      'Backlog（nulab）の課題エクスポート CSV テキスト全体。frontend で文字コード（UTF-8/SJIS）を解決し、UTF-8 文字列で送る。',
  })
  @IsString()
  csv: string;
}

class ImportJiraDto {
  @ApiProperty({
    description:
      'Jira の課題エクスポート CSV テキスト全体。frontend で文字コード（UTF-8/SJIS）を解決し、UTF-8 文字列で送る。',
  })
  @IsString()
  csv: string;
}

class GenerateFromIssueTreeDto {
  @ApiProperty({
    description:
      '生成元のイシューツリーID。配下の打ち手・行動ノード（ACTION/COUNTERMEASURE/OPTION）をタスク化する。',
  })
  @IsString()
  issueTreeId: string;

  @ApiPropertyOptional({
    type: [String],
    description:
      'タスクにするノードのID。省略すると、まだタスクの無い打ち手・行動すべて（保留・不採用は除く）。',
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(1000)
  @IsString({ each: true })
  nodeIds?: string[];
}

class PlannedTaskDto {
  @ApiProperty({ description: '登録済みのタスクの日付を直すときの id', required: false, nullable: true })
  @IsOptional()
  @IsString()
  taskId?: string | null;

  @ApiProperty({ description: 'タスク名（知らせの文に使う）', required: false, nullable: true })
  @IsOptional()
  @IsString()
  title?: string | null;

  @ApiProperty({ description: '開始日（YYYY-MM-DD）', required: false, nullable: true })
  @IsOptional()
  @IsDateString()
  startDate?: string | null;

  @ApiProperty({ description: '期限日（YYYY-MM-DD）', required: false, nullable: true })
  @IsOptional()
  @IsDateString()
  dueDate?: string | null;

  @ApiProperty({ description: '担当者名。同じ期間の仕事の重なりを見る', required: false, nullable: true })
  @IsOptional()
  @IsString()
  assigneeName?: string | null;

  @ApiProperty({ description: '間に合わせるマイルストーンの名前', required: false, nullable: true })
  @IsOptional()
  @IsString()
  milestone?: string | null;

  @ApiProperty({ description: '先に終わらせる、登録済みのタスクの id', required: false, type: [String] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(50)
  @IsString({ each: true })
  predecessorIds?: string[];

  @ApiProperty({ description: '先に終わらせるものが同じ一覧の中にあるときの位置（0 から）', required: false, type: [Number] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(50)
  @IsInt({ each: true })
  @Min(0, { each: true })
  predecessorIndexes?: number[];
}

class CheckTaskDatesDto {
  @ApiProperty({ description: 'これから日付を入れるタスク', type: [PlannedTaskDto] })
  @IsArray()
  @ArrayMaxSize(200)
  @ValidateNested({ each: true })
  @Type(() => PlannedTaskDto)
  tasks: PlannedTaskDto[];
}

class SuggestMeetingTasksDto {
  @ApiProperty({ description: '実会議の id。この会議の議事録・決定事項・ネクストアクションを読む', required: false, nullable: true })
  @IsOptional()
  @IsString()
  meetingOccurrenceId?: string | null;

  @ApiProperty({ description: '貼り付けた議事録。登録していない会議のときに使う', required: false, nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(300_000)
  meetingText?: string | null;

  @ApiProperty({ description: '日程で考えてほしいこと', required: false, nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  focus?: string | null;
}

class TaskGapDto {
  @ApiProperty({ description: 'GAP一覧の項目の id。渡すと、登録してある内容を読む', required: false, nullable: true })
  @IsOptional()
  @IsString()
  gapItemId?: string | null;

  @ApiProperty({ description: '業務領域・項目の名前（gapItemId を渡さないとき）', required: false, nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  businessArea?: string | null;

  @ApiProperty({ description: '現状（ASIS）', required: false, nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(5000)
  asisDescription?: string | null;

  @ApiProperty({ description: '目指す姿（TOBE）', required: false, nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(5000)
  tobeDescription?: string | null;

  @ApiProperty({ description: '差（GAP）', required: false, nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(5000)
  gapDescription?: string | null;
}

class SuggestGapTasksDto {
  @ApiProperty({ description: 'タスクに分ける GAP（1〜50件）', type: () => [TaskGapDto] })
  @IsArray()
  @ArrayNotEmpty()
  @ArrayMaxSize(50)
  @ValidateNested({ each: true })
  @Type(() => TaskGapDto)
  gaps!: TaskGapDto[];

  @ApiProperty({ description: '日程で考えてほしいこと', required: false, nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  focus?: string | null;
}

@ApiTags('タスク')
@ApiBearerAuth()
@ProjectScopedAccess()
@UseGuards(ProjectAccessGuard)
@Controller('projects/:projectId/tasks')
export class TaskController {
  constructor(
    private readonly getTasksUseCase: GetTasksUseCase,
    private readonly createTaskUseCase: CreateTaskUseCase,
    private readonly bulkUpdateTasksUseCase: BulkUpdateTasksUseCase,
    private readonly setTaskBaselineUseCase: SetTaskBaselineUseCase,
    private readonly generateTasksFromIssueTreeUseCase: GenerateTasksFromIssueTreeUseCase,
    private readonly importBacklogTasksUseCase: ImportBacklogTasksUseCase,
    private readonly importJiraTasksUseCase: ImportJiraTasksUseCase,
    private readonly companyKeyService: CompanyKeyService,
    private readonly excelTaskImportService: ExcelTaskImportService,
    private readonly suggestMeetingTasksUseCase: SuggestMeetingTasksUseCase,
    private readonly checkTaskDatesUseCase: CheckTaskDatesUseCase,
  ) {}

  @Post('suggest-from-meeting')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: '会議の記録から、開始日・期限つきのタスクの案を AI で作る（登録はしない）',
    description:
      '議事録・決定事項・ネクストアクションからやることを取り出し、登録済みのタスクの日程・マイルストーン・これからの会議・期限・休みを見て日付を決める。日程のない登録済みのタスクには、日程だけの案を返す（taskId 付き）。',
  })
  @ApiParam({ name: 'projectId', description: 'プロジェクトID' })
  @ApiResponse({ status: 400, description: '会議に文章がない / AI鍵が未設定' })
  async suggestFromMeeting(
    @CurrentUser() user: CurrentUserPayload,
    @Param('projectId') projectId: string,
    @Body() dto: SuggestMeetingTasksDto,
  ): Promise<SuggestMeetingTasksOutput> {
    return this.suggestMeetingTasksUseCase.execute({ ...dto, userId: user.id, projectId });
  }

  @Post('suggest-from-gaps')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'GAP（課題）から、開始日・期限つきのタスクの案を AI で作る（登録はしない）',
    description:
      '現状と目指す姿の差を、埋めるためのタスクに分け、全体の日程・マイルストーン・期限・休みを見て日付を決める。案ごとの gapIndex は、渡した gaps の何番目か。登録するときは、タスク作成の gapItemId で GAP一覧の項目に紐付ける。',
  })
  @ApiParam({ name: 'projectId', description: 'プロジェクトID' })
  @ApiResponse({ status: 400, description: 'GAP に内容がない / AI鍵が未設定' })
  async suggestFromGaps(
    @CurrentUser() user: CurrentUserPayload,
    @Param('projectId') projectId: string,
    @Body() dto: SuggestGapTasksDto,
  ): Promise<SuggestMeetingTasksOutput> {
    return this.suggestMeetingTasksUseCase.execute({ ...dto, userId: user.id, projectId });
  }

  @Post('check-dates')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'これから入れる日付を、全体の日程と見比べる（保存はしない。AI は使わない）',
    description:
      'マイルストーンに間に合わない、休みに当たる、先に終わらせるタスクより早く始まる、同じ人の仕事が重なりすぎる、期限が過ぎている、を1件ごとに文で返す。マイルストーンの一覧も返す。',
  })
  @ApiParam({ name: 'projectId', description: 'プロジェクトID' })
  async checkDates(
    @CurrentUser() user: CurrentUserPayload,
    @Param('projectId') projectId: string,
    @Body() dto: CheckTaskDatesDto,
  ): Promise<CheckTaskDatesOutput> {
    return this.checkTaskDatesUseCase.execute({ userId: user.id, projectId, tasks: dto.tasks });
  }

  @Get()
  @ApiOperation({
    summary:
      'プロジェクトのタスク一覧取得（フラット tasks[] + dependencies[]）',
  })
  @ApiParam({ name: 'projectId', description: 'プロジェクトID' })
  @ApiQuery({
    name: 'issueNodeId',
    required: false,
    description: '指定すると、その紐付けノードのタスクのみに絞り込む',
  })
  @ApiResponse({ status: 403, description: '権限がありません' })
  @ApiResponse({ status: 404, description: 'プロジェクトが見つかりません' })
  async list(
    @CurrentUser() user: CurrentUserPayload,
    @Param('projectId') projectId: string,
    @Query('issueNodeId') issueNodeId?: string,
  ): Promise<TaskListOutput> {
    return this.getTasksUseCase.execute({
      userId: user.id,
      projectId,
      issueNodeId,
    });
  }

  @Post()
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'タスク作成' })
  @ApiParam({ name: 'projectId', description: 'プロジェクトID' })
  @ApiResponse({ status: 201, description: '作成成功' })
  @ApiResponse({ status: 403, description: '権限がありません' })
  @ApiResponse({ status: 404, description: 'プロジェクトが見つかりません' })
  async create(
    @CurrentUser() user: CurrentUserPayload,
    @Param('projectId') projectId: string,
    @Body() dto: CreateTaskDto,
  ): Promise<TaskOutput> {
    return this.createTaskUseCase.execute({
      userId: user.id,
      principal: user,
      projectId,
      parentId: dto.parentId,
      title: dto.title,
      description: dto.description,
      status: dto.status,
      priority: dto.priority,
      issueType: dto.issueType,
      epicId: dto.epicId,
      storyPoints: dto.storyPoints,
      sprint: dto.sprint,
      assigneeName: dto.assigneeName,
      assigneeRoleId: dto.assigneeRoleId,
      issueNodeId: dto.issueNodeId,
      acceptanceCriteria: dto.acceptanceCriteria,
      subProjectId: dto.subProjectId,
      riskId: dto.riskId,
      gapItemId: dto.gapItemId,
      startDate: toJstDay(dto.startDate),
      dueDate: toJstDay(dto.dueDate),
      progress: dto.progress,
      estimatedHours: dto.estimatedHours,
      actualHours: dto.actualHours,
      milestone: dto.milestone,
      category: dto.category,
      order: dto.order,
    });
  }

  @Put('bulk')
  @ApiOperation({
    summary: 'タスクの一括更新（並べ替え・日程ずらし・複数選択の編集）。全タスクを返す',
  })
  @ApiParam({ name: 'projectId', description: 'プロジェクトID' })
  async bulkUpdate(
    @CurrentUser() user: CurrentUserPayload,
    @Param('projectId') projectId: string,
    @Body() dto: BulkUpdateTasksDto,
  ): Promise<{ tasks: TaskOutput[] }> {
    const tasks = await this.bulkUpdateTasksUseCase.execute({
      userId: user.id,
      principal: user,
      projectId,
      updates: dto.updates.map((u) => ({
        ...u,
        startDate: toJstDay(u.startDate),
        dueDate: toJstDay(u.dueDate),
      })),
    });
    return { tasks };
  }

  @Post('baseline')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: '現在の日程をベースライン（計画の基準）として記録 / 消去' })
  @ApiParam({ name: 'projectId', description: 'プロジェクトID' })
  async setBaseline(
    @CurrentUser() user: CurrentUserPayload,
    @Param('projectId') projectId: string,
    @Body() dto: SetBaselineDto,
  ): Promise<{ updated: number }> {
    return this.setTaskBaselineUseCase.execute({
      userId: user.id,
      principal: user,
      projectId,
      taskIds: dto.taskIds,
      clear: dto.clear,
    });
  }

  @Post('generate-from-issue-tree')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({
    summary:
      'イシューツリーから一旦のガントを自動生成（打ち手・行動ノードをタスク化／親子を引き継ぎ／論点を自動紐付け）',
  })
  @ApiParam({ name: 'projectId', description: 'プロジェクトID' })
  @ApiResponse({
    status: 201,
    description: '生成完了（created / skipped を返す）',
  })
  @ApiResponse({ status: 403, description: '権限がありません' })
  @ApiResponse({
    status: 404,
    description: 'プロジェクト / イシューツリーが見つかりません',
  })
  async generateFromIssueTree(
    @CurrentUser() user: CurrentUserPayload,
    @Param('projectId') projectId: string,
    @Body() dto: GenerateFromIssueTreeDto,
  ): Promise<{ created: number; skipped: number }> {
    return this.generateTasksFromIssueTreeUseCase.execute({
      userId: user.id,
      principal: user,
      projectId,
      issueTreeId: dto.issueTreeId,
      nodeIds: dto.nodeIds,
    });
  }

  @Post('import-backlog')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({
    summary:
      'Backlog（nulab）課題CSVの取り込み（課題キーで照合して作成 / 更新。親課題キー→parentIdを解決）',
  })
  @ApiParam({ name: 'projectId', description: 'プロジェクトID' })
  @ApiResponse({
    status: 201,
    description: '取り込み完了（created / updated / skipped / errors を返す）',
  })
  @ApiResponse({ status: 403, description: '権限がありません' })
  @ApiResponse({ status: 404, description: 'プロジェクトが見つかりません' })
  async importBacklog(
    @CurrentUser() user: CurrentUserPayload,
    @Param('projectId') projectId: string,
    @Body() dto: ImportBacklogDto,
  ): Promise<ImportBacklogTasksOutput> {
    return this.importBacklogTasksUseCase.execute({
      userId: user.id,
      principal: user,
      projectId,
      csv: dto.csv,
    });
  }

  @Post('import-jira')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({
    summary:
      'Jira 課題CSVの取り込み（2パスで親キー→parentIdを解決・sourceKey冪等upsert）',
  })
  @ApiParam({ name: 'projectId', description: 'プロジェクトID' })
  @ApiResponse({
    status: 201,
    description: '取り込み完了（created / updated / skipped / errors を返す）',
  })
  @ApiResponse({ status: 403, description: '権限がありません' })
  @ApiResponse({ status: 404, description: 'プロジェクトが見つかりません' })
  async importJira(
    @CurrentUser() user: CurrentUserPayload,
    @Param('projectId') projectId: string,
    @Body() dto: ImportJiraDto,
  ): Promise<ImportJiraTasksOutput> {
    return this.importJiraTasksUseCase.execute({
      userId: user.id,
      principal: user,
      projectId,
      csv: dto.csv,
    });
  }

  @Post('import-excel-ai')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({
    summary:
      'Excel(.xlsx)を生成AIで読み取り、大項目/中項目などの階層を推測してタスクを自動生成',
  })
  @ApiParam({ name: 'projectId', description: 'プロジェクトID' })
  @ApiConsumes('multipart/form-data')
  @ApiResponse({ status: 201, description: '生成完了（created / rootCount / preview を返す）' })
  @ApiResponse({ status: 400, description: 'AI鍵未設定 / ファイル不正' })
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 4 * 1024 * 1024 } }))
  async importExcelAi(
    @CurrentUser() user: CurrentUserPayload,
    @Param('projectId') projectId: string,
    @UploadedFile() file: Express.Multer.File,
    @Body() body: { instructions?: string },
  ) {
    if (!file) throw new BadRequestException('Excelファイルがありません');
    const name = (file.originalname || '').toLowerCase();
    if (!name.endsWith('.xlsx') && !name.endsWith('.xls') && !file.mimetype.includes('sheet')) {
      throw new BadRequestException('Excel（.xlsx）ファイルをアップロードしてください');
    }
    const apiKey = await this.companyKeyService.resolveForProject(projectId, user.id);
    if (!apiKey) {
      throw new BadRequestException(
        'Anthropic APIキーが未設定です。会社管理またはユーザー設定で設定してください。',
      );
    }
    try {
      return await this.excelTaskImportService.importFromXlsx({
        projectId,
        bytes: file.buffer,
        instructions: body?.instructions,
        apiKey,
        userId: user.id,
      });
    } catch (e) {
      throw new BadRequestException(
        (e as Error)?.message ?? 'Excelの取込に失敗しました',
      );
    }
  }
}

@ApiTags('タスク')
@ApiBearerAuth()
@ProjectScopedAccess()
@UseGuards(ProjectAccessGuard)
@Controller('tasks')
export class TaskByIdController {
  constructor(
    private readonly getTaskUseCase: GetTaskUseCase,
    private readonly updateTaskUseCase: UpdateTaskUseCase,
    private readonly deleteTaskUseCase: DeleteTaskUseCase,
    private readonly addTaskDependencyUseCase: AddTaskDependencyUseCase,
    private readonly removeTaskDependencyUseCase: RemoveTaskDependencyUseCase,
  ) {}

  @Get(':id')
  @ApiOperation({ summary: 'タスク取得' })
  @ApiParam({ name: 'id', description: 'タスクID' })
  @ApiResponse({ status: 403, description: '権限がありません' })
  @ApiResponse({ status: 404, description: 'タスクが見つかりません' })
  async get(
    @CurrentUser() user: CurrentUserPayload,
    @Param('id') id: string,
  ): Promise<TaskOutput> {
    return this.getTaskUseCase.execute({
      userId: user.id,
      principal: user,
      taskId: id,
    });
  }

  @Put(':id')
  @ApiOperation({
    summary:
      'タスク更新（親付け替え / ステータス / 進捗 / 期日 / 担当 / 並び順 など任意フィールド）',
  })
  @ApiParam({ name: 'id', description: 'タスクID' })
  @ApiResponse({ status: 403, description: '権限がありません' })
  @ApiResponse({ status: 404, description: 'タスクが見つかりません' })
  async update(
    @CurrentUser() user: CurrentUserPayload,
    @Param('id') id: string,
    @Body() dto: UpdateTaskDto,
  ): Promise<TaskOutput> {
    return this.updateTaskUseCase.execute({
      userId: user.id,
      principal: user,
      taskId: id,
      parentId: dto.parentId,
      title: dto.title,
      description: dto.description,
      status: dto.status,
      priority: dto.priority,
      issueType: dto.issueType,
      epicId: dto.epicId,
      storyPoints: dto.storyPoints,
      sprint: dto.sprint,
      assigneeName: dto.assigneeName,
      assigneeRoleId: dto.assigneeRoleId,
      issueNodeId: dto.issueNodeId,
      acceptanceCriteria: dto.acceptanceCriteria,
      subProjectId: dto.subProjectId,
      riskId: dto.riskId,
      gapItemId: dto.gapItemId,
      startDate: toJstDay(dto.startDate),
      dueDate: toJstDay(dto.dueDate),
      progress: dto.progress,
      estimatedHours: dto.estimatedHours,
      actualHours: dto.actualHours,
      milestone: dto.milestone,
      category: dto.category,
      order: dto.order,
    });
  }

  @Delete(':id')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'タスク削除（子タスク・依存関係はカスケード削除）' })
  @ApiParam({ name: 'id', description: 'タスクID' })
  @ApiResponse({ status: 403, description: '権限がありません' })
  @ApiResponse({ status: 404, description: 'タスクが見つかりません' })
  async delete(
    @CurrentUser() user: CurrentUserPayload,
    @Param('id') id: string,
  ): Promise<{ success: boolean }> {
    await this.deleteTaskUseCase.execute({
      userId: user.id,
      principal: user,
      taskId: id,
    });
    return { success: true };
  }

  @Post(':id/dependencies')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({
    summary: 'タスク依存追加（:id を後続として predecessorId に依存させる）',
  })
  @ApiParam({ name: 'id', description: '後続タスクID（successor）' })
  @ApiResponse({ status: 201, description: '作成成功' })
  @ApiResponse({ status: 403, description: '権限がありません' })
  @ApiResponse({ status: 404, description: 'タスクが見つかりません' })
  async addDependency(
    @CurrentUser() user: CurrentUserPayload,
    @Param('id') id: string,
    @Body() dto: AddDependencyDto,
  ): Promise<TaskDependencyOutput> {
    return this.addTaskDependencyUseCase.execute({
      userId: user.id,
      principal: user,
      successorId: id,
      predecessorId: dto.predecessorId,
      type: dto.type,
      lagDays: dto.lagDays,
    });
  }

  @Delete('dependencies/:depId')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'タスク依存削除（依存IDで削除）' })
  @ApiParam({ name: 'depId', description: '依存関係ID' })
  @ApiResponse({ status: 403, description: '権限がありません' })
  @ApiResponse({ status: 404, description: '依存関係が見つかりません' })
  async removeDependency(
    @CurrentUser() user: CurrentUserPayload,
    @Param('depId') depId: string,
  ): Promise<{ success: boolean }> {
    await this.removeTaskDependencyUseCase.execute({
      userId: user.id,
      principal: user,
      dependencyId: depId,
    });
    return { success: true };
  }
}
