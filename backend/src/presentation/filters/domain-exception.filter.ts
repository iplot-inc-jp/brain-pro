import {
  ExceptionFilter,
  Catch,
  ArgumentsHost,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import { Response } from 'express';
import {
  DomainError,
  EntityNotFoundError,
  EntityAlreadyExistsError,
  ValidationError,
  UnauthorizedError,
  ForbiddenError,
} from '../../domain';

/**
 * ドメインエラー → HTTPステータス/コードの対応表。
 *
 * DomainExceptionFilter（レスポンス変換）と ChangeLogInterceptor
 * （変更履歴に記録する statusCode の推定）で共有する。
 */
export function domainErrorToStatusAndCode(exception: DomainError): {
  status: number;
  code: string;
} {
  if (exception instanceof EntityNotFoundError) {
    return { status: HttpStatus.NOT_FOUND, code: 'NOT_FOUND' };
  }
  if (exception instanceof EntityAlreadyExistsError) {
    return { status: HttpStatus.CONFLICT, code: 'ALREADY_EXISTS' };
  }
  if (exception instanceof ValidationError) {
    return { status: HttpStatus.BAD_REQUEST, code: 'VALIDATION_ERROR' };
  }
  if (exception instanceof UnauthorizedError) {
    return { status: HttpStatus.UNAUTHORIZED, code: 'UNAUTHORIZED' };
  }
  if (exception instanceof ForbiddenError) {
    return { status: HttpStatus.FORBIDDEN, code: 'FORBIDDEN' };
  }
  return { status: HttpStatus.BAD_REQUEST, code: 'DOMAIN_ERROR' };
}

const ENTITY_LABELS: Record<string, string> = {
  AdoptionStatus: '導入状況',
  ApiEndpoint: 'API',
  AsisMemo: 'ASISメモ',
  Attachment: '添付ファイル',
  BusinessFlow: '業務フロー',
  Column: 'カラム',
  Constraint: '制約条件',
  CrudMapping: 'CRUDの登録',
  DailyDigest: '日次ダイジェスト',
  DatabaseConnection: 'DB接続',
  DataObject: 'データオブジェクト',
  DataObjectAnnotation: '関係性マップの付箋・枠',
  DataObjectRelation: 'オブジェクトの関係線',
  DataSourceLocation: '一次データの所在',
  DemandData: '需要データ',
  DfdAnnotation: 'DFDの付箋',
  DfdDiagram: 'DFD',
  DfdFlow: 'DFDの矢印',
  DfdNode: 'DFDのノード',
  FlowAnnotation: 'フローの付箋',
  FlowEdge: '矢印',
  FlowFolder: 'フローのフォルダ',
  FlowNode: '工程（ノード）',
  FlowNodeLink: '入出力リンク',
  GapItem: 'GAP',
  GithubConnection: 'GitHub連携',
  GlossaryTerm: '用語',
  GlossaryTermMapping: '用語対応',
  InformationType: '情報種別',
  IngestionBatch: '取込バッチ',
  IngestionFile: '取込ファイル',
  InterestMatrixRow: '関心事の行',
  Invite: '招待リンク',
  IssueNode: 'イシューのノード',
  IssueTree: 'イシューツリー',
  KnowledgeDocument: 'ナレッジ文書',
  KnowledgeDocumentPage: 'ナレッジ文書のページ',
  KnowledgeNode: 'ナレッジノード',
  KnowledgeRelation: 'ナレッジの関係',
  Kpi: 'KPI',
  Meeting: '会議体',
  Organization: '会社',
  OrganizationMember: '会社メンバー',
  Phase: 'フェーズ',
  Product: '商品',
  Project: 'プロジェクト',
  ProjectPhase: 'フェーズ',
  ReportCalendar: '報告カレンダー',
  Requirement: '要求',
  Risk: 'リスク',
  RiskCategory: 'リスクカテゴリ',
  RoadmapPhase: 'ロードマップのフェーズ',
  Role: 'ロール',
  SharedFlow: '共有された業務フロー',
  Screen: '画面',
  ScreenImage: '画面の画像',
  Stakeholder: 'ステークホルダー',
  SubProject: '領域',
  Supplier: '仕入先',
  System: 'システム',
  Table: 'テーブル',
  TableStatus: 'ステータス',
  Task: 'タスク',
  TaskComment: 'コメント',
  TaskDependency: 'タスクの依存関係',
  TobeRoadmap: 'TOBEロードマップ',
  TobeVision: 'TOBEビジョン',
  User: 'ユーザー',
  Inquiry: '確認事項・ご意見',
  Decision: '決定の記録',
  MeetingOccurrence: '実会議（議事録）',
};

const FORBIDDEN_MESSAGES: Record<string, string> = {
  'You are not a member of this organization':
    'このプロジェクトの会社に所属していないため、操作できません',
  'You do not have access to this project': 'このプロジェクトを操作する権限がありません',
};

/** 画面や MCP にそのまま出る文言。ドメイン側の英語メッセージはログ用に残す。 */
export function domainErrorMessage(error: DomainError): string {
  if (error instanceof EntityNotFoundError) {
    return `${ENTITY_LABELS[error.entityName] ?? 'データ'}が見つかりません（ID: ${error.id}）`;
  }
  if (error instanceof EntityAlreadyExistsError) {
    return `同じ内容の${ENTITY_LABELS[error.entityName] ?? 'データ'}がすでに登録されています（${error.value}）`;
  }
  return FORBIDDEN_MESSAGES[error.message] ?? error.message;
}

/**
 * ドメインエラーをHTTPレスポンスに変換するフィルター
 */
@Catch(DomainError)
export class DomainExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger(DomainExceptionFilter.name);

  catch(exception: DomainError, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const response = ctx.getResponse<Response>();

    const { status, code } = domainErrorToStatusAndCode(exception);

    this.logger.warn(`Domain error: ${exception.message}`, exception.name);

    response.status(status).json({
      statusCode: status,
      code,
      message: domainErrorMessage(exception),
      timestamp: new Date().toISOString(),
    });
  }
}

