import { Module } from '@nestjs/common';
import { APP_FILTER, APP_GUARD, APP_INTERCEPTOR } from '@nestjs/core';
import { JwtModule } from '@nestjs/jwt';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { ScheduleModule } from '@nestjs/schedule';

// Domain
import {
  USER_REPOSITORY,
  ORGANIZATION_REPOSITORY,
  PROJECT_REPOSITORY,
  ROLE_REPOSITORY,
  TABLE_REPOSITORY,
  COLUMN_REPOSITORY,
  BUSINESS_FLOW_REPOSITORY,
  FLOW_NODE_REPOSITORY,
  FLOW_FOLDER_REPOSITORY,
  FLOW_DEFINITION_REPOSITORY,
  FLOW_NODE_LINK_REPOSITORY,
  CRUD_MAPPING_REPOSITORY,
  PROJECT_PHASE_REPOSITORY,
  GAP_ITEM_REPOSITORY,
  ISSUE_TREE_REPOSITORY,
  ISSUE_NODE_REPOSITORY,
  TASK_REPOSITORY,
  TASK_COMMENT_REPOSITORY,
  DFD_REPOSITORY,
  DATA_OBJECT_REPOSITORY,
  INFORMATION_TYPE_REPOSITORY,
  SYSTEM_REPOSITORY,
  CONSTRAINT_REPOSITORY,
  DATA_SOURCE_LOCATION_REPOSITORY,
  DAILY_DIGEST_REPOSITORY,
  GLOSSARY_TERM_REPOSITORY,
  STAKEHOLDER_REPOSITORY,
  MEETING_REPOSITORY,
  RISK_REPOSITORY,
  RISK_CATEGORY_REPOSITORY,
  SUPPLIER_REPOSITORY,
  PRODUCT_REPOSITORY,
  DEMAND_DATA_REPOSITORY,
  REPORT_CALENDAR_REPOSITORY,
  INTEREST_MATRIX_ROW_REPOSITORY,
  ASIS_MEMO_REPOSITORY,
  TOBE_VISION_REPOSITORY,
  TOBE_ROADMAP_REPOSITORY,
  ROADMAP_PHASE_REPOSITORY,
  KPI_REPOSITORY,
  // Knowledge graph batch ingestion
  INGESTION_BATCH_REPOSITORY,
  INGESTION_FILE_REPOSITORY,
  KNOWLEDGE_REPOSITORY,
  PROJECT_KNOWLEDGE_SETTINGS_REPOSITORY,
  ORGANIZATION_INVITE_REPOSITORY,
  PASSWORD_HASH_SERVICE,
  TOKEN_SERVICE,
  GOOGLE_VERIFIER_SERVICE,
} from './domain';

// Application
import {
  RegisterUserUseCase,
  LoginUserUseCase,
  GetCurrentUserUseCase,
  UpdateCurrentUserUseCase,
  ChangePasswordUseCase,
  CreateOrganizationUseCase,
  GetOrganizationsUseCase,
  CreateProjectUseCase,
  GetProjectsUseCase,
  UpdateProjectUseCase,
  DeleteProjectUseCase,
  CreateRoleUseCase,
  GetRolesUseCase,
  UpdateRoleUseCase,
  // ProjectPhase
  CreatePhaseUseCase,
  GetPhasesUseCase,
  GetPhaseUseCase,
  InitializePhasesUseCase,
  UpdatePhaseUseCase,
  TransitionPhaseUseCase,
  DeletePhaseUseCase,
  // GapItem
  CreateGapItemUseCase,
  GetGapItemsUseCase,
  GetGapItemUseCase,
  UpdateGapItemUseCase,
  ResolveGapItemUseCase,
  ReopenGapItemUseCase,
  DeleteGapItemUseCase,
  // IssueTree
  CreateIssueTreeUseCase,
  GetIssueTreesUseCase,
  GetIssueTreeUseCase,
  UpdateIssueTreeUseCase,
  DeleteIssueTreeUseCase,
  MergeIssueTreesUseCase,
  AddIssueNodeUseCase,
  UpdateIssueNodeUseCase,
  DeleteIssueNodeUseCase,
  SetNodeVerificationUseCase,
  ListProjectIssueNodesUseCase,
  // FlowFolder
  CreateFlowFolderUseCase,
  GetFlowFoldersUseCase,
  RenameFlowFolderUseCase,
  MoveFlowFolderUseCase,
  DeleteFlowFolderUseCase,
  // FlowDefinition
  GetFlowDefinitionUseCase,
  UpsertFlowDefinitionUseCase,
  ListFlowDefinitionsUseCase,
  // FlowNodeLink
  CreateNodeLinkUseCase,
  GetNodeLinksUseCase,
  DeleteNodeLinkUseCase,
  // FlowNode child-flow drill-down
  CreateNodeChildFlowUseCase,
  // FlowTree (project-wide hierarchy map)
  GetFlowTreeUseCase,
  // Task
  CreateTaskUseCase,
  GetTasksUseCase,
  GetTaskUseCase,
  UpdateTaskUseCase,
  BulkUpdateTasksUseCase,
  SetTaskBaselineUseCase,
  DeleteTaskUseCase,
  AddTaskDependencyUseCase,
  RemoveTaskDependencyUseCase,
  ImportBacklogTasksUseCase,
  ImportJiraTasksUseCase,
  GenerateTasksFromIssueTreeUseCase,
  SuggestMeetingTasksUseCase,
  CheckTaskDatesUseCase,
  // 外部トラッカー Webhook（秘密の生成/再生成/無効化/URL取得）
  ManageTrackerWebhookUseCase,
  // 外部トラッカー Webhook 受信（token検証→単一import / 削除=クローズ）
  ProcessTrackerWebhookUseCase,
  // AI使用量サマリ（モデル別/領域別/概算コスト）
  GetLlmUsageSummaryUseCase,
  // Task Comment
  CreateTaskCommentUseCase,
  GetTaskCommentsUseCase,
  UpdateTaskCommentUseCase,
  DeleteTaskCommentUseCase,
  // DFD
  GetFlowDfdUseCase,
  GenerateFlowDfdUseCase,
  GetProjectDfdUseCase,
  GenerateProjectDfdUseCase,
  AddDfdNodeUseCase,
  UpdateDfdNodeUseCase,
  DeleteDfdNodeUseCase,
  AddDfdFlowUseCase,
  UpdateDfdFlowUseCase,
  DeleteDfdFlowUseCase,
  SaveDfdPositionsUseCase,
  ListDfdDiagramsUseCase,
  CreateExtraDfdUseCase,
  GetDfdDiagramUseCase,
  UpdateDfdDiagramUseCase,
  DeleteDfdDiagramUseCase,
  // DataObject（オブジェクト関係性マップ・ER図）
  GetObjectGraphUseCase,
  CreateDataObjectUseCase,
  UpdateDataObjectUseCase,
  UpdateDataObjectSubProjectUseCase,
  DeleteDataObjectUseCase,
  CreateObjectRelationUseCase,
  UpdateObjectRelationUseCase,
  DeleteObjectRelationUseCase,
  SaveObjectPositionsUseCase,
  ImportFromDfdUseCase,
  ImportMermaidUseCase,
  GetErGraphUseCase,
  LinkTableToObjectUseCase,
  SaveErPositionsUseCase,
  // InformationType
  GetInformationTypesUseCase,
  CreateInformationTypeUseCase,
  UpdateInformationTypeUseCase,
  DeleteInformationTypeUseCase,
  // System
  GetSystemsUseCase,
  CreateSystemUseCase,
  UpdateSystemUseCase,
  DeleteSystemUseCase,
  // Constraint
  GetConstraintsUseCase,
  CreateConstraintUseCase,
  UpdateConstraintUseCase,
  DeleteConstraintUseCase,
  // DataSourceLocation（一次データ所在マップ）
  GetDataSourceLocationsUseCase,
  CreateDataSourceLocationUseCase,
  UpdateDataSourceLocationUseCase,
  DeleteDataSourceLocationUseCase,
  ApproveDataSourceLocationUseCase,
  // DailyDigest（日次ダイジェスト）
  GetDailyDigestsUseCase,
  CreateDailyDigestUseCase,
  UpdateDailyDigestUseCase,
  DeleteDailyDigestUseCase,
  ApproveDailyDigestUseCase,
  // GlossaryTerm（用語集 / 用語対応表）
  GetGlossaryTermsUseCase,
  CreateGlossaryTermUseCase,
  UpdateGlossaryTermUseCase,
  DeleteGlossaryTermUseCase,
  ManageGlossaryTermMappingUseCase,
  // Stakeholder
  CreateStakeholderUseCase,
  GetStakeholdersUseCase,
  UpdateStakeholderUseCase,
  DeleteStakeholderUseCase,
  // Meeting
  CreateMeetingUseCase,
  GetMeetingsUseCase,
  UpdateMeetingUseCase,
  DeleteMeetingUseCase,
  SetMeetingStakeholdersUseCase,
  SetMeetingSubProjectsUseCase,
  // Risk
  CreateRiskUseCase,
  GetRisksUseCase,
  SuggestRisksUseCase,
  GetRiskSignsUseCase,
  FillRisksUseCase,
  ReviewRiskUseCase,
  UpdateRiskUseCase,
  DeleteRiskUseCase,
  // RiskCategory
  CreateRiskCategoryUseCase,
  GetRiskCategoriesUseCase,
  UpdateRiskCategoryUseCase,
  DeleteRiskCategoryUseCase,
  // Supplier
  CreateSupplierUseCase,
  GetSuppliersUseCase,
  UpdateSupplierUseCase,
  DeleteSupplierUseCase,
  // Product
  CreateProductUseCase,
  GetProductsUseCase,
  UpdateProductUseCase,
  DeleteProductUseCase,
  // DemandData
  CreateDemandDataUseCase,
  GetDemandDataUseCase,
  UpdateDemandDataUseCase,
  DeleteDemandDataUseCase,
  // ReportCalendar
  CreateReportCalendarUseCase,
  GetReportCalendarsUseCase,
  UpdateReportCalendarUseCase,
  DeleteReportCalendarUseCase,
  // InterestMatrixRow
  CreateInterestMatrixRowUseCase,
  GetInterestMatrixRowsUseCase,
  UpdateInterestMatrixRowUseCase,
  DeleteInterestMatrixRowUseCase,
  // AsisMemo
  CreateAsisMemoUseCase,
  GetAsisMemosUseCase,
  UpdateAsisMemoUseCase,
  DeleteAsisMemoUseCase,
  // TobeVision
  CreateTobeVisionUseCase,
  GetTobeVisionsUseCase,
  UpdateTobeVisionUseCase,
  DeleteTobeVisionUseCase,
  // TobeRoadmap
  CreateTobeRoadmapUseCase,
  GetTobeRoadmapsUseCase,
  UpdateTobeRoadmapUseCase,
  DeleteTobeRoadmapUseCase,
  // RoadmapPhase
  CreateRoadmapPhaseUseCase,
  GetRoadmapPhasesUseCase,
  UpdateRoadmapPhaseUseCase,
  DeleteRoadmapPhaseUseCase,
  // KPI（業務KPI・AI精度KPI）
  ListKpisUseCase,
  CreateKpiUseCase,
  UpdateKpiUseCase,
  DeleteKpiUseCase,
  SetKpiInformationTypesUseCase,
  GetFlowIoSummaryUseCase,
  GenerateKpisUseCase,
  // Ingestion（取り込みバッチ/ファイル）
  CreateIngestionBatchUseCase,
  GetIngestionBatchesUseCase,
  GetIngestionBatchDetailUseCase,
  ResumeBatchUseCase,
  CancelBatchUseCase,
  RetryFileUseCase,
  SkipFileUseCase,
  ImportExternalMaterialUseCase,
  // Knowledge（ナレッジグラフ read + node/document/relation 編集）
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
  // KnowledgeSettings（課金ガード設定）
  GetOrCreateSettingsUseCase,
  UpdateSettingsUseCase,
  // Invite
  PreviewInviteUseCase,
  AcceptInviteUseCase,
  CreateInviteUseCase,
  ListInvitesUseCase,
  RevokeInviteUseCase,
  LoginWithGoogleUseCase,
} from './application';

// Infrastructure
import {
  PrismaModule,
  UserRepositoryImpl,
  OrganizationRepositoryImpl,
  ProjectRepositoryImpl,
  RoleRepositoryImpl,
  PrismaTableRepository,
  PrismaColumnRepository,
  PrismaBusinessFlowRepository,
  PrismaFlowNodeRepository,
  FlowFolderRepositoryImpl,
  FlowDefinitionRepositoryImpl,
  FlowNodeLinkRepositoryImpl,
  PrismaCrudMappingRepository,
  ProjectPhaseRepositoryImpl,
  GapItemRepositoryImpl,
  IssueTreeRepositoryImpl,
  IssueNodeRepositoryImpl,
  TaskRepositoryImpl,
  TaskCommentRepositoryImpl,
  DfdRepositoryImpl,
  DataObjectRepositoryImpl,
  InformationTypeRepositoryImpl,
  SystemRepositoryImpl,
  ConstraintRepositoryImpl,
  DataSourceLocationRepositoryImpl,
  DailyDigestRepositoryImpl,
  GlossaryTermRepositoryImpl,
  StakeholderRepositoryImpl,
  MeetingRepositoryImpl,
  RiskRepositoryImpl,
  RiskCategoryRepositoryImpl,
  SupplierRepositoryImpl,
  ProductRepositoryImpl,
  DemandDataRepositoryImpl,
  ReportCalendarRepositoryImpl,
  InterestMatrixRowRepositoryImpl,
  AsisMemoRepositoryImpl,
  TobeVisionRepositoryImpl,
  TobeRoadmapRepositoryImpl,
  RoadmapPhaseRepositoryImpl,
  KpiRepositoryImpl,
  // Knowledge graph batch ingestion
  IngestionBatchRepositoryImpl,
  IngestionFileRepositoryImpl,
  KnowledgeRepositoryImpl,
  ProjectKnowledgeSettingsRepositoryImpl,
  OrganizationInviteRepositoryImpl,
  BcryptPasswordHashService,
  JwtTokenService,
  ProjectAccessService,
  ProjectBundleService,
  EntityJsonService,
  GoogleAuthLibraryVerifierService,
} from './infrastructure';

// Presentation
import {
  AuthController,
  InviteController,
  OrganizationController,
  ProjectController,
  ProjectByIdController,
  ProjectMemberController,
  ProjectMyAccessController,
  RoleController,
  TableController,
  BusinessFlowController,
  FlowFolderController,
  FlowFolderByIdController,
  FlowDefinitionController,
  ProjectPhaseController,
  PhaseByIdController,
  GapItemController,
  GapItemByIdController,
  IssueTreeController,
  TaskController,
  TaskByIdController,
  TaskCommentController,
  TaskCommentByIdController,
  DfdController,
  DataObjectController,
  StakeholderController,
  StakeholderByIdController,
  StakeholderAssignmentController,
  MeetingController,
  MeetingByIdController,
  RiskController,
  RiskByIdController,
  RiskCategoryController,
  RiskCategoryByIdController,
  SupplierController,
  SupplierByIdController,
  ProductController,
  ProductByIdController,
  DemandDataController,
  DemandDataByIdController,
  ReportCalendarController,
  ReportCalendarByIdController,
  InterestMatrixRowController,
  InterestMatrixRowByIdController,
  AsisMemoController,
  AsisMemoByIdController,
  TobeVisionController,
  TobeVisionByIdController,
  TobeRoadmapController,
  TobeRoadmapByIdController,
  ProjectCharterController,
  ChangeLogController,
  AdoptionStatusController,
  AdoptionStatusByIdController,
  KpiController,
  ProjectBundleController,
  OrganizationProjectImportController,
  ExportSchemaController,
  EntityJsonController,
  EntityJsonSchemaController,
  FeatureIoController,
  FeatureIoSchemaController,
  JwtAuthGuard,
  DomainExceptionFilter,
  PrismaExceptionFilter,
  IproWebhookSourceController,
  IproActivityWebhookController,
  IproChatHistoryController,
} from './presentation';
import { ChangeLogInterceptor } from './presentation/interceptors/change-log.interceptor';
import { HealthController } from './presentation/controllers/health.controller';
import { RequirementController } from './presentation/controllers/requirement.controller';
import { ProjectReadinessController } from './presentation/controllers/project-readiness.controller';
import { UserSettingsController } from './presentation/controllers/user-settings.controller';
import { ApiKeyController } from './presentation/controllers/api-key.controller';
import { UserApiTokenController } from './presentation/controllers/user-api-token.controller';
import { GithubConnectionController } from './presentation/controllers/github-connection.controller';
import {
  PageScreenshotController,
  PageScreenshotByIdController,
} from './presentation/controllers/page-screenshot.controller';
import {
  ProjectScreenController,
  ProjectScreenImageController,
  ScreenByIdController,
  ScreenImageByIdController,
} from './presentation/controllers/screen.controller';
import { CronController } from './presentation/controllers/cron.controller';
import { CodeCatalogController } from './presentation/controllers/code-catalog.controller';
import { DatabaseConnectionController } from './presentation/controllers/database-connection.controller';
import { AttachmentController } from './presentation/controllers/attachment.controller';
import { AttachmentTextController } from './presentation/controllers/attachment-text.controller';
import {
  InformationTypeController,
  InformationTypeByIdController,
} from './presentation/controllers/information-type.controller';
import {
  SystemController,
  SystemByIdController,
} from './presentation/controllers/system.controller';
import {
  ConstraintController,
  ConstraintByIdController,
} from './presentation/controllers/constraint.controller';
import {
  DataSourceLocationController,
  DataSourceLocationByIdController,
} from './presentation/controllers/data-source-location.controller';
import {
  DailyDigestController,
  DailyDigestByIdController,
} from './presentation/controllers/daily-digest.controller';
import {
  GlossaryTermController,
  GlossaryTermByIdController,
  GlossaryTermMappingController,
} from './presentation/controllers/glossary-term.controller';
import {
  RoadmapPhaseController,
  RoadmapPhaseByIdController,
} from './presentation/controllers/roadmap-phase.controller';
import { SubProjectController } from './presentation/controllers/sub-project.controller';
import { AnalysisController } from './presentation/controllers/analysis.controller';
import { GapLedgerController } from './presentation/controllers/gap-ledger.controller';
import { FlowContentService } from './infrastructure/services/flow-content.service';
import { CruoaController } from './presentation/controllers/cruoa.controller';
import {
  OverviewMatrixController,
  OverviewMatrixByIdController,
} from './presentation/controllers/overview-matrix.controller';
import {
  ImageBoardController,
  ImageBoardByIdController,
} from './presentation/controllers/image-board.controller';
import {
  MeetingDocumentController,
  MeetingDocumentByIdController,
} from './presentation/controllers/meeting-document.controller';
import {
  MeetingOccurrenceController,
  MeetingOccurrenceByIdController,
} from './presentation/controllers/meeting-occurrence.controller';
import { InquiryController, InquiryByIdController } from './presentation/controllers/inquiry.controller';
import { DecisionController, DecisionByIdController } from './presentation/controllers/decision.controller';
import { InquiryService } from './infrastructure/services/inquiry.service';
import { DecisionService } from './infrastructure/services/decision.service';
import {
  DiagramElementController,
  DiagramElementByIdController,
} from './presentation/controllers/diagram-element.controller';
import {
  NodeAttachmentController,
  NodeAttachmentByIdController,
} from './presentation/controllers/node-attachment.controller';
import { ClaudeService } from './infrastructure/services/claude.service';
import { IproBotGatewayService } from './infrastructure/services/ipro-bot-gateway.service';
import { ExcelTaskImportService } from './infrastructure/services/excel-task-import.service';
import { ApiKeyService } from './infrastructure/services/api-key.service';
import { UserApiTokenService } from './infrastructure/services/user-api-token.service';
import { CryptoService } from './infrastructure/services/crypto.service';
import { CompanyKeyService } from './infrastructure/services/company-key.service';
import { ShareLinkService } from './infrastructure/services/share-link.service';
import { ShareLinkController } from './presentation/controllers/share-link.controller';
import { SharedViewController } from './presentation/controllers/shared-view.controller';
import { GithubService } from './infrastructure/services/github.service';
import { CodeExtractionService } from './infrastructure/services/code-extraction.service';
import { LlmUsageRecorder } from './infrastructure/services/llm-usage-recorder.service';
import { AttachmentRegisterService } from './infrastructure/services/attachment-register.service';
import { FileDeliveryService } from './infrastructure/services/file-delivery.service';
import { FileTicketService } from './infrastructure/services/file-ticket.service';
import { SyncService } from './infrastructure/services/sync.service';
import { ScreenshotImportService } from './infrastructure/services/screenshot-import.service';
import { ScreenService } from './infrastructure/services/screen.service';
import { SyncSchedulerService } from './infrastructure/services/sync-scheduler.service';
import { QStashService } from './infrastructure/services/qstash.service';
import { JobService } from './infrastructure/services/job.service';
import { OperationHistoryService } from './infrastructure/operation-history/operation-history.service';
import { DeletedItemsController } from './presentation/controllers/deleted-items.controller';
import { OperationHistoryController } from './presentation/controllers/operation-history.controller';
import { OperationHistoryInterceptor } from './presentation/interceptors/operation-history.interceptor';
import { TaskWebhookService } from './infrastructure/services/task-webhook.service';
import { TrackerImportService } from './infrastructure/services/trackers/tracker-import.service';
import { IproActivityIngestService } from './infrastructure/services/ipro-activity-ingest.service';
import { IproChatHistoryService } from './infrastructure/services/ipro-chat-history.service';
import { CrmApiService } from './infrastructure/crm-inbox/crm-api.service';
import { MeetingTaskDraftsUseCase } from './application/use-cases/task/meeting-task-drafts.use-case';
import { MeetingTaskDraftQueue } from './infrastructure/services/meeting-task-draft-queue.service';
import { MeetingTaskDraftController } from './presentation/controllers/meeting-task-draft.controller';
import { CrmConnectionService } from './infrastructure/crm-inbox/crm-connection.service';
import { CrmInboxService } from './infrastructure/crm-inbox/crm-inbox.service';
import { CrmIngestService } from './infrastructure/crm-inbox/crm-ingest.service';
import { CrmPlacementService } from './infrastructure/crm-inbox/crm-placement.service';
import { CrmProjectService } from './infrastructure/crm-inbox/crm-project.service';
import { CrmConnectionController } from './presentation/controllers/crm-connection.controller';
import { CrmInboxController } from './presentation/controllers/crm-inbox.controller';
import { CrmProjectController } from './presentation/controllers/crm-project.controller';
import { CrmWebhookController } from './presentation/controllers/crm-webhook.controller';
import { WebhookController } from './presentation/controllers/webhook.controller';
import { TrackerConnectionController } from './presentation/controllers/tracker-connection.controller';
import { IproBotConnectionController } from './presentation/controllers/ipro-bot-connection.controller';
import { TrackerWebhookController } from './presentation/controllers/tracker-webhook.controller';
import { LlmUsageController } from './presentation/controllers/llm-usage.controller';
import { BlobUploadController } from './presentation/controllers/blob-upload.controller';
import { FileController } from './presentation/controllers/file.controller';
import {
  JobWorkerController,
  ProjectJobController,
  JobByIdController,
} from './presentation/controllers/job.controller';
// ナレッジグラフ バッチ取り込み
import { BlobStorageService } from './infrastructure/services/blob-storage.service';
import { FileExtractionService } from './infrastructure/knowledge/file-extraction.service';
import { KnowledgeIngestionService } from './infrastructure/knowledge/knowledge-ingestion.service';
import { KnowledgePageRepository } from './infrastructure/knowledge/knowledge-page.repository';
import { KnowledgeFolderService } from './infrastructure/knowledge-library/knowledge-folder.service';
import { KnowledgeLibraryService } from './infrastructure/knowledge-library/knowledge-library.service';
import { KnowledgeGraphService } from './infrastructure/knowledge/knowledge-graph.service';
import { KnowledgeDocumentExtractService } from './infrastructure/knowledge/knowledge-document-extract.service';
import {
  IngestionBatchProjectController,
  IngestionBatchByIdController,
  MyIngestionBatchController,
} from './presentation/controllers/ingestion.controller';
import { IngestionFileController } from './presentation/controllers/ingestion-file.controller';
import { IngestionUploadController } from './presentation/controllers/ingestion-upload.controller';
import { ExternalMaterialController } from './presentation/controllers/external-material.controller';
import { IngestionSourceController } from './presentation/controllers/ingestion-source.controller';
import {
  KnowledgeProjectController,
  KnowledgeNodeController,
  KnowledgeDocumentController,
  KnowledgeDocumentPageController,
  KnowledgeRelationController,
} from './presentation/controllers/knowledge.controller';
import { KnowledgeSettingsController } from './presentation/controllers/knowledge-settings.controller';
// ナレッジグラフ Google Drive ソースアダプタ（Phase 3）
import { DriveService } from './infrastructure/knowledge/drive.service';
import { GoogleServiceAccountService } from './infrastructure/knowledge/google-service-account.service';
import { DiagramKgBridgeService } from './infrastructure/knowledge/diagram-kg-bridge.service';
import { DiagramCleanupService } from './infrastructure/knowledge/diagram-cleanup.service';
import { DriveController } from './presentation/controllers/drive.controller';
import { GoogleServiceAccountController } from './presentation/controllers/google-service-account.controller';
// Liveblocks リアルタイム・プレゼンス（トークン発行）
import { LiveblocksController } from './presentation/controllers/liveblocks.controller';
import { IssueLiveblocksTokenUseCase } from './application/use-cases/liveblocks/issue-liveblocks-token.use-case';
import { GetAllAccessibleIngestionBatchesUseCase } from './application/use-cases/ingestion/get-all-accessible-ingestion-batches.use-case';
import { LiveblocksTokenService } from './infrastructure/services/liveblocks-token.service';
import { RagController } from './presentation/controllers/rag.controller';
import { KnowledgeLibraryController } from './presentation/controllers/knowledge-library.controller';
import { PromptSettingsController } from './presentation/controllers/prompt-settings.controller';
import { PromptStandardController } from './presentation/controllers/prompt-standard.controller';
import { RagSourceService } from './infrastructure/rag/rag-source.service';
import { RagIndexService } from './infrastructure/rag/rag-index.service';
import { PromptService } from './infrastructure/prompts/prompt.service';
import { PromptStandardService } from './infrastructure/prompts/prompt-standard.service';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
    }),
    JwtModule.registerAsync({
      imports: [ConfigModule],
      useFactory: (configService: ConfigService) => ({
        secret: configService.get<string>('JWT_SECRET', 'your-secret-key'),
        signOptions: {
          expiresIn: configService.get<string>('JWT_EXPIRES_IN', '7d'),
        },
      }),
      inject: [ConfigService],
    }),
    ScheduleModule.forRoot(),
    PrismaModule,
  ],
  controllers: [
    HealthController,
    CronController,
    AuthController,
    InviteController,
    OrganizationController,
    ProjectController,
    ProjectByIdController,
    ProjectMemberController,
    ProjectMyAccessController,
    RoleController,
    TableController,
    BusinessFlowController,
    FlowFolderController,
    FlowFolderByIdController,
    FlowDefinitionController,
    ProjectPhaseController,
    PhaseByIdController,
    GapItemController,
    GapItemByIdController,
    IssueTreeController,
    TaskController,
    TaskByIdController,
    TaskCommentController,
    TaskCommentByIdController,
    RequirementController,
    ProjectReadinessController,
    ShareLinkController,
    SharedViewController,
    UserSettingsController,
    ApiKeyController,
    UserApiTokenController,
    GithubConnectionController,
    PageScreenshotController,
    PageScreenshotByIdController,
    ProjectScreenController,
    ProjectScreenImageController,
    ScreenByIdController,
    ScreenImageByIdController,
    CodeCatalogController,
    DatabaseConnectionController,
    AttachmentController,
    AttachmentTextController,
    SubProjectController,
    AnalysisController,
    GapLedgerController,
    CruoaController,
    // 俯瞰思考（N軸 俯瞰マトリクスビルダー）
    OverviewMatrixController,
    OverviewMatrixByIdController,
    // 業務イメージ（スライド）ボード
    ImageBoardController,
    ImageBoardByIdController,
    // ミーティングドキュメント（会議ごとに複数・INTERNAL=Liveblocks/GOOGLE_DOC=リンク）
    MeetingDocumentController,
    MeetingDocumentByIdController,
    // 実会議（議事録）＝会議帯の1回分。議事録・決定・ネクストアクション。単発/例外会議は会議帯なしで作成可
    MeetingOccurrenceController,
    MeetingOccurrenceByIdController,
    InquiryController,
    InquiryByIdController,
    DecisionController,
    DecisionByIdController,
    // 図要素（FLOW/DFD/OBJECT_MAP 共通 movable canvas 要素）
    DiagramElementController,
    DiagramElementByIdController,
    // 操作履歴（⌘Z・⌘⇧Z・一覧から戻す）
    DeletedItemsController,
    OperationHistoryController,
    // ノード添付ファイル（KG自動登録つき）
    NodeAttachmentController,
    NodeAttachmentByIdController,
    DfdController,
    DataObjectController,
    InformationTypeController,
    InformationTypeByIdController,
    SystemController,
    SystemByIdController,
    ConstraintController,
    ConstraintByIdController,
    DataSourceLocationController,
    DataSourceLocationByIdController,
    DailyDigestController,
    DailyDigestByIdController,
    GlossaryTermController,
    GlossaryTermByIdController,
    GlossaryTermMappingController,
    StakeholderController,
    StakeholderByIdController,
    StakeholderAssignmentController,
    MeetingController,
    MeetingByIdController,
    RiskController,
    RiskByIdController,
    RiskCategoryController,
    RiskCategoryByIdController,
    SupplierController,
    SupplierByIdController,
    ProductController,
    ProductByIdController,
    DemandDataController,
    DemandDataByIdController,
    ReportCalendarController,
    ReportCalendarByIdController,
    InterestMatrixRowController,
    InterestMatrixRowByIdController,
    AsisMemoController,
    AsisMemoByIdController,
    TobeVisionController,
    TobeVisionByIdController,
    TobeRoadmapController,
    TobeRoadmapByIdController,
    RoadmapPhaseController,
    RoadmapPhaseByIdController,
    ProjectCharterController,
    ChangeLogController,
    AdoptionStatusController,
    AdoptionStatusByIdController,
    KpiController,
    // Project Bundle (export/import)
    ProjectBundleController,
    OrganizationProjectImportController,
    ExportSchemaController,
    // 単一エンティティ（業務フロー/DFD/イシューツリー）丸ごと JSON I/O
    EntityJsonController,
    EntityJsonSchemaController,
    // 機能(section)単位 export/import（全体バンドルと SECTIONS 機械を共有）
    FeatureIoController,
    FeatureIoSchemaController,
    // Background Jobs (Upstash QStash)
    JobWorkerController,
    ProjectJobController,
    JobByIdController,
    // タスク Webhook（outbound: Brain Pro → 外部/ipro-kun）
    WebhookController,
    // 外部トラッカー（Backlog/Jira）移行・同期
    TrackerConnectionController,
    IproBotConnectionController,
    IproWebhookSourceController,
    IproActivityWebhookController,
    IproChatHistoryController,
    // CRM受信箱（会社に1つの受け口 → 会社管理者がプロジェクトへ割り当て）
    CrmWebhookController,
    CrmConnectionController,
    CrmInboxController,
    CrmProjectController,
    MeetingTaskDraftController,
    // 外部トラッカー Webhook 秘密の管理（admin）
    TrackerWebhookController,
    LlmUsageController,
    BlobUploadController,
    FileController,
    // ナレッジグラフ バッチ取り込み（取り込み/ナレッジ/設定）
    IngestionBatchProjectController,
    IngestionBatchByIdController,
    MyIngestionBatchController,
    IngestionFileController,
    IngestionUploadController,
    ExternalMaterialController,
    IngestionSourceController,
    KnowledgeProjectController,
    KnowledgeNodeController,
    KnowledgeDocumentController,
    KnowledgeDocumentPageController,
    KnowledgeRelationController,
    KnowledgeSettingsController,
    RagController,
    KnowledgeLibraryController,
    PromptSettingsController,
    PromptStandardController,
    // Google Drive ソースアダプタ（Phase 3）
    DriveController,
    GoogleServiceAccountController,
    // Liveblocks リアルタイム・プレゼンス
    LiveblocksController,
  ],
  providers: [
    // ========== Domain Service Implementations ==========
    {
      provide: PASSWORD_HASH_SERVICE,
      useClass: BcryptPasswordHashService,
    },
    {
      provide: TOKEN_SERVICE,
      useClass: JwtTokenService,
    },
    {
      provide: GOOGLE_VERIFIER_SERVICE,
      useClass: GoogleAuthLibraryVerifierService,
    },

    // ========== Repository Implementations ==========
    {
      provide: USER_REPOSITORY,
      useClass: UserRepositoryImpl,
    },
    {
      provide: ORGANIZATION_REPOSITORY,
      useClass: OrganizationRepositoryImpl,
    },
    {
      provide: PROJECT_REPOSITORY,
      useClass: ProjectRepositoryImpl,
    },
    {
      provide: ROLE_REPOSITORY,
      useClass: RoleRepositoryImpl,
    },
    {
      provide: TABLE_REPOSITORY,
      useClass: PrismaTableRepository,
    },
    {
      provide: COLUMN_REPOSITORY,
      useClass: PrismaColumnRepository,
    },
    {
      provide: BUSINESS_FLOW_REPOSITORY,
      useClass: PrismaBusinessFlowRepository,
    },
    {
      provide: FLOW_NODE_REPOSITORY,
      useClass: PrismaFlowNodeRepository,
    },
    {
      provide: FLOW_FOLDER_REPOSITORY,
      useClass: FlowFolderRepositoryImpl,
    },
    {
      provide: FLOW_DEFINITION_REPOSITORY,
      useClass: FlowDefinitionRepositoryImpl,
    },
    {
      provide: FLOW_NODE_LINK_REPOSITORY,
      useClass: FlowNodeLinkRepositoryImpl,
    },
    {
      provide: CRUD_MAPPING_REPOSITORY,
      useClass: PrismaCrudMappingRepository,
    },
    {
      provide: PROJECT_PHASE_REPOSITORY,
      useClass: ProjectPhaseRepositoryImpl,
    },
    {
      provide: GAP_ITEM_REPOSITORY,
      useClass: GapItemRepositoryImpl,
    },
    {
      provide: ISSUE_TREE_REPOSITORY,
      useClass: IssueTreeRepositoryImpl,
    },
    {
      provide: ISSUE_NODE_REPOSITORY,
      useClass: IssueNodeRepositoryImpl,
    },
    {
      provide: TASK_REPOSITORY,
      useClass: TaskRepositoryImpl,
    },
    {
      provide: TASK_COMMENT_REPOSITORY,
      useClass: TaskCommentRepositoryImpl,
    },
    {
      provide: DFD_REPOSITORY,
      useClass: DfdRepositoryImpl,
    },
    {
      provide: DATA_OBJECT_REPOSITORY,
      useClass: DataObjectRepositoryImpl,
    },
    {
      provide: INFORMATION_TYPE_REPOSITORY,
      useClass: InformationTypeRepositoryImpl,
    },
    {
      provide: SYSTEM_REPOSITORY,
      useClass: SystemRepositoryImpl,
    },
    {
      provide: CONSTRAINT_REPOSITORY,
      useClass: ConstraintRepositoryImpl,
    },
    {
      provide: DATA_SOURCE_LOCATION_REPOSITORY,
      useClass: DataSourceLocationRepositoryImpl,
    },
    {
      provide: DAILY_DIGEST_REPOSITORY,
      useClass: DailyDigestRepositoryImpl,
    },
    {
      provide: GLOSSARY_TERM_REPOSITORY,
      useClass: GlossaryTermRepositoryImpl,
    },
    {
      provide: STAKEHOLDER_REPOSITORY,
      useClass: StakeholderRepositoryImpl,
    },
    {
      provide: MEETING_REPOSITORY,
      useClass: MeetingRepositoryImpl,
    },
    {
      provide: RISK_REPOSITORY,
      useClass: RiskRepositoryImpl,
    },
    {
      provide: RISK_CATEGORY_REPOSITORY,
      useClass: RiskCategoryRepositoryImpl,
    },
    {
      provide: SUPPLIER_REPOSITORY,
      useClass: SupplierRepositoryImpl,
    },
    {
      provide: PRODUCT_REPOSITORY,
      useClass: ProductRepositoryImpl,
    },
    {
      provide: DEMAND_DATA_REPOSITORY,
      useClass: DemandDataRepositoryImpl,
    },
    {
      provide: REPORT_CALENDAR_REPOSITORY,
      useClass: ReportCalendarRepositoryImpl,
    },
    {
      provide: INTEREST_MATRIX_ROW_REPOSITORY,
      useClass: InterestMatrixRowRepositoryImpl,
    },
    {
      provide: ASIS_MEMO_REPOSITORY,
      useClass: AsisMemoRepositoryImpl,
    },
    {
      provide: TOBE_VISION_REPOSITORY,
      useClass: TobeVisionRepositoryImpl,
    },
    {
      provide: TOBE_ROADMAP_REPOSITORY,
      useClass: TobeRoadmapRepositoryImpl,
    },
    {
      provide: ROADMAP_PHASE_REPOSITORY,
      useClass: RoadmapPhaseRepositoryImpl,
    },
    {
      provide: KPI_REPOSITORY,
      useClass: KpiRepositoryImpl,
    },
    // ========== Knowledge Graph Batch Ingestion ==========
    {
      provide: INGESTION_BATCH_REPOSITORY,
      useClass: IngestionBatchRepositoryImpl,
    },
    {
      provide: INGESTION_FILE_REPOSITORY,
      useClass: IngestionFileRepositoryImpl,
    },
    {
      provide: KNOWLEDGE_REPOSITORY,
      useClass: KnowledgeRepositoryImpl,
    },
    {
      provide: PROJECT_KNOWLEDGE_SETTINGS_REPOSITORY,
      useClass: ProjectKnowledgeSettingsRepositoryImpl,
    },
    {
      provide: ORGANIZATION_INVITE_REPOSITORY,
      useClass: OrganizationInviteRepositoryImpl,
    },

    // ========== Use Cases ==========
    RegisterUserUseCase,
    LoginUserUseCase,
    GetCurrentUserUseCase,
    UpdateCurrentUserUseCase,
    ChangePasswordUseCase,
    CreateOrganizationUseCase,
    GetOrganizationsUseCase,
    CreateProjectUseCase,
    GetProjectsUseCase,
    UpdateProjectUseCase,
    DeleteProjectUseCase,
    CreateRoleUseCase,
    GetRolesUseCase,
    UpdateRoleUseCase,
    // ProjectPhase
    CreatePhaseUseCase,
    GetPhasesUseCase,
    GetPhaseUseCase,
    InitializePhasesUseCase,
    UpdatePhaseUseCase,
    TransitionPhaseUseCase,
    DeletePhaseUseCase,
    // GapItem
    CreateGapItemUseCase,
    GetGapItemsUseCase,
    GetGapItemUseCase,
    UpdateGapItemUseCase,
    ResolveGapItemUseCase,
    ReopenGapItemUseCase,
    DeleteGapItemUseCase,
    // IssueTree
    CreateIssueTreeUseCase,
    GetIssueTreesUseCase,
    GetIssueTreeUseCase,
    UpdateIssueTreeUseCase,
    DeleteIssueTreeUseCase,
    MergeIssueTreesUseCase,
    AddIssueNodeUseCase,
    UpdateIssueNodeUseCase,
    DeleteIssueNodeUseCase,
    SetNodeVerificationUseCase,
    ListProjectIssueNodesUseCase,
    // FlowFolder
    CreateFlowFolderUseCase,
    GetFlowFoldersUseCase,
    RenameFlowFolderUseCase,
    MoveFlowFolderUseCase,
    DeleteFlowFolderUseCase,
    FlowContentService,
    // FlowDefinition
    GetFlowDefinitionUseCase,
    UpsertFlowDefinitionUseCase,
    ListFlowDefinitionsUseCase,
    // FlowNodeLink
    CreateNodeLinkUseCase,
    GetNodeLinksUseCase,
    DeleteNodeLinkUseCase,
    // FlowNode child-flow drill-down
    CreateNodeChildFlowUseCase,
    // FlowTree (project-wide hierarchy map)
    GetFlowTreeUseCase,
    // Task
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
    SuggestMeetingTasksUseCase,
    CheckTaskDatesUseCase,
    ImportBacklogTasksUseCase,
    ImportJiraTasksUseCase,
    // 外部トラッカー Webhook 秘密の管理
    ManageTrackerWebhookUseCase,
    // 外部トラッカー Webhook 受信処理
    ProcessTrackerWebhookUseCase,
    // AI使用量サマリ
    GetLlmUsageSummaryUseCase,
    // Task Comment
    CreateTaskCommentUseCase,
    GetTaskCommentsUseCase,
    UpdateTaskCommentUseCase,
    DeleteTaskCommentUseCase,
    // DFD
    GetFlowDfdUseCase,
    GenerateFlowDfdUseCase,
    GetProjectDfdUseCase,
    GenerateProjectDfdUseCase,
    AddDfdNodeUseCase,
    UpdateDfdNodeUseCase,
    DeleteDfdNodeUseCase,
    AddDfdFlowUseCase,
    UpdateDfdFlowUseCase,
    DeleteDfdFlowUseCase,
    SaveDfdPositionsUseCase,
    ListDfdDiagramsUseCase,
    CreateExtraDfdUseCase,
    GetDfdDiagramUseCase,
    UpdateDfdDiagramUseCase,
    DeleteDfdDiagramUseCase,
    // DataObject（オブジェクト関係性マップ・ER図）
    GetObjectGraphUseCase,
    CreateDataObjectUseCase,
    UpdateDataObjectUseCase,
    UpdateDataObjectSubProjectUseCase,
    DeleteDataObjectUseCase,
    CreateObjectRelationUseCase,
    UpdateObjectRelationUseCase,
    DeleteObjectRelationUseCase,
    SaveObjectPositionsUseCase,
    ImportFromDfdUseCase,
    ImportMermaidUseCase,
    GetErGraphUseCase,
    LinkTableToObjectUseCase,
    SaveErPositionsUseCase,
    // InformationType
    GetInformationTypesUseCase,
    CreateInformationTypeUseCase,
    UpdateInformationTypeUseCase,
    DeleteInformationTypeUseCase,
    // System
    GetSystemsUseCase,
    CreateSystemUseCase,
    UpdateSystemUseCase,
    DeleteSystemUseCase,
    // Constraint
    GetConstraintsUseCase,
    CreateConstraintUseCase,
    UpdateConstraintUseCase,
    DeleteConstraintUseCase,
    // DataSourceLocation（一次データ所在マップ）
    GetDataSourceLocationsUseCase,
    CreateDataSourceLocationUseCase,
    UpdateDataSourceLocationUseCase,
    DeleteDataSourceLocationUseCase,
    ApproveDataSourceLocationUseCase,
    // DailyDigest（日次ダイジェスト）
    GetDailyDigestsUseCase,
    CreateDailyDigestUseCase,
    UpdateDailyDigestUseCase,
    DeleteDailyDigestUseCase,
    ApproveDailyDigestUseCase,
    // GlossaryTerm（用語集 / 用語対応表）
    GetGlossaryTermsUseCase,
    CreateGlossaryTermUseCase,
    UpdateGlossaryTermUseCase,
    DeleteGlossaryTermUseCase,
    ManageGlossaryTermMappingUseCase,
    // Stakeholder
    CreateStakeholderUseCase,
    GetStakeholdersUseCase,
    UpdateStakeholderUseCase,
    DeleteStakeholderUseCase,
    // Meeting
    CreateMeetingUseCase,
    GetMeetingsUseCase,
    UpdateMeetingUseCase,
    DeleteMeetingUseCase,
    SetMeetingStakeholdersUseCase,
    SetMeetingSubProjectsUseCase,
    // Risk
    CreateRiskUseCase,
    GetRisksUseCase,
    SuggestRisksUseCase,
    GetRiskSignsUseCase,
    FillRisksUseCase,
    ReviewRiskUseCase,
    UpdateRiskUseCase,
    DeleteRiskUseCase,
    // RiskCategory
    CreateRiskCategoryUseCase,
    GetRiskCategoriesUseCase,
    UpdateRiskCategoryUseCase,
    DeleteRiskCategoryUseCase,
    // Supplier
    CreateSupplierUseCase,
    GetSuppliersUseCase,
    UpdateSupplierUseCase,
    DeleteSupplierUseCase,
    // Product
    CreateProductUseCase,
    GetProductsUseCase,
    UpdateProductUseCase,
    DeleteProductUseCase,
    // DemandData
    CreateDemandDataUseCase,
    GetDemandDataUseCase,
    UpdateDemandDataUseCase,
    DeleteDemandDataUseCase,
    // ReportCalendar
    CreateReportCalendarUseCase,
    GetReportCalendarsUseCase,
    UpdateReportCalendarUseCase,
    DeleteReportCalendarUseCase,
    // InterestMatrixRow
    CreateInterestMatrixRowUseCase,
    GetInterestMatrixRowsUseCase,
    UpdateInterestMatrixRowUseCase,
    DeleteInterestMatrixRowUseCase,
    // AsisMemo
    CreateAsisMemoUseCase,
    GetAsisMemosUseCase,
    UpdateAsisMemoUseCase,
    DeleteAsisMemoUseCase,
    // TobeVision
    CreateTobeVisionUseCase,
    GetTobeVisionsUseCase,
    UpdateTobeVisionUseCase,
    DeleteTobeVisionUseCase,
    // TobeRoadmap
    CreateTobeRoadmapUseCase,
    GetTobeRoadmapsUseCase,
    UpdateTobeRoadmapUseCase,
    DeleteTobeRoadmapUseCase,
    // RoadmapPhase
    CreateRoadmapPhaseUseCase,
    GetRoadmapPhasesUseCase,
    UpdateRoadmapPhaseUseCase,
    DeleteRoadmapPhaseUseCase,
    // KPI（業務KPI・AI精度KPI）
    ListKpisUseCase,
    CreateKpiUseCase,
    UpdateKpiUseCase,
    DeleteKpiUseCase,
    SetKpiInformationTypesUseCase,
    GetFlowIoSummaryUseCase,
    GenerateKpisUseCase,
    // Ingestion（取り込みバッチ/ファイル）
    CreateIngestionBatchUseCase,
    GetIngestionBatchesUseCase,
    GetAllAccessibleIngestionBatchesUseCase,
    GetIngestionBatchDetailUseCase,
    ResumeBatchUseCase,
    CancelBatchUseCase,
    RetryFileUseCase,
    SkipFileUseCase,
    ImportExternalMaterialUseCase,
    // Knowledge（ナレッジグラフ read + node/document/relation 編集）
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
    // KnowledgeSettings（課金ガード設定）
    GetOrCreateSettingsUseCase,
    UpdateSettingsUseCase,
    // Invite
    PreviewInviteUseCase,
    AcceptInviteUseCase,
    CreateInviteUseCase,
    ListInvitesUseCase,
    RevokeInviteUseCase,
    LoginWithGoogleUseCase,

    // ========== Services ==========
    ProjectAccessService,
    // Liveblocks プレゼンス（トークン発行ユースケース + SDK ラッパ）
    IssueLiveblocksTokenUseCase,
    LiveblocksTokenService,
    ProjectBundleService,
    InquiryService,
    DecisionService,
    EntityJsonService,
    ClaudeService,
    IproBotGatewayService,
    ApiKeyService,
    UserApiTokenService,
    CryptoService,
    CompanyKeyService,
    ShareLinkService,
    GithubService,
    CodeExtractionService,
    LlmUsageRecorder,
    AttachmentRegisterService,
    FileTicketService,
    FileDeliveryService,
    SyncService,
    ScreenshotImportService,
    ScreenService,
    SyncSchedulerService,
    QStashService,
    JobService,
    TaskWebhookService,
    OperationHistoryService,
    TrackerImportService,
    IproActivityIngestService,
    IproChatHistoryService,
    CrmConnectionService,
    MeetingTaskDraftsUseCase,
    MeetingTaskDraftQueue,
    CrmPlacementService,
    CrmIngestService,
    CrmInboxService,
    CrmApiService,
    CrmProjectService,
    // ナレッジグラフ バッチ取り込み（Blob 保管 / 型別抽出 / 1ファイルパイプライン）
    BlobStorageService,
    FileExtractionService,
    ExcelTaskImportService,
    KnowledgeIngestionService,
    KnowledgePageRepository,
    KnowledgeFolderService,
    KnowledgeLibraryService,
    KnowledgeGraphService,
    KnowledgeDocumentExtractService,
    RagSourceService,
    RagIndexService,
    PromptService,
    PromptStandardService,
    // Google Drive ソースアダプタ（Phase 3）
    GoogleServiceAccountService,
    DriveService,
    // KGブリッジ（ダイアグラムノード → KGエンティティ + 添付ドキュメント登録）
    DiagramKgBridgeService,
    // KGクリーンアップ（ノード削除時に NodeAttachment / KnowledgeNodeLink の孤立行を削除）
    DiagramCleanupService,

    // ========== Global Guards ==========
    {
      provide: APP_GUARD,
      useClass: JwtAuthGuard,
    },

    // ========== Global Filters ==========
    {
      provide: APP_FILTER,
      useClass: DomainExceptionFilter,
    },
    {
      provide: APP_FILTER,
      useClass: PrismaExceptionFilter,
    },

    // ========== Global Interceptors ==========
    // 書き込み系リクエストの自動変更履歴（fire-and-forget で ChangeLog に記録）
    {
      provide: APP_INTERCEPTOR,
      useClass: ChangeLogInterceptor,
    },
    {
      provide: APP_INTERCEPTOR,
      useClass: OperationHistoryInterceptor,
    },
  ],
})
export class AppModule {}
