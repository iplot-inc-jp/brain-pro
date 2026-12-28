import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../persistence/prisma/prisma.service';
import { dropLegacyDfdIndex } from '../persistence/dfd-diagram-index';
import {
  BundleImporter,
  BundleRow,
  DependentRef,
  ImportMode,
  ImportWarnings,
  ModelInput,
  ModelSpec,
  PROJECT_REF,
  delegateOf,
  rowRef,
  toExportRow,
} from './project-bundle-import';
import {
  CHARTER_DETAILS_JSON_SCHEMA,
  charterGapItemIds,
  charterPersonIds,
  charterRequirementIds,
  fillEmptyCharterDetails,
  normalizeCharterDetails,
  replaceCharterGapItemIds,
  replaceCharterPersonIds,
  replaceCharterRequirementIds,
} from '../../domain';
import {
  KNOWLEDGE_DOCUMENT_RECORD,
  RECORD_DEPENDENTS,
  SCREEN_RECORD,
} from './project-bundle-records';
import {
  DECISION_RECORD,
  INQUIRY_RECORD,
  addLinkNames,
  linkRecordsByName,
  settleDecisions,
} from './project-bundle-inquiries';

/**
 * プロジェクト全体 export/import（独自 JSON バンドル）。
 *
 * 設計の要点（plan に準拠）:
 *  - export: プロジェクト配下の対象モデルを全件読み、実DBのidを保持したまま
 *    { formatVersion, exportedAt?, project, entities:{ <sectionKey>: Row[] } } で返す。
 *  - import の書き込みは project-bundle-import.ts の BundleImporter が行う。section を
 *    「依存順」に走査し、FK を旧→新に読み替える。解決できない任意FKは null、
 *    必須FKが解決できない行は skip し、どちらも warnings に残す。
 *  - mode=replace は **ファイルに含まれる section だけ** をファイルの内容に合わせる。
 *    同じ id（無ければ @@unique の値）の既存行は id を保って更新し、ファイルに無い行を削除する。
 *    添付ファイルは行も本体も削除しない。含まれない section には触れない。
 *    mode=merge は既存を残して追加（@@unique 衝突は get-or-create）。
 *  - 秘匿情報（APIキー暗号文・接続文字列・PAT 等）と監査ログ・スナップショット・
 *    Attachment バイナリ本体は export 対象外（EXCLUDED_PROJECT_MODELS 参照）。
 */

export const BUNDLE_FORMAT_VERSION = 1 as const;

// ---- バンドルの型 ----------------------------------------------------------

export interface ProjectBundle {
  formatVersion: number;
  exportedAt?: string;
  project: {
    name: string;
    slug: string;
    description: string | null;
  };
  entities: Record<string, Array<Record<string, unknown>>>;
  /** ファイルに入れられなかった内容の説明（あるときだけ付く。import では無視する） */
  warnings?: string[];
}

export type { ImportMode } from './project-bundle-import';

export interface ImportResult {
  projectId: string;
  mode: ImportMode;
  /** モデルごとの件数（replace=ファイルの内容を反映した行 / merge=追加した行）。確定した分だけ数える。 */
  counts: Record<string, number>;
  /** merge で、取り込み元の番号（ref）が同じため更新した行の件数。無ければ付かない */
  updated?: Record<string, number>;
  /** 飛ばした行・外れた紐づけ・持ち込めなかった内容の説明（日本語・最大50件） */
  warnings: string[];
}

// ---- 機能(section)単位 export/import の型 ----------------------------------

/** listSections() の 1 要素（利用可能な機能の説明）。 */
export interface SectionDescriptor {
  /** section キー（= バンドルの entities キー）。 */
  key: string;
  /** 画面での機能名。 */
  label: string;
  /** この section に含まれる Prisma モデル（投入順）。 */
  models: string[];
  /**
   * この section が参照する（= import 前に存在している必要がある）他 section のキー。
   * 単一 section import 時、これら依存先の FK は **既存DB の id** で解決する。
   */
  dependsOnKeys: string[];
}

/** exportSection() の戻り値（1 section の全モデル行）。 */
export interface SectionExport {
  formatVersion: number;
  section: string;
  /** model 名 -> その model の全 Row（id 等の実DB値を保持）。 */
  rows: Record<string, Array<Record<string, unknown>>>;
  /** ファイルに入れられなかった内容の説明（あるときだけ付く） */
  warnings?: string[];
}

/** importSection() の入力ペイロード。 */
export interface SectionImportPayload {
  formatVersion?: number;
  /** model 名 -> Row[]。export の rows と同形。 */
  rows: Record<string, Array<Record<string, unknown>>>;
}

/** importSection() の戻り値。 */
export interface SectionImportResult {
  projectId: string;
  section: string;
  mode: ImportMode;
  counts: Record<string, number>;
  updated?: Record<string, number>;
  warnings: string[];
}

// ---- section 定義（モデル仕様の型は project-bundle-import.ts） --------------

interface SectionSpec {
  key: string;
  /** 画面での機能名（警告文に使う） */
  label: string;
  /** このセクションに含めるモデル（投入順） */
  models: ModelSpec[];
}

/**
 * export/import の section 定義。**配列の順序が依存順（=import 投入順）**。
 * delete（replace でファイルに無い行）はこの逆順で行う。
 *
 * projectId は includeProjectId のモデルすべてで targetProjectId に再マップ。
 * updatedAt は import では使わない（DB に委ねる）。
 *
 * モデルを増やすときは **新しい section を足す** こと。既存の section に足すと、そのモデルを
 * 知らない古いファイルで replace したときに「0 件」とみなして既存の行を消してしまう。
 */
export const SECTIONS: SectionSpec[] = [
  // projectRoot は Project 自体なので entities には含めない（別扱い）。
  {
    key: 'phases',
    label: 'フェーズ',
    models: [{ model: 'projectPhase', includeProjectId: true, uniqueBy: ['kind'] }],
  },
  {
    key: 'domains',
    label: '領域',
    models: [
      {
        model: 'subProject',
        includeProjectId: true,
        deferredFks: ['parentId'],
      },
    ],
  },
  {
    key: 'systems',
    label: 'システム',
    models: [
      {
        model: 'system',
        includeProjectId: true,
        fks: [{ field: 'subProjectId', required: false }],
      },
    ],
  },
  {
    key: 'informationTypes',
    label: '情報種別',
    models: [
      {
        model: 'informationType',
        includeProjectId: true,
        fks: [{ field: 'subProjectId', required: false }],
      },
    ],
  },
  {
    key: 'constraints',
    label: '制約条件',
    models: [
      {
        model: 'constraint',
        includeProjectId: true,
        fks: [{ field: 'subProjectId', required: false }],
      },
    ],
  },
  {
    key: 'stakeholders',
    label: 'ステークホルダー',
    models: [
      { model: 'stakeholder', includeProjectId: true },
      {
        model: 'stakeholderSubProject',
        fks: [
          { field: 'stakeholderId', required: true },
          { field: 'subProjectId', required: true },
        ],
        uniqueBy: ['stakeholderId', 'subProjectId'],
      },
    ],
  },
  {
    key: 'roles',
    label: 'ロール',
    models: [
      {
        model: 'role',
        includeProjectId: true,
        fks: [
          { field: 'systemId', required: false },
          { field: 'subProjectId', required: false },
        ],
        uniqueBy: ['name'],
      },
    ],
  },
  {
    key: 'meetings',
    label: '会議体',
    models: [
      {
        model: 'meeting',
        includeProjectId: true,
        fks: [{ field: 'ownerStakeholderId', required: false }],
      },
      {
        model: 'meetingStakeholder',
        fks: [
          { field: 'meetingId', required: true },
          { field: 'stakeholderId', required: true },
        ],
        uniqueBy: ['meetingId', 'stakeholderId'],
      },
      {
        model: 'meetingSubProject',
        fks: [
          { field: 'meetingId', required: true },
          { field: 'subProjectId', required: true },
        ],
        uniqueBy: ['meetingId', 'subProjectId'],
      },
    ],
  },
  {
    key: 'dataObjects',
    label: 'オブジェクト関係性マップ',
    models: [
      {
        model: 'dataObject',
        includeProjectId: true,
        fks: [{ field: 'subProjectId', required: false }],
        uniqueBy: ['name'],
      },
      {
        model: 'dataObjectRelation',
        includeProjectId: true,
        fks: [
          { field: 'sourceObjectId', required: true },
          { field: 'targetObjectId', required: true },
        ],
      },
      {
        model: 'dataObjectAnnotation',
        includeProjectId: true,
        fks: [{ field: 'subProjectId', required: false }],
      },
    ],
  },
  {
    key: 'dataCatalog',
    label: 'データカタログ',
    models: [
      {
        model: 'table',
        includeProjectId: true,
        fks: [
          { field: 'informationTypeId', required: false },
          { field: 'dataObjectId', required: false },
        ],
        uniqueBy: ['name'],
      },
      {
        model: 'column',
        fks: [{ field: 'tableId', required: true }],
        uniqueBy: ['tableId', 'name'],
      },
      {
        model: 'tableStatus',
        fks: [{ field: 'tableId', required: true }],
        uniqueBy: ['tableId', 'value'],
      },
      {
        model: 'statusRolePermission',
        fks: [
          { field: 'tableStatusId', required: true },
          { field: 'roleId', required: true },
        ],
        uniqueBy: ['tableStatusId', 'roleId'],
      },
    ],
  },
  {
    key: 'apiCatalog',
    label: 'APIカタログ',
    models: [
      {
        model: 'apiEndpoint',
        includeProjectId: true,
        uniqueBy: ['method', 'path'],
      },
      {
        model: 'apiRolePermission',
        fks: [
          { field: 'apiEndpointId', required: true },
          { field: 'roleId', required: true },
        ],
        uniqueBy: ['apiEndpointId', 'roleId'],
      },
    ],
  },
  {
    key: 'flowFolders',
    label: '業務フローのフォルダ',
    models: [
      {
        model: 'flowFolder',
        includeProjectId: true,
        deferredFks: ['parentId'],
      },
    ],
  },
  {
    key: 'flows',
    label: '業務フロー',
    models: [
      {
        model: 'businessFlow',
        includeProjectId: true,
        fks: [
          { field: 'subProjectId', required: false },
          { field: 'folderId', required: false },
        ],
        // parentId / asisFlowId は自己参照・TOBE→ASIS のため第2パスで解決
        deferredFks: ['parentId', 'asisFlowId'],
        // laneHeights は { [roleId]: 高さ }。ロールの id が変わってもレーンの高さを保つ。
        keyRemap: [{ field: 'laneHeights', target: 'role' }],
      },
      {
        model: 'flowDefinition',
        fks: [{ field: 'flowId', required: true }],
        uniqueBy: ['flowId'],
      },
      {
        model: 'flowNode',
        fks: [
          { field: 'flowId', required: true },
          { field: 'roleId', required: false },
        ],
        // childFlowId は BusinessFlow を指す（全 BusinessFlow 作成後に確定）
        deferredFks: ['childFlowId'],
      },
      {
        model: 'flowEdge',
        fks: [
          { field: 'flowId', required: true },
          { field: 'sourceNodeId', required: true },
          { field: 'targetNodeId', required: true },
          { field: 'informationTypeId', required: false },
        ],
      },
      {
        model: 'flowAnnotation',
        fks: [{ field: 'flowId', required: true }],
      },
    ],
  },
  {
    key: 'flowLinks',
    label: '業務フローの紐付け',
    models: [
      {
        model: 'nodeInformationLink',
        fks: [
          { field: 'nodeId', required: true },
          { field: 'informationTypeId', required: true },
        ],
      },
      {
        model: 'flowNodeLink',
        fks: [
          { field: 'nodeId', required: true },
          { field: 'targetFlowId', required: true },
          { field: 'targetNodeId', required: false },
        ],
      },
      {
        model: 'flowEdgeApiLink',
        fks: [
          { field: 'edgeId', required: true },
          { field: 'apiEndpointId', required: true },
        ],
        uniqueBy: ['edgeId', 'apiEndpointId'],
      },
      {
        model: 'interfaceDefinition',
        fks: [{ field: 'flowEdgeId', required: true }],
      },
      {
        model: 'interfaceColumn',
        fks: [
          { field: 'interfaceId', required: true },
          { field: 'columnId', required: true },
        ],
        uniqueBy: ['interfaceId', 'columnId'],
      },
      {
        model: 'crudMapping',
        fks: [
          { field: 'columnId', required: true },
          { field: 'roleId', required: true },
          { field: 'flowId', required: false },
          { field: 'flowNodeId', required: false },
        ],
      },
    ],
  },
  {
    key: 'cruoa',
    label: 'CRUOA',
    models: [
      {
        model: 'cruoaCol',
        fks: [
          { field: 'flowId', required: true },
          { field: 'roleId', required: false },
        ],
      },
      {
        model: 'cruoaRow',
        fks: [
          { field: 'flowId', required: true },
          { field: 'informationTypeId', required: false },
        ],
      },
      {
        model: 'cruoaCell',
        fks: [
          { field: 'rowId', required: true },
          { field: 'colId', required: true },
        ],
      },
    ],
  },
  {
    key: 'dfd',
    label: 'DFD',
    models: [
      {
        model: 'dfdDiagram',
        includeProjectId: true,
        // 業務フローの図は、フローが無ければ取り込まない（全体の図の2枚目になってしまう）
        fks: [{ field: 'flowId', required: true }],
        // 全体の図（flowId=null）は 1 プロジェクト 1 枚なので、null 同士を同じ図とみなす。
        // 追加の図（isExtra）は何枚でもあるので、id が同じときだけ同じ図とみなす。
        uniqueBy: ['flowId'],
        uniqueNullMatches: true,
        idOnlyIf: 'isExtra',
      },
      {
        model: 'dfdNode',
        fks: [
          { field: 'diagramId', required: true },
          { field: 'refFlowId', required: false },
          { field: 'refNodeId', required: false },
          { field: 'dataObjectId', required: false },
        ],
        matchByIdWithin: 'diagramId',
      },
      {
        model: 'dfdFlow',
        fks: [
          { field: 'diagramId', required: true },
          { field: 'sourceNodeId', required: true },
          { field: 'targetNodeId', required: true },
          { field: 'informationTypeId', required: false },
        ],
        matchByIdWithin: 'diagramId',
      },
      {
        model: 'dfdAnnotation',
        fks: [{ field: 'diagramId', required: true }],
        matchByIdWithin: 'diagramId',
      },
    ],
  },
  {
    key: 'issues',
    label: 'イシューツリー',
    models: [
      { model: 'issueTree', includeProjectId: true },
      {
        model: 'issueNode',
        fks: [{ field: 'treeId', required: true }],
        // parentId(自己参照) と rootCauseNodeId(任意の他ノード参照) は第2パス
        deferredFks: ['parentId', 'rootCauseNodeId'],
      },
    ],
  },
  {
    key: 'gaps',
    label: 'GAP',
    models: [
      {
        model: 'gapItem',
        includeProjectId: true,
        fks: [
          { field: 'phaseId', required: false },
          { field: 'asisFlowId', required: false },
          { field: 'asisNodeId', required: false },
          { field: 'tobeFlowId', required: false },
          { field: 'tobeNodeId', required: false },
          { field: 'issueTreeId', required: false },
          { field: 'subProjectId', required: false },
        ],
      },
      {
        model: 'gapLedger',
        includeProjectId: true,
        fks: [{ field: 'gapId', required: true }],
        uniqueBy: ['gapId'],
      },
    ],
  },
  {
    key: 'requirements',
    label: '要件',
    models: [
      {
        model: 'requirement',
        includeProjectId: true,
        deferredFks: ['parentId'],
      },
      {
        model: 'requirementFlowMapping',
        fks: [
          { field: 'requirementId', required: true },
          { field: 'flowId', required: true },
          { field: 'flowNodeId', required: false },
        ],
      },
      {
        model: 'requirementCrudMapping',
        fks: [
          { field: 'requirementId', required: true },
          { field: 'crudMappingId', required: true },
        ],
      },
    ],
  },
  {
    key: 'tobe',
    label: 'TOBE',
    models: [
      {
        model: 'tobeVision',
        includeProjectId: true,
        fks: [
          { field: 'subProjectId', required: false },
          { field: 'asisFlowId', required: false },
        ],
      },
      {
        model: 'tobeRoadmap',
        includeProjectId: true,
        fks: [
          { field: 'subProjectId', required: false },
          { field: 'tobeVisionId', required: false },
        ],
      },
    ],
  },
  {
    key: 'roadmap',
    label: 'ロードマップ',
    models: [{ model: 'roadmapPhase', includeProjectId: true }],
  },
  {
    key: 'asisMemo',
    label: 'ASISメモ',
    models: [{ model: 'asisMemo', includeProjectId: true }],
  },
  {
    key: 'kpis',
    label: 'KPI',
    models: [
      {
        model: 'kpi',
        includeProjectId: true,
        fks: [
          { field: 'flowId', required: false },
          { field: 'asisFlowId', required: false },
          { field: 'tobeFlowId', required: false },
          { field: 'systemId', required: false },
          { field: 'ownerRoleId', required: false },
        ],
      },
      {
        model: 'kpiInformationLink',
        fks: [
          { field: 'kpiId', required: true },
          { field: 'informationTypeId', required: true },
        ],
        uniqueBy: ['kpiId', 'informationTypeId'],
      },
    ],
  },
  {
    key: 'analysis',
    label: '分析',
    models: [
      { model: 'analysisParetoRow', includeProjectId: true },
      { model: 'analysisSensitivityRow', includeProjectId: true },
      { model: 'analysisGapRow', includeProjectId: true },
      { model: 'analysisLeakRow', includeProjectId: true },
    ],
  },
  {
    key: 'masterData',
    label: 'マスタデータ',
    models: [
      { model: 'supplier', includeProjectId: true },
      {
        model: 'product',
        includeProjectId: true,
        fks: [{ field: 'supplierId', required: false }],
      },
      { model: 'demandData', includeProjectId: true },
    ],
  },
  {
    key: 'risks',
    label: 'リスク',
    models: [
      { model: 'riskCategory', includeProjectId: true, uniqueBy: ['name'] },
      {
        model: 'risk',
        includeProjectId: true,
        fks: [
          { field: 'categoryId', required: false },
          { field: 'subProjectId', required: false },
          { field: 'ownerStakeholderId', required: false },
          { field: 'reviewMeetingId', required: false },
        ],
      },
    ],
  },
  {
    key: 'tasks',
    label: 'タスク',
    models: [
      {
        model: 'task',
        includeProjectId: true,
        fks: [
          { field: 'assigneeRoleId', required: false },
          { field: 'issueNodeId', required: false },
          { field: 'riskId', required: false },
          { field: 'gapItemId', required: false },
          { field: 'subProjectId', required: false },
        ],
        deferredFks: ['parentId', 'epicId'],
        // [projectId, sourceKey] @unique（Backlog/Jira 由来）。手動作成は null で衝突しない。
        uniqueBy: ['sourceKey'],
      },
      {
        model: 'taskDependency',
        fks: [
          { field: 'predecessorId', required: true },
          { field: 'successorId', required: true },
        ],
        uniqueBy: ['predecessorId', 'successorId'],
      },
      {
        model: 'taskComment',
        fks: [{ field: 'taskId', required: true }],
        // authorUserId は FK なし＝そのまま保持（別環境では無効だが害なし）
      },
    ],
  },
  {
    key: 'stakeholderTracking',
    label: '定着・報告',
    models: [
      {
        model: 'adoptionStatus',
        includeProjectId: true,
        fks: [
          { field: 'stakeholderId', required: true },
          { field: 'systemId', required: false },
        ],
        // [projectId, stakeholderId, systemId]。systemId が null の行も同じ人なら同じ行とみなす。
        uniqueBy: ['stakeholderId', 'systemId'],
        uniqueNullMatches: true,
      },
      {
        model: 'reportCalendar',
        includeProjectId: true,
        fks: [
          { field: 'stakeholderId', required: false },
          { field: 'meetingId', required: false },
        ],
      },
      { model: 'interestMatrixRow', includeProjectId: true },
    ],
  },
  {
    key: 'charter',
    label: 'プロジェクト憲章',
    models: [
      {
        model: 'projectCharter',
        includeProjectId: true,
        fks: [
          { field: 'approverStakeholderId', required: false },
          { field: 'sponsorStakeholderId', required: false },
        ],
        // projectId @unique（1 プロジェクト 1 charter）。merge では既存の行を使い、
        // 空いている項目だけを埋める（画面は 1 項目書くだけで行ができるため）。
        uniqueBy: [],
        fillEmptyOnMerge: { details: fillEmptyCharterDetails },
        jsonShapes: {
          details: {
            normalize: normalizeCharterDetails,
            schema: CHARTER_DETAILS_JSON_SCHEMA,
            refs: [
              {
                target: 'stakeholder',
                collect: charterPersonIds,
                replace: replaceCharterPersonIds,
              },
              {
                target: 'gapItem',
                collect: charterGapItemIds,
                replace: replaceCharterGapItemIds,
              },
              {
                target: 'requirement',
                collect: charterRequirementIds,
                replace: replaceCharterRequirementIds,
              },
            ],
          },
        },
      },
      {
        model: 'changeRequest',
        includeProjectId: true,
        fks: [{ field: 'approverStakeholderId', required: false }],
      },
      {
        model: 'lessonLearned',
        includeProjectId: true,
        fks: [{ field: 'subProjectId', required: false }],
      },
    ],
  },
  {
    key: 'attachments',
    label: '添付ファイル',
    models: [
      {
        model: 'attachment',
        includeProjectId: true,
        fks: [
          { field: 'phaseId', required: false },
          { field: 'taskId', required: false },
          { field: 'informationTypeId', required: false },
          { field: 'flowId', required: false },
        ],
        // ファイル本体はバンドルに入らないので、行を消すと取り戻せない。replace でも削除せず、
        // 本体に関わる列にも触れない。merge でも同じ添付があれば流用する（本体の無い複製を作らない）。
        matchById: true,
        keepOnReplace: true,
        updateOmit: ['kind', 'filename', 'mimeType', 'url', 'size'],
        prepareCreate: (data, newId) => {
          // 外部リンクは url が実体。それ以外は配信パスを新しい id のものにする。
          if (isExternalLink(data.url)) return null;
          data.url = `/api/attachments/${newId}/file`;
          return '添付ファイルの本体はファイルに含まれないため、{n} 件は名前などの情報だけを取り込みました';
        },
      },
    ],
  },
  {
    // ナレッジグラフ（バッチ取り込みで自動生成された KG）。
    // IngestionBatch / IngestionFile / DriveConnection は実行ログ・秘匿情報のため export 対象外。
    // よって KnowledgeDocument.ingestionFileId は optional FK として宣言し、
    // 取り込み先に対応 IngestionFile が無い前提で常に null へ落とす（FK 違反を防ぐ）。
    // セクション内依存順: document / node（projectId のみ）→ mention（document+node）→ relation（node×2＋任意 document）。
    key: 'knowledge',
    label: 'ナレッジグラフ',
    models: [
      {
        model: 'knowledgeDocument',
        includeProjectId: true,
        // ingestionFileId は IngestionFile を指すが、それは export 対象外。
        // optional FK として新規作成時は null へ落とす（@unique 衝突も回避）。
        // 既存の文書を更新するときは、取り込み元との紐づけを残す。
        fks: [{ field: 'ingestionFileId', required: false, keepOnUpdate: true }],
        ...KNOWLEDGE_DOCUMENT_RECORD,
      },
      {
        model: 'knowledgeNode',
        includeProjectId: true,
        // [projectId, type, normalizedLabel] @unique。merge 再取り込みで名寄せ流用。
        uniqueBy: ['type', 'normalizedLabel'],
      },
      {
        model: 'knowledgeMention',
        includeProjectId: true,
        fks: [
          { field: 'documentId', required: true },
          // nodeId は KnowledgeNode を指す（FK_TARGET_OVERRIDE で補正）。
          { field: 'nodeId', required: true },
        ],
        // [documentId, nodeId] @unique。両 FK は idMap 解決後の新 id で照合する。
        uniqueBy: ['documentId', 'nodeId'],
      },
      {
        model: 'knowledgeRelation',
        includeProjectId: true,
        fks: [
          { field: 'fromNodeId', required: true },
          { field: 'toNodeId', required: true },
          // sourceDocumentId は provenance（任意）。解決不可なら null（DB も SetNull）。
          { field: 'sourceDocumentId', required: false },
        ],
        // [projectId, fromNodeId, toNodeId, label, sourceDocumentId] @unique。
        // label/sourceDocumentId が null 同士なら同じ関係とみなす（merge で重複させない）。
        uniqueBy: ['fromNodeId', 'toNodeId', 'label', 'sourceDocumentId'],
        uniqueNullMatches: true,
      },
    ],
  },
  // ---- ここから下は後から追加した section（古いファイルには含まれない） ----
  {
    key: 'glossary',
    label: '用語集',
    models: [
      {
        model: 'glossaryTerm',
        includeProjectId: true,
        fks: [{ field: 'subProjectId', required: false }],
        // [projectId, termCode] @unique。termCode が null の用語は衝突しない。
        uniqueBy: ['termCode'],
      },
      {
        model: 'glossaryTermMapping',
        fks: [{ field: 'termId', required: true }],
      },
    ],
  },
  {
    key: 'dataSourceLocations',
    label: 'データの所在',
    models: [
      {
        model: 'dataSourceLocation',
        includeProjectId: true,
        fks: [{ field: 'subProjectId', required: false }],
      },
    ],
  },
  {
    key: 'flowExtras',
    label: '業務フローの担当者・画面',
    models: [
      {
        model: 'flowStakeholder',
        fks: [
          { field: 'flowId', required: true },
          { field: 'stakeholderId', required: true },
        ],
        uniqueBy: ['flowId', 'stakeholderId'],
      },
      {
        model: 'flowNodeScreen',
        fks: [{ field: 'nodeId', required: true }],
        uniqueBy: ['nodeId', 'slug'],
      },
    ],
  },
  {
    key: 'meetingRecords',
    label: '会議の記録・資料',
    models: [
      {
        model: 'meetingOccurrence',
        includeProjectId: true,
        fks: [{ field: 'meetingId', required: false }],
      },
      {
        model: 'meetingDocument',
        includeProjectId: true,
        fks: [
          { field: 'meetingId', required: true },
          { field: 'occurrenceId', required: false },
          {
            field: 'attachmentId',
            required: true,
            needsBody:
              'ファイルの本体は取り込めないため、ファイルの資料 {n} 件をスキップしました。取込先で再度アップロードしてください',
          },
        ],
      },
    ],
  },
  {
    key: 'overviewMatrices',
    label: '俯瞰マトリクス',
    models: [
      { model: 'overviewMatrix', includeProjectId: true },
      {
        model: 'overviewMatrixAxis',
        fks: [{ field: 'matrixId', required: true }],
        uniqueBy: ['matrixId', 'axisIndex'],
      },
      {
        model: 'overviewMatrixAxisItem',
        fks: [
          { field: 'axisId', required: true },
          {
            field: 'sourceId',
            required: false,
            target: (row) => AXIS_SOURCE_MODEL[String(row.sourceType)] ?? null,
          },
        ],
      },
      {
        model: 'overviewMatrixCell',
        fks: [
          { field: 'matrixId', required: true },
          { field: 'rowItemId', required: true },
          { field: 'colItemId', required: true },
          { field: 'layerItemId', required: false },
        ],
        uniqueBy: ['matrixId', 'rowItemId', 'colItemId', 'layerItemId'],
        uniqueNullMatches: true,
      },
    ],
  },
  {
    key: 'imageBoards',
    label: 'イメージボード',
    models: [
      {
        model: 'imageBoard',
        includeProjectId: true,
        fks: [{ field: 'subProjectId', required: false }],
        // 大きすぎて export で外した scene（IMAGE_BOARD_SCENE_BUDGET 参照）は列ごと無い。
        // 既存のボードなら中身はそのまま残り、新規なら空のボードになる。
        prepareCreate: (data) =>
          data.scene === undefined
            ? '図のデータがファイルに含まれないため、{n} 件のボードは空で取り込みました'
            : null,
      },
    ],
  },
  {
    key: 'diagramElements',
    label: '図に貼った画像・ノードの添付',
    models: [
      {
        model: 'diagramElement',
        includeProjectId: true,
        fks: [
          {
            field: 'diagramId',
            required: true,
            target: (row) => DIAGRAM_MODEL[String(row.diagramKind)] ?? null,
          },
          { field: 'attachmentId', required: false },
        ],
        matchByIdWithin: 'diagramId',
      },
      {
        model: 'nodeAttachment',
        includeProjectId: true,
        fks: [
          {
            field: 'nodeId',
            required: true,
            target: (row) => NODE_KIND_MODEL[String(row.nodeKind)] ?? null,
          },
          { field: 'attachmentId', required: true },
        ],
        uniqueBy: ['nodeKind', 'nodeId', 'attachmentId'],
      },
      {
        model: 'knowledgeNodeLink',
        includeProjectId: true,
        fks: [
          { field: 'knowledgeNodeId', required: true },
          {
            field: 'diagramNodeId',
            required: true,
            target: (row) => DIAGRAM_NODE_MODEL[String(row.diagramKind)] ?? null,
          },
        ],
        uniqueBy: ['knowledgeNodeId', 'diagramKind', 'diagramNodeId'],
      },
    ],
  },
  { key: 'screens', label: '画面一覧', models: [SCREEN_RECORD] },
  { key: 'inquiries', label: '確認事項・ご意見', models: [INQUIRY_RECORD] },
  { key: 'decisions', label: '決定の記録', models: [DECISION_RECORD] },
];

/** SECTIONS に含めないプロジェクト配下のモデルと、その理由。 */
export const EXCLUDED_PROJECT_MODELS: Record<string, string> = {
  projectMember: 'メンバーと権限は取り込み先のものを使う',
  shareLink: '共有リンクは推測できない URL が鍵なので持ち出さない',
  webhook: '秘匿情報',
  issueTrackerConnection: '秘匿情報',
  githubConnection: '秘匿情報',
  databaseConnection: '秘匿情報',
  driveConnection: '秘匿情報',
  apiKey: '秘匿情報',
  apiKeyProject: '秘匿情報',
  iproWebhookSource: '秘匿情報',
  iproWebhookReceipt: '受信ログ',
  iproActivityRoom: '外部チャットの取り込みデータ',
  iproActivityMessage: '外部チャットの取り込みデータ',
  iproActivityDocument: '外部チャットの取り込みデータ',
  crmCompany: '会社の CRM受信箱（プロジェクトの中身ではない）',
  crmDeal: '会社の CRM受信箱（プロジェクトの中身ではない）',
  crmInboxThread: '会社の CRM受信箱（プロジェクトの中身ではない）',
  externalMaterialImport: '取り込みログ',
  ingestionBatch: '取り込みログ',
  ingestionFile: '取り込みログ',
  knowledgeDocumentPage: '取り込みログ（ページ単位の抽出結果）',
  projectKnowledgeSettings: '環境ごとの設定',
  knowledgeFolder: 'RAG・チャットなど対象外のデータも指すため',
  knowledgeFolderItem: 'RAG・チャットなど対象外のデータも指すため',
  pageScreenshot: '画像本体が別の保存先にある（GitHub 連携から取り込み直せる）',
  screenImage: '画像本体が別の保存先にある（画面一覧でまとめて登録し直せる）',
  flowSnapshot: '編集履歴',
  dailyDigest: '自動生成',
  ragDocument: '自動生成の索引',
  promptVersion: '環境ごとの設定',
  backgroundJob: '実行ログ',
  llmUsageLog: '実行ログ',
  changeLog: '監査ログ',
  operationRecord: '⌘Z のための操作履歴',
  deletedFile: '⌘Z のための、消したファイルの控え',
};

/** 種別の値で参照先が変わる列の対応表。 */
const DIAGRAM_MODEL: Record<string, string> = {
  FLOW: 'businessFlow',
  DFD: 'dfdDiagram',
  OBJECT_MAP: PROJECT_REF, // オブジェクトマップは 1 プロジェクト 1 枚で、diagramId = projectId
};
const DIAGRAM_NODE_MODEL: Record<string, string> = {
  FLOW: 'flowNode',
  DFD: 'dfdNode',
  OBJECT_MAP: 'dataObject',
};
const NODE_KIND_MODEL: Record<string, string> = {
  FLOW_NODE: 'flowNode',
  FLOW_EDGE: 'flowEdge',
  DFD_NODE: 'dfdNode',
  DATA_OBJECT: 'dataObject',
};
const AXIS_SOURCE_MODEL: Record<string, string> = {
  ROLE: 'role',
  DATA_OBJECT: 'dataObject',
  TABLE: 'table',
  SYSTEM: 'system',
};

function isExternalLink(url: unknown): boolean {
  return typeof url === 'string' && /^https?:\/\//i.test(url);
}

/**
 * イメージボードの図（貼った画像を base64 で含む）をバンドルに入れる合計サイズの上限（文字数）。
 * 本番のレスポンス上限（4.5MB）を画像だけで使い切ると、プロジェクト全体の export が失敗する。
 */
const IMAGE_BOARD_SCENE_BUDGET = 2_000_000;

/**
 * export で読み出さない列（秘匿情報・バイナリ・タイムスタンプは出力するが import で無視）。
 * モデルごとに「Prisma の select」を構成するためのブラックリストではなく、
 * バイナリ等の重い/秘匿列は明示的に select から外す。
 */
const ATTACHMENT_EXPORT_OMIT = new Set(['data']);

/**
 * FK 列 → 参照先 Prisma モデル（デリゲート名）。
 * schema.prisma の @relation(fields:[...]) から導出。section 間依存の算出
 * （listSections の dependsOnKeys）と、単一 section import 時の「依存先 section の
 * 既存DB行を id で解決」に用いる。
 * schema.prisma と食い違うと紐づけが無言で外れるため、spec で全件を突き合わせている。
 */
const FK_TARGET_MODEL: Record<string, string> = {
  // 親子・領域・システム・情報種別など
  parentId: '__self__', // 自己参照（モデルごとに自身を指す）。dependsOnKeys には数えない。
  subProjectId: 'subProject',
  systemId: 'system',
  informationTypeId: 'informationType',
  dataObjectId: 'dataObject',
  folderId: 'flowFolder',
  // フロー系
  flowId: 'businessFlow',
  asisFlowId: 'businessFlow',
  tobeFlowId: 'businessFlow',
  targetFlowId: 'businessFlow',
  refFlowId: 'businessFlow',
  childFlowId: 'businessFlow',
  nodeId: 'flowNode',
  flowNodeId: 'flowNode',
  sourceNodeId: 'flowNode', // ※ DFD では dfdNode を指す（下の override で補正）
  targetNodeId: 'flowNode', // ※ 同上
  asisNodeId: 'flowNode',
  tobeNodeId: 'flowNode',
  refNodeId: 'flowNode',
  edgeId: 'flowEdge',
  flowEdgeId: 'flowEdge',
  roleId: 'role',
  ownerRoleId: 'role',
  assigneeRoleId: 'role',
  // データカタログ / API
  tableId: 'table',
  tableStatusId: 'tableStatus',
  columnId: 'column',
  apiEndpointId: 'apiEndpoint',
  interfaceId: 'interfaceDefinition',
  crudMappingId: 'crudMapping',
  // ステークホルダ / 会議 / リスク
  stakeholderId: 'stakeholder',
  ownerStakeholderId: 'stakeholder',
  approverStakeholderId: 'stakeholder',
  sponsorStakeholderId: 'stakeholder',
  meetingId: 'meeting',
  reviewMeetingId: 'meeting',
  meetingOccurrenceId: 'meetingOccurrence',
  occurrenceId: 'meetingOccurrence',
  inquiryId: 'inquiry',
  supersedesId: '__self__',
  categoryId: 'riskCategory',
  riskId: 'risk',
  // フェーズ / 要件 / イシュー / ギャップ / TOBE / KPI
  phaseId: 'projectPhase',
  requirementId: 'requirement',
  treeId: 'issueTree',
  issueTreeId: 'issueTree',
  issueNodeId: 'issueNode',
  rootCauseNodeId: 'issueNode',
  gapId: 'gapItem',
  gapItemId: 'gapItem',
  tobeVisionId: 'tobeVision',
  kpiId: 'kpi',
  supplierId: 'supplier',
  // DFD
  diagramId: 'dfdDiagram',
  // CRUOA
  rowId: 'cruoaRow',
  colId: 'cruoaCol',
  // 同種参照（タスク依存・データオブジェクト関連）
  predecessorId: 'task',
  successorId: 'task',
  sourceObjectId: 'dataObject',
  targetObjectId: 'dataObject',
  taskId: 'task',
  epicId: 'task',
  // 用語集 / 俯瞰マトリクス / 図の添付
  termId: 'glossaryTerm',
  matrixId: 'overviewMatrix',
  axisId: 'overviewMatrixAxis',
  rowItemId: 'overviewMatrixAxisItem',
  colItemId: 'overviewMatrixAxisItem',
  layerItemId: 'overviewMatrixAxisItem',
  attachmentId: 'attachment',
  // ナレッジグラフ（KG セクション）
  documentId: 'knowledgeDocument',
  fromNodeId: 'knowledgeNode',
  toNodeId: 'knowledgeNode',
  sourceDocumentId: 'knowledgeDocument',
  knowledgeNodeId: 'knowledgeNode',
  // KnowledgeMention.nodeId は knowledgeNode を指す（flowNode を指す既定の nodeId とは別物）。
  // 既定の nodeId='flowNode' を上書きするため FK_TARGET_OVERRIDE 側で補正する。
};

/**
 * モデル別の FK ターゲット override（field 名だけでは曖昧なケース）。
 * 例: DFD の sourceNodeId/targetNodeId は dfdNode を指す（flowNode ではない）。
 */
const FK_TARGET_OVERRIDE: Record<string, Record<string, string>> = {
  dfdFlow: { sourceNodeId: 'dfdNode', targetNodeId: 'dfdNode' },
  // KnowledgeMention.nodeId は KnowledgeNode を指す（既定の nodeId='flowNode' を上書き）。
  knowledgeMention: { nodeId: 'knowledgeNode' },
};

/**
 * graph 系（業務フロー / DFD / イシューツリー）は #15 の EntityJsonService
 * （self-contained localId bundle）が担当する。section 単位露出では **構造を扱わず**、
 * これらの section は listSections のメタには出すが note で住み分けを明示する。
 * flatter な機能（gap/tasks/risks/stakeholders/kpi/masters/data-objects(object-map)/
 * requirements/tobe/cruoa/analysis/adoption/charter 等）が section 露出の対象。
 */
const GRAPH_ENTITY_SECTIONS: Record<string, string> = {
  flows:
    'グラフ構造（ノード/エッジ）は EntityJsonService の self-contained FlowBundle を使う（GET/PUT /business-flows/:id/json, POST /projects/:projectId/flows/json）。',
  flowLinks:
    '業務フローのノード/エッジに紐づく構造。FlowBundle（EntityJsonService）に含まれる。',
  dfd:
    'DFD のノード/エッジは EntityJsonService の DfdBundle を使う（GET/PUT /business-flows/:flowId/dfd/json, /projects/:projectId/dfd/json, /dfd-diagrams/:id/json）。',
  cruoa:
    'フローに紐づく CRUOA マトリクス。フロー構造は FlowBundle（EntityJsonService）側で扱う。',
  issues:
    'イシューツリーのノードは EntityJsonService の IssueTreeBundle を使う（GET/PUT /issue-trees/:id/json, POST /projects/:projectId/issue-trees/json）。',
};

/** 形が決まっている JSON 列の説明（JSON Schema の properties に足す）。 */
const jsonColumnSchemas = (spec: ModelSpec): Record<string, unknown> =>
  Object.fromEntries(
    Object.entries(spec.jsonShapes ?? {}).map(([key, shape]) => [
      key,
      shape.schema,
    ]),
  );

@Injectable()
export class ProjectBundleService {
  constructor(private readonly prisma: PrismaService) {}

  // ===========================================================================
  // EXPORT
  // ===========================================================================

  /**
   * プロジェクト配下の全対象データをバンドル化して返す（exportedAt は呼び出し側で付与）。
   */
  async export(projectId: string): Promise<ProjectBundle> {
    const project = await this.prisma.project.findUnique({
      where: { id: projectId },
      select: { name: true, slug: true, description: true },
    });
    if (!project) {
      throw new NotFoundException('プロジェクトが見つかりません');
    }

    const warnings: string[] = [];
    const entities: Record<string, Array<Record<string, unknown>>> = {};

    for (const section of SECTIONS) {
      // section 内の model ごとの Row（exportSection と同一機械を共有）。
      const byModel = await this.readSectionRowsByModel(
        section,
        projectId,
        warnings,
      );
      const sectionRows: Array<Record<string, unknown>> = [];
      // 全体バンドルは従来どおり「__model タグ付きフラット配列」で出力（後方互換）。
      // import 側で section の models 定義順に正しく振り分けるため、各 row に種別を残す。
      for (const m of section.models) {
        for (const r of byModel[m.model] ?? []) {
          (r as Record<string, unknown>).__model = m.model;
          sectionRows.push(r);
        }
      }
      entities[section.key] = sectionRows;
    }

    return {
      formatVersion: BUNDLE_FORMAT_VERSION,
      project,
      entities,
      ...(warnings.length > 0 ? { warnings } : {}),
    };
  }

  /**
   * 1 section の各モデル行を { <model>: Row[] } で読む（export 機械の中核）。
   * 全体 export と exportSection の双方が共有する。__model タグは付けない。
   */
  private async readSectionRowsByModel(
    section: SectionSpec,
    projectId: string,
    warnings: string[],
  ): Promise<Record<string, Array<Record<string, unknown>>>> {
    const byModel: Record<string, Array<Record<string, unknown>>> = {};
    for (const m of section.models) {
      const rows = await this.readModelRows(m.model, projectId);
      byModel[m.model] = m.refField || m.exportRow ? rows.map((r) => toExportRow(m, r)) : rows;
    }
    if (byModel.imageBoard) this.trimImageBoards(byModel.imageBoard, warnings);
    if (byModel.screen?.length) await this.warnScreenImages(projectId, warnings);
    await addLinkNames(this.prisma, projectId, byModel);
    return byModel;
  }

  private async warnScreenImages(projectId: string, warnings: string[]): Promise<void> {
    const count = await this.prisma.screenImage.count({ where: { projectId } });
    if (count === 0) return;
    warnings.push(
      `画面一覧: 画面の画像 ${count} 枚は含められませんでした。取込先で「画像をまとめて登録」から登録してください`,
    );
  }

  /**
   * 図が大きすぎるイメージボードは scene を列ごと外す（null にすると replace で図が消えるため、
   * 「無い」ことが分かる形にする）。
   */
  private trimImageBoards(
    boards: Array<Record<string, unknown>>,
    warnings: string[],
  ): void {
    let total = 0;
    const trimmed: string[] = [];
    for (const b of boards) {
      if (b.scene == null) continue;
      const size = JSON.stringify(b.scene).length;
      if (total + size <= IMAGE_BOARD_SCENE_BUDGET) {
        total += size;
        continue;
      }
      delete b.scene;
      trimmed.push(String(b.title || '無題'));
    }
    if (trimmed.length > 0) {
      warnings.push(
        `イメージボード: 画像が大きいため、図のデータを含められませんでした（${trimmed.join('、')}）`,
      );
    }
  }

  /**
   * 1モデルの行を projectId スコープで読む。
   * projectId 列が無いモデルは親FK経由で絞り込む（whereByParent）。
   */
  private async readModelRows(
    model: string,
    projectId: string,
  ): Promise<Array<Record<string, unknown>>> {
    const select = this.selectFor(model);
    return (await delegateOf(this.prisma, model).findMany({
      where: this.exportWhere(model, projectId),
      ...(select ? { select } : {}),
    })) as Array<Record<string, unknown>>;
  }

  /** Attachment は data(Bytes) と保存先(blobUrl)を読まない（バイナリは export 対象外）。 */
  private selectFor(model: string): Record<string, boolean> | undefined {
    return model === 'attachment' ? this.attachmentSelect() : undefined;
  }

  private attachmentSelect(): Record<string, boolean> {
    // data 以外の全スカラ列。Prisma の select は明示列挙が必要。
    const fields = [
      'id',
      'projectId',
      'phaseId',
      'taskId',
      'kind',
      'filename',
      'displayName',
      'folder',
      'mimeType',
      'url',
      'size',
      'pageRange',
      'caption',
      'order',
      'createdAt',
      'informationTypeId',
      'flowId',
    ];
    const sel: Record<string, boolean> = {};
    for (const f of fields) {
      if (!ATTACHMENT_EXPORT_OMIT.has(f)) sel[f] = true;
    }
    return sel;
  }

  /**
   * モデルごとの export 絞り込み where。
   * projectId を直接持つモデルは { projectId }、持たないモデルは親リレーション経由。
   */
  private exportWhere(
    model: string,
    projectId: string,
  ): Record<string, unknown> {
    switch (model) {
      // --- projectId を直接持たない子モデルは親経由で絞る ---
      case 'column':
        return { table: { projectId } };
      case 'tableStatus':
        return { table: { projectId } };
      case 'statusRolePermission':
        return { tableStatus: { table: { projectId } } };
      case 'apiRolePermission':
        return { apiEndpoint: { projectId } };
      case 'flowDefinition':
        return { flow: { projectId } };
      case 'flowNode':
        return { flow: { projectId } };
      case 'flowEdge':
        return { flow: { projectId } };
      case 'flowAnnotation':
        return { flow: { projectId } };
      case 'nodeInformationLink':
        return { node: { flow: { projectId } } };
      case 'flowNodeLink':
        return { node: { flow: { projectId } } };
      case 'flowEdgeApiLink':
        return { edge: { flow: { projectId } } };
      case 'interfaceDefinition':
        return { flowEdge: { flow: { projectId } } };
      case 'interfaceColumn':
        return { interface: { flowEdge: { flow: { projectId } } } };
      case 'crudMapping':
        return { column: { table: { projectId } } };
      case 'cruoaCol':
        return { flow: { projectId } };
      case 'cruoaRow':
        return { flow: { projectId } };
      case 'cruoaCell':
        return { row: { flow: { projectId } } };
      case 'dfdNode':
        return { diagram: { projectId } };
      case 'dfdFlow':
        return { diagram: { projectId } };
      case 'dfdAnnotation':
        return { diagram: { projectId } };
      case 'issueNode':
        return { tree: { projectId } };
      case 'requirementFlowMapping':
        return { requirement: { projectId } };
      case 'requirementCrudMapping':
        return { requirement: { projectId } };
      case 'stakeholderSubProject':
        return { stakeholder: { projectId } };
      case 'meetingStakeholder':
        return { meeting: { projectId } };
      case 'meetingSubProject':
        return { meeting: { projectId } };
      case 'kpiInformationLink':
        return { kpi: { projectId } };
      case 'taskDependency':
        return { predecessor: { projectId } };
      case 'taskComment':
        return { task: { projectId } };
      case 'glossaryTermMapping':
        return { term: { projectId } };
      case 'flowStakeholder':
        return { flow: { projectId } };
      case 'flowNodeScreen':
        return { node: { flow: { projectId } } };
      case 'overviewMatrixAxis':
        return { matrix: { projectId } };
      case 'overviewMatrixAxisItem':
        return { axis: { matrix: { projectId } } };
      case 'overviewMatrixCell':
        return { matrix: { projectId } };
      // --- それ以外は projectId 直持ち ---
      default:
        return { projectId };
    }
  }

  // ===========================================================================
  // IMPORT
  // ===========================================================================

  /**
   * バンドルを取り込む。
   * @param targetProjectId 取り込み先プロジェクト（必須。新規作成は呼び出し側で行う）
   * @param bundle          取り込むバンドル
   * @param mode            'replace'（ファイルに含まれる機能をその内容に合わせる）| 'merge'（追加）
   * @param _userId         監査用（現状 ChangeLogInterceptor が記録するため未使用）
   */
  async import(
    targetProjectId: string,
    bundle: ProjectBundle,
    mode: ImportMode,
    _userId: string,
  ): Promise<ImportResult> {
    if (!isPlainObject(bundle)) {
      throw new BadRequestException('取り込むファイルの形式が正しくありません');
    }
    this.assertFormatVersion(bundle.formatVersion);
    const entities = bundle.entities;
    if (!isPlainObject(entities)) {
      throw new BadRequestException(
        '取り込むファイルに entities がありません。プロジェクト全体のエクスポートを選択してください',
      );
    }
    await this.assertProjectExists(targetProjectId, '取込先のプロジェクトが見つかりません');

    const warnings = new ImportWarnings();
    const inputs: ModelInput[] = [];
    for (const section of SECTIONS) {
      if (entities[section.key] == null) continue; // 含まれない機能には触れない
      inputs.push(...this.sectionInputs(section, entities[section.key], mode, warnings));
    }
    if (inputs.length === 0) {
      throw new BadRequestException('取り込むファイルに対応している機能のデータがありません');
    }
    for (const key of Object.keys(entities)) {
      if (SECTIONS.some((s) => s.key === key)) continue;
      warnings.add(`section:${key}`, () => `不明な機能「${key}」は取り込みませんでした`);
    }
    if (mode === 'replace') {
      await this.warnUntouchedSections(targetProjectId, entities, warnings);
    }

    const result = await this.runImport(targetProjectId, mode, inputs, warnings);
    return { projectId: targetProjectId, mode, ...result, warnings: warnings.list() };
  }

  /**
   * 全体バンドルの 1 section（__model タグ付きのフラット配列）をモデルごとの行に分ける。
   * どのモデルの行か分からない行があるときは、置換では何も消さずにエラーにする
   * （「ファイルに無い」と誤解して既存の行を消してしまうため）。追加では警告して飛ばす。
   */
  private sectionInputs(
    section: SectionSpec,
    raw: unknown,
    mode: ImportMode,
    warnings: ImportWarnings,
  ): ModelInput[] {
    const rows = this.assertRows(raw, `entities.${section.key}`);
    const single = section.models.length === 1;
    const byModel = new Map<string, BundleRow[]>(
      section.models.map((m) => [m.model, []]),
    );
    for (const row of rows) {
      const model = (row.__model ?? (single ? section.models[0].model : null)) as
        | string
        | null;
      const list = model ? byModel.get(model) : undefined;
      const spec = section.models.find((m) => m.model === model);
      if (list && spec && (row.id || rowRef(spec, row) !== null)) {
        list.push(row);
        continue;
      }
      if (mode === 'replace') {
        throw new BadRequestException(
          `entities.${section.key} に id または __model が正しくない行があります（__model は ${section.models
            .map((m) => m.model)
            .join(' / ')} のいずれか）`,
        );
      }
      warnings.add(
        `badrow:${section.key}`,
        (n) =>
          `${section.label}: id または __model が正しくない行を ${n} 件スキップしました`,
      );
    }
    return section.models.map((spec) => ({
      spec,
      label: section.label,
      rows: byModel.get(spec.model)!,
    }));
  }

  /** 置換で、ファイルに含まれないため残した機能を知らせる（古いファイルの取り込みなど）。 */
  private async warnUntouchedSections(
    projectId: string,
    entities: Record<string, unknown>,
    warnings: ImportWarnings,
  ): Promise<void> {
    const kept: string[] = [];
    for (const section of SECTIONS) {
      if (entities[section.key] != null) continue;
      for (const m of section.models) {
        const count = await delegateOf(this.prisma, m.model).count({
          where: this.exportWhere(m.model, projectId),
        });
        if (count === 0) continue;
        kept.push(section.label);
        break;
      }
    }
    if (kept.length > 0) {
      warnings.add(
        'untouched',
        () => `ファイルに含まれない機能は変更していません: ${kept.join('、')}`,
      );
    }
  }

  /** 全体 / section 単位で共通の取り込み処理。1 トランザクションで行い、確定した件数だけを返す。 */
  private async runImport(
    projectId: string,
    mode: ImportMode,
    inputs: ModelInput[],
    warnings: ImportWarnings,
  ): Promise<{ counts: Record<string, number>; updated?: Record<string, number> }> {
    const inFile = new Set(inputs.map((i) => i.spec.model));
    if (inputs.some((i) => i.spec.model === 'dfdDiagram' && i.rows.length > 0)) {
      await dropLegacyDfdIndex(this.prisma);
    }
    return this.prisma.$transaction(
      async (tx) => {
        const importer = new BundleImporter(
          tx,
          {
            projectId,
            mode,
            where: (model) => this.exportWhere(model, projectId),
            fkTarget: (model, field) => this.fkTargetModel(model, field),
            dependents: (model) => [
              ...this.dependentsOutside(model, inFile),
              ...(RECORD_DEPENDENTS[model] ?? []),
            ],
            select: (model) => this.selectFor(model),
            attachmentSpec: ATTACHMENT_SPEC,
          },
          warnings,
        );
        const counts = await importer.run(
          await linkRecordsByName(tx, projectId, mode, inputs, warnings),
        );
        if (inFile.has('decision')) await settleDecisions(tx, projectId, warnings);
        const { updated } = importer;
        return Object.keys(updated).length > 0 ? { counts, updated } : { counts };
      },
      { timeout: 120_000, maxWait: 20_000 },
    );
  }

  private assertFormatVersion(version: unknown): void {
    if (version === BUNDLE_FORMAT_VERSION) return;
    throw new BadRequestException(
      `対応していないファイルのバージョンです（formatVersion: ${String(
        version,
      )}。対応しているのは ${BUNDLE_FORMAT_VERSION}）`,
    );
  }

  private async assertProjectExists(id: string, message: string): Promise<void> {
    const project = await this.prisma.project.findUnique({
      where: { id },
      select: { id: true },
    });
    if (!project) throw new NotFoundException(message);
  }

  private assertRows(raw: unknown, path: string): BundleRow[] {
    if (!Array.isArray(raw) || !raw.every(isPlainObject)) {
      throw new BadRequestException(`${path} は行（オブジェクト）の配列にしてください`);
    }
    return raw as BundleRow[];
  }

  // ===========================================================================
  // JSON Schema（機械可読 / draft-07）
  // ===========================================================================

  /**
   * AI が形式を理解して読み書きできる粒度の JSON Schema（draft-07）。
   * top-level 構造 + 各 section が配列であること + 主要フィールドを記述。
   */
  getBundleSchema(): Record<string, unknown> {
    const entityProps: Record<string, unknown> = {};
    for (const section of SECTIONS) {
      const modelNames = section.models.map((mm) => mm.model);
      const multiModel = modelNames.length > 1;
      // multi-model section では __model を必須にし、許可値を enum で示す。
      // これにより、AI が生成したバンドルで __model 欠落行が「全モデルとして二重 create」される
      // 事故をスキーマレベルで防ぐ（import 側も欠落行を skip する）。
      // ref（取り込み元の番号）を持つモデルは id を省ける。
      const refModels = section.models.filter((mm) => mm.refField);
      const idRule = idRequirement(refModels.length > 0);
      const itemRequired = [...(idRule.required ?? []), ...(multiModel ? ['__model'] : [])];
      const modelDescription = multiModel
        ? `REQUIRED Prisma model discriminator. This section contains multiple models, so every row MUST set "__model" to exactly one of: ${modelNames.join(
            ', ',
          )}. Rows missing "__model" are rejected in replace mode and skipped in merge mode.`
        : `Optional Prisma model discriminator. This section has a single model ("${modelNames[0]}"); when omitted it defaults to that model.`;
      entityProps[section.key] = {
        type: 'array',
        description: `Rows for section "${section.key}" (models: ${modelNames.join(
          ', ',
        )}). Each row keeps its original DB "id" (used for FK remap on import)${
          multiModel
            ? ' and MUST carry a "__model" discriminator (multiple models in this section)'
            : ''
        }.`,
        items: {
          type: 'object',
          properties: {
            id: {
              type: 'string',
              description:
                'Original source DB id. Preserved on export. mode=replace keeps it when the same row exists in the target project (so links survive); otherwise it is remapped to a fresh uuid.',
            },
            __model: {
              type: 'string',
              enum: modelNames,
              description: modelDescription,
            },
            ...Object.assign({}, ...section.models.map(jsonColumnSchemas)),
            ...Object.assign({}, ...refModels.map((mm) => mm.rowSchema)),
          },
          ...idRule,
          ...(itemRequired.length > 0 ? { required: itemRequired } : {}),
          additionalProperties: true,
        },
      };
    }

    return {
      $schema: 'http://json-schema.org/draft-07/schema#',
      $id: 'https://iplot.local/schemas/project-bundle.json',
      title: 'IPLoT Project Bundle',
      description:
        'Self-contained export/import bundle of a single IPLoT project. Secrets (API keys, encrypted tokens/connection strings), audit logs, flow snapshots, page screenshots, screen images, share links and attachment binaries are excluded. On import, foreign keys are remapped old->new in dependency order.',
      type: 'object',
      required: ['formatVersion', 'project', 'entities'],
      additionalProperties: false,
      properties: {
        formatVersion: {
          type: 'integer',
          const: BUNDLE_FORMAT_VERSION,
          description: 'Bundle format version. Import requires an exact match.',
        },
        exportedAt: {
          type: 'string',
          format: 'date-time',
          description: 'ISO timestamp added by the export endpoint.',
        },
        project: {
          type: 'object',
          description:
            'Root project metadata. organizationId is NOT included; on import the target org is resolved by the caller. slug may be renamed on collision.',
          required: ['name', 'slug'],
          additionalProperties: false,
          properties: {
            name: { type: 'string' },
            slug: { type: 'string' },
            description: { type: ['string', 'null'] },
          },
        },
        entities: {
          type: 'object',
          description:
            'Map of sectionKey -> array of rows. Sections are imported in the declared dependency order. In replace mode only the sections present in the file are touched: rows with the same id are updated in place, rows missing from the file are deleted (attachments are never deleted). Omit a section to leave it as is; an empty array deletes its rows.',
          additionalProperties: false,
          properties: entityProps,
        },
        warnings: {
          type: 'array',
          items: { type: 'string' },
          description:
            'Notes added by export about content that could not be included. Ignored on import.',
        },
      },
    };
  }

  /** import 投入順（= section キーの依存順）。ドキュメント/デバッグ用。 */
  getSectionOrder(): string[] {
    return SECTIONS.map((s) => s.key);
  }

  // ===========================================================================
  // PER-SECTION（機能単位）API — 既存 SECTIONS 定義と export/import 機械を共有
  // ===========================================================================

  /**
   * 利用可能な機能(section)一覧。各 section の models と、import 前に存在している
   * 必要がある依存先 section（dependsOnKeys）を返す。
   * graph 系（flows/dfd/issues 等）は note 付きで EntityJsonService への住み分けを示す。
   */
  listSections(): Array<SectionDescriptor & { graphEntityNote?: string }> {
    const modelToSection = this.buildModelToSectionIndex();
    return SECTIONS.map((section) => {
      const models = section.models.map((m) => m.model);
      const dependsOnKeys = this.computeDependsOnKeys(section, modelToSection);
      const note = GRAPH_ENTITY_SECTIONS[section.key];
      return {
        key: section.key,
        label: section.label,
        models,
        dependsOnKeys,
        ...(note ? { graphEntityNote: note } : {}),
      };
    });
  }

  /**
   * 1 section の全モデル行を { formatVersion, section, rows:{<model>:Row[]} } で返す。
   * 全体 export と同一の readSectionRowsByModel を共有（行の形・内容は同一）。
   */
  async exportSection(
    projectId: string,
    key: string,
  ): Promise<SectionExport> {
    const section = this.requireSection(key);
    await this.assertProjectExists(projectId, 'プロジェクトが見つかりません');
    const warnings: string[] = [];
    const rows = await this.readSectionRowsByModel(section, projectId, warnings);
    return {
      formatVersion: BUNDLE_FORMAT_VERSION,
      section: key,
      rows,
      ...(warnings.length > 0 ? { warnings } : {}),
    };
  }

  /**
   * 1 section だけを取り込む。
   *  - section 内のモデル間 FK・自己参照は旧→新に読み替える。
   *  - 依存先 section（dependsOnKeys）への FK は **既存DB の id** で解決する
   *    （バンドルの旧 id が取り込み先プロジェクトにあれば採用。無ければ optional は null、
   *     required は skip）。
   *  - mode=replace はこの section のうち **rows に含まれるモデルだけ** をファイルの内容に合わせる
   *    （同じ id の行は更新、ファイルに無い行は削除）。
   *  - mode=merge は既存を残して追加（@@unique 衝突は get-or-create）。
   */
  async importSection(
    projectId: string,
    key: string,
    payload: SectionImportPayload,
    mode: ImportMode,
    _userId: string,
  ): Promise<SectionImportResult> {
    const section = this.requireSection(key);
    if (!isPlainObject(payload) || !isPlainObject(payload.rows)) {
      throw new BadRequestException(
        '取り込むファイルの形式が正しくありません（{ rows: { モデル名: [行] } } の形にしてください）',
      );
    }
    if (payload.formatVersion != null) {
      this.assertFormatVersion(payload.formatVersion);
    }
    await this.assertProjectExists(projectId, '取込先のプロジェクトが見つかりません');

    const rowsByModel = payload.rows as Record<string, unknown>;
    const warnings = new ImportWarnings();
    const inputs: ModelInput[] = section.models
      .filter((spec) => rowsByModel[spec.model] != null)
      .map((spec) => ({
        spec,
        label: section.label,
        rows: this.assertRows(rowsByModel[spec.model], `rows.${spec.model}`),
      }));
    if (inputs.length === 0) {
      throw new BadRequestException(
        `${section.label}のデータが含まれていません。別の機能のファイルを選択していないか確認してください`,
      );
    }
    for (const model of Object.keys(rowsByModel)) {
      if (section.models.some((m) => m.model === model)) continue;
      warnings.add(
        `model:${model}`,
        () => `この機能に含まれないデータ「${model}」は取り込みませんでした`,
      );
    }

    const result = await this.runImport(projectId, mode, inputs, warnings);
    return { projectId, section: key, mode, ...result, warnings: warnings.list() };
  }

  /** FK 列の参照先モデル名を返す（モデル別 override を優先、無ければ field 規約）。 */
  private fkTargetModel(model: string, field: string): string | null {
    const override = FK_TARGET_OVERRIDE[model]?.[field];
    if (override) return override;
    const target = FK_TARGET_MODEL[field];
    if (!target) return null;
    return target === '__self__' ? model : target;
  }

  /** モデルの参照列と、その参照先（種別で変わる列は除く）。 */
  private staticRefs(m: ModelSpec): Array<{ field: string; target: string }> {
    const fields = [
      ...(m.fks ?? []).filter((fk) => typeof fk.target !== 'function').map((fk) => fk.field),
      ...(m.deferredFks ?? []),
    ];
    return fields.flatMap((field) => {
      const target = this.fkTargetModel(m.model, field);
      return target ? [{ field, target }] : [];
    });
  }

  /** model 名 → その model を含む section キー の索引。 */
  private buildModelToSectionIndex(): Record<string, string> {
    const idx: Record<string, string> = {};
    for (const section of SECTIONS) {
      for (const m of section.models) idx[m.model] = section.key;
    }
    return idx;
  }

  /**
   * target を参照している、ファイルに含まれないモデルの列。
   * replace で target の行を消すと、これらの行は DB の onDelete により連鎖削除・null 化されるため、
   * 件数を数えて警告する。添付ファイルは削除前に紐づけを外して残すので含めない。
   */
  private dependentsOutside(target: string, inFile: Set<string>): DependentRef[] {
    return SECTIONS.flatMap((section) =>
      section.models
        .filter((m) => !inFile.has(m.model) && !m.keepOnReplace)
        .flatMap((m) =>
          this.staticRefs(m)
            .filter((ref) => ref.target === target)
            .map((ref) => ({
              label: section.label,
              model: m.model,
              field: ref.field,
            })),
        ),
    );
  }

  /**
   * この section が参照する他 section のキー（dependsOnKeys）。
   * section 内モデルの FK（自己参照 __self__ と section 内モデルは除外）から、
   * 参照先モデルが属する section を集めて返す。
   */
  private computeDependsOnKeys(
    section: SectionSpec,
    modelToSection: Record<string, string>,
  ): string[] {
    const own = new Set(section.models.map((m) => m.model));
    const deps = new Set<string>();
    for (const m of section.models) {
      for (const { target } of this.staticRefs(m)) {
        if (own.has(target)) continue; // 自己/同一 section は依存に数えない
        const depSection = modelToSection[target];
        if (depSection && depSection !== section.key) deps.add(depSection);
      }
    }
    return [...deps];
  }

  private requireSection(key: string): SectionSpec {
    const section = SECTIONS.find((s) => s.key === key);
    if (!section) {
      throw new NotFoundException(
        `機能「${key}」はありません。指定できるのは ${SECTIONS.map(
          (s) => s.key,
        ).join(', ')} です`,
      );
    }
    return section;
  }

  // ===========================================================================
  // PER-SECTION JSON Schema（draft-07）
  // ===========================================================================

  /**
   * 1 section の rows ペイロード形の JSON Schema（draft-07）。
   * { formatVersion, section, rows:{ <model>: Row[] } }。
   */
  sectionJsonSchema(key: string): Record<string, unknown> {
    const section = this.requireSection(key);
    return this.buildSectionSchema(section);
  }

  /** 全 section の JSON Schema。{ formatVersion, sections:{ <key>: Schema } }。 */
  allSchemas(): Record<string, unknown> {
    const sections: Record<string, unknown> = {};
    for (const section of SECTIONS) {
      sections[section.key] = this.buildSectionSchema(section);
    }
    return {
      $schema: 'http://json-schema.org/draft-07/schema#',
      $id: 'https://iplot.local/schemas/feature-sections.json',
      title: 'IPLoT Feature Sections',
      description:
        'Per-feature (section) export/import payload schemas. Each section payload is { formatVersion?, rows: { <model>: Row[] } }. Graph entities (flows/dfd/issues/cruoa/flowLinks) are handled by EntityJsonService self-contained bundles (see /api/entity-json/schema); see each section description.',
      formatVersion: BUNDLE_FORMAT_VERSION,
      type: 'object',
      properties: { sections },
    };
  }

  private buildSectionSchema(section: SectionSpec): Record<string, unknown> {
    const rowProps: Record<string, unknown> = {};
    for (const m of section.models) {
      rowProps[m.model] = {
        type: 'array',
        description: `Rows for Prisma model "${m.model}". Each row keeps its original DB "id" (preserved on export, used to resolve FKs on import).`,
        items: {
          type: 'object',
          properties: {
            id: {
              type: 'string',
              description:
                'Original source DB id. mode=replace updates the row with the same id in place; otherwise a fresh uuid is assigned. Cross-section FKs are resolved against existing ids in the target project.',
            },
            ...jsonColumnSchemas(m),
            ...m.rowSchema,
          },
          ...idRequirement(!!m.refField),
          additionalProperties: true,
        },
      };
    }
    const note = GRAPH_ENTITY_SECTIONS[section.key];
    return {
      $schema: 'http://json-schema.org/draft-07/schema#',
      title: `IPLoT Feature Section: ${section.key}`,
      description: `Export/import payload for feature section "${section.key}" (models: ${section.models
        .map((m) => m.model)
        .join(', ')}).${note ? ` NOTE: ${note}` : ''}`,
      type: 'object',
      required: ['rows'],
      additionalProperties: false,
      properties: {
        formatVersion: {
          type: 'integer',
          const: BUNDLE_FORMAT_VERSION,
          description:
            'Optional bundle format version. When present, must match exactly.',
        },
        section: { type: 'string', const: section.key },
        rows: {
          type: 'object',
          additionalProperties: false,
          properties: rowProps,
        },
      },
    };
  }
}

const ATTACHMENT_SPEC = SECTIONS.flatMap((s) => s.models).find(
  (m) => m.model === 'attachment',
);

/** 行に id が要るか。ref を持てる行は、どちらか一方でよい。 */
function idRequirement(hasRef: boolean): { required?: string[]; anyOf?: unknown[] } {
  return hasRef
    ? { anyOf: [{ required: ['id'] }, { required: ['ref'] }] }
    : { required: ['id'] };
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}
