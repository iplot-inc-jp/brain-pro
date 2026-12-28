import { Inject, Injectable } from '@nestjs/common';
import {
  DATA_OBJECT_REPOSITORY, IDataObjectRepository,
  PROJECT_REPOSITORY, ProjectRepository,
  ORGANIZATION_REPOSITORY, OrganizationRepository,
  ValidationError,
  DataObject,
  DataObjectRelation,
} from '../../../domain';
import { RelationCardinalityValue } from '../../../domain/entities/data-object-relation.entity';
import {
  ClaudeService,
  ObjectMapCardinality,
} from '../../../infrastructure/services/claude.service';
import { CompanyKeyService } from '../../../infrastructure/services/company-key.service';
import { watchGone, type KnownMatch } from '../../../infrastructure/known-items/known-items';
import { PrismaService } from '../../../infrastructure/persistence/prisma/prisma.service';
import { authorizeProject } from './data-object-authz';
import { AccessPrincipal, ProjectAccessService } from '../../../infrastructure/services/project-access.service';
import { ObjectGraphOutput, toObjectGraphOutput } from './data-object.output';

export interface ImportMermaidInput {
  userId: string;
  principal: AccessPrincipal;
  projectId: string;
  /** Mermaid テキストから取り込む場合に指定（description と排他。どちらか必須） */
  mermaid?: string;
  /** 自然言語の説明から生成する場合に指定 */
  description?: string;
}

const VALID_CARDINALITIES: ObjectMapCardinality[] = [
  'ONE_TO_ONE',
  'ONE_TO_MANY',
  'MANY_TO_MANY',
];

/**
 * Mermaid（erDiagram / classDiagram / flowchart）を AI で解析し、
 * オブジェクトを get-or-create（空いている場所へ配置）→ 関係を名前解決して作成（冪等）。
 * 鍵未設定時は ValidationError（コントローラで 400 に変換）。
 */
@Injectable()
export class ImportMermaidUseCase {
  constructor(
    @Inject(DATA_OBJECT_REPOSITORY) private readonly repo: IDataObjectRepository,
    @Inject(PROJECT_REPOSITORY) private readonly projectRepo: ProjectRepository,
    @Inject(ORGANIZATION_REPOSITORY) private readonly orgRepo: OrganizationRepository,
    private readonly claude: ClaudeService,
    private readonly companyKey: CompanyKeyService,
    private readonly projectAccess: ProjectAccessService,
    private readonly prisma: PrismaService,
  ) {}

  /** known は、前に削除されているので作り直さなかったもの */
  async execute(input: ImportMermaidInput): Promise<ObjectGraphOutput & { known: KnownMatch[] }> {
    await authorizeProject(this.projectRepo, this.orgRepo, input.projectId, input.principal, this.projectAccess, 'edit');

    const mermaid = input.mermaid?.trim();
    const description = input.description?.trim();
    if (!mermaid && !description) {
      throw new ValidationError('Mermaid テキストまたは説明文が必要です');
    }

    const apiKey = await this.companyKey.resolveForProject(input.projectId, input.userId);
    if (!apiKey) {
      // コントローラ側で 400 に変換（鍵未設定の分かりやすいメッセージ）
      throw new ValidationError('Anthropic APIキーが未設定です');
    }

    const usageCtx = {
      projectId: input.projectId,
      area: 'MERMAID_OBJECT' as const,
      userId: input.userId,
    };
    const existing = await this.repo.findObjectGraph(input.projectId);
    const liveNames = existing.entries.map((e) => e.object.name);
    const gone = await watchGone(this.prisma, 'dataObject', { projectId: input.projectId }, liveNames);
    let parsed;
    if (mermaid) {
      parsed = await this.claude.parseMermaidToObjectMap(mermaid, apiKey, usageCtx);
    } else {
      // 自然言語生成: 既存オブジェクト名を文脈に渡して表記ゆれ（同義の新規乱造）を防ぐ
      const context = [
        liveNames.length && `既存オブジェクト: ${liveNames.slice(0, 100).join(' / ')}`,
        gone.names.length && `人が削除したオブジェクト（作り直さない）: ${gone.names.slice(0, 100).join(' / ')}`,
      ].filter(Boolean).join('\n');
      parsed = await this.claude.generateObjectMapFromText(description!, context, apiKey, usageCtx);
    }

    // 1. オブジェクトを get-or-create（配置は repo が空いている場所を選ぶ・order 連番）
    let order = await this.repo.nextOrder(input.projectId);
    const objectByName = new Map<string, DataObject>();

    for (const obj of parsed.objects) {
      const name = obj?.name?.trim();
      if (!name) continue;
      if (objectByName.has(name) || gone.skips(name)) continue;

      const result = await this.repo.getOrCreateByName(input.projectId, name, order);
      const object = result.object;
      if (result.created) {
        if (obj.description && obj.description.trim()) {
          object.updateDescription(obj.description.trim());
          await this.repo.save(object);
        }
        order += 1;
      }
      objectByName.set(name, object);
    }

    // 既存オブジェクト（再取得せず、名前解決のために一覧から補完）も map に載せる
    const graphBefore = await this.repo.findObjectGraph(input.projectId);
    for (const entry of graphBefore.entries) {
      if (!objectByName.has(entry.object.name)) {
        objectByName.set(entry.object.name, entry.object);
      }
    }

    // 2. 関係を名前解決して作成（source=target / 端点欠落 / 重複はスキップ）
    for (const rel of parsed.relations) {
      const sourceName = rel?.source?.trim();
      const targetName = rel?.target?.trim();
      if (!sourceName || !targetName || sourceName === targetName) continue;

      const source = objectByName.get(sourceName);
      const target = objectByName.get(targetName);
      if (!source || !target) continue;

      const existing = await this.repo.findRelationByEndpoints(
        input.projectId,
        source.id,
        target.id,
      );
      if (existing) continue;

      const cardinality: RelationCardinalityValue =
        rel.cardinality && VALID_CARDINALITIES.includes(rel.cardinality)
          ? rel.cardinality
          : 'ONE_TO_MANY';

      const relation = DataObjectRelation.create(
        {
          projectId: input.projectId,
          sourceObjectId: source.id,
          targetObjectId: target.id,
          cardinality,
          label: rel.label?.trim() || null,
          description: null,
          pathStyle: null,
          sourceHandle: null,
          targetHandle: null,
        },
        this.repo.generateId(),
      );
      await this.repo.saveRelation(relation);
    }

    // 3. 更新後の関係性マップを返す
    const graph = await this.repo.findObjectGraph(input.projectId);
    return { ...toObjectGraphOutput(graph), known: gone.known() };
  }
}
