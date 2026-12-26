import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../persistence/prisma/prisma.service';
import {
  describePrompt,
  followsStandard,
  initialContent,
  isUniqueConflict,
  NO_USAGE,
  PromptContent,
  recentUsageSince,
  sameContent,
  UpdatePromptInput,
  usageByKey,
  usageByVersion,
  validatePrompt,
} from './prompt-common';
import {
  defaultModelFor,
  getPromptDefinition,
  PROMPT_ALLOWED_MODELS,
  PROMPT_DEFINITIONS,
  PROMPT_MAX_LENGTH,
  PromptDefinition,
} from './prompt-registry';

/** ナレッジ設定の旧「既定モデル」が効いていたプロンプト。 */
const KNOWLEDGE_PROMPT_KEYS = ['knowledge-extract', 'page-transcribe'];

/** ClaudeService などの実行側へ渡す解決済みプロンプト。 */
export interface ResolvedPrompt {
  model: string;
  systemPrompt: string;
  /** DBのアクティブ版を使ったときの版ID（既定値フォールバック時は null） */
  promptVersionId: string | null;
}

/**
 * システム全体のAIプロンプトをプロジェクト×機能キーで版管理するサービス。
 * 変更は上書きせず、新しい版として prompt_versions（テーブル名は rag_prompt_versions）に積む。
 * 独自に変えていないプロジェクトは、会社の標準（PromptStandardService）、
 * それも無ければはじめの設定（prompt-registry.ts）に合わせる。
 */
@Injectable()
export class PromptService {
  constructor(private readonly prisma: PrismaService) {}

  /** 実行側の共通入口。projectId 不明の呼び出しではDBに触れず既定値を返す。 */
  async resolve(
    key: string,
    projectId?: string | null,
    createdById?: string | null,
  ): Promise<ResolvedPrompt> {
    const def = this.definition(key);
    if (!projectId) {
      return {
        model: defaultModelFor(def),
        systemPrompt: def.defaultSystemPrompt,
        promptVersionId: null,
      };
    }
    const active = await this.getActive(projectId, key, createdById);
    return {
      model: active.model,
      systemPrompt: active.systemPrompt,
      promptVersionId: active.id,
    };
  }

  async getActive(
    projectId: string,
    key: string,
    createdById?: string | null,
  ): Promise<any> {
    const def = this.definition(key);
    if (KNOWLEDGE_PROMPT_KEYS.includes(key)) {
      await this.adoptKnowledgeDefaultModel(projectId);
    }
    const current = await this.prisma.promptVersion.findFirst({
      where: { projectId, key, isActive: true },
    });
    if (current && !followsStandard(current, def)) return current;
    const standard = (await this.standards(projectId, key)).get(key) ?? initialContent(def);
    if (current && sameContent(current, standard)) return current;
    // はじめて使うか、会社の標準が変わった。どの内容で動いたかをあとで追えるよう、版として残す
    return this.append(projectId, key, standard, { followsStandard: true, createdById, replaces: current?.id ?? null });
  }

  /** プロジェクトの会社が決めている標準（決めていない機能は入らない）。 */
  private async standards(projectId: string, key?: string): Promise<Map<string, PromptContent & { version: number }>> {
    const rows = await this.prisma.orgPromptStandard.findMany({
      where: { key, isActive: true, organization: { projects: { some: { id: projectId } } } },
      select: { key: true, version: true, model: true, systemPrompt: true },
    });
    return new Map(rows.map(({ key: of, ...content }) => [of, content]));
  }

  /**
   * 新しい版を有効にする。replaces（いま有効だと思っている版。無ければ null）を渡すと、
   * 並列の実行が先に版を作っていたときは、それをそのまま使う。
   */
  private async append(
    projectId: string,
    key: string,
    content: PromptContent,
    options: { followsStandard: boolean; note?: string; createdById?: string | null; replaces?: string | null },
  ): Promise<any> {
    try {
      return await this.prisma.$transaction(async (tx) => {
        if (options.replaces !== undefined) {
          const concurrent = await tx.promptVersion.findFirst({ where: { projectId, key, isActive: true } });
          if (concurrent && concurrent.id !== options.replaces) return concurrent;
        }
        const latest = await tx.promptVersion.findFirst({
          where: { projectId, key },
          orderBy: { version: 'desc' },
        });
        await tx.promptVersion.updateMany({
          where: { projectId, key, isActive: true },
          data: { isActive: false },
        });
        return tx.promptVersion.create({
          data: {
            projectId,
            key,
            version: (latest?.version ?? 0) + 1,
            model: content.model,
            systemPrompt: content.systemPrompt,
            isActive: true,
            followsStandard: options.followsStandard,
            note: options.note?.trim() || null,
            createdById: options.createdById ?? null,
          },
        });
      });
    } catch (error) {
      if (!isUniqueConflict(error)) throw error;
      if (options.replaces !== undefined) {
        const concurrent = await this.prisma.promptVersion.findFirst({
          where: { projectId, key, isActive: true },
        });
        if (concurrent) return concurrent;
      }
      throw new ConflictException(
        'プロンプト設定が同時に更新されました。最新の設定を読み直してください',
      );
    }
  }

  /**
   * ナレッジ設定の旧「既定モデル」を、抽出・全文転記プロンプトのモデルへ移す（1回だけ）。
   * 以前はこちらがプロンプト設定より優先され、プロンプト側でモデルを変えても効かなかった。
   * 値を消せた実行だけが版を作るので、並列の取り込みから同時に呼ばれても二重に移さない。
   */
  private async adoptKnowledgeDefaultModel(projectId: string): Promise<void> {
    const settings = await this.prisma.projectKnowledgeSettings.findUnique({
      where: { projectId },
      select: { defaultModel: true },
    });
    const model = settings?.defaultModel;
    if (!model) return;
    await this.prisma.$transaction(async (tx) => {
      const claimed = await tx.projectKnowledgeSettings.updateMany({
        where: { projectId, defaultModel: model },
        data: { defaultModel: null },
      });
      if (claimed.count === 0) return;
      for (const key of KNOWLEDGE_PROMPT_KEYS) {
        const latest = await tx.promptVersion.findFirst({
          where: { projectId, key },
          orderBy: { version: 'desc' },
        });
        const active = await tx.promptVersion.findFirst({
          where: { projectId, key, isActive: true },
        });
        if (active?.model === model) continue;
        await tx.promptVersion.updateMany({
          where: { projectId, key, isActive: true },
          data: { isActive: false },
        });
        await tx.promptVersion.create({
          data: {
            projectId,
            key,
            version: (latest?.version ?? 0) + 1,
            model,
            systemPrompt:
              active?.systemPrompt ?? this.definition(key).defaultSystemPrompt,
            isActive: true,
            createdById: null,
          },
        });
      }
    });
  }

  /**
   * 全プロンプト定義と、いま使う設定のサマリを返す。
   * withUsage を渡すと、直近30日の回数と概算費用も数える（各画面のモデル選びからも呼ばれるため、既定では数えない）。
   */
  async list(projectId: string, withUsage = false) {
    await this.adoptKnowledgeDefaultModel(projectId);
    const [actives, standards, versions, usage] = await Promise.all([
      this.prisma.promptVersion.findMany({
        where: { projectId, isActive: true },
        include: { createdBy: { select: { name: true, email: true } } },
      }),
      this.standards(projectId),
      withUsage
        ? this.prisma.promptVersion.findMany({ where: { projectId }, select: { id: true, key: true } })
        : [],
      withUsage
        ? usageByVersion(this.prisma, { projectId, createdAt: { gte: recentUsageSince() } })
        : new Map(),
    ]);
    const activeByKey = new Map(actives.map((row) => [row.key, row]));
    const usedByKey = usageByKey(versions, usage);
    return {
      prompts: PROMPT_DEFINITIONS.map((def) => {
        const active = activeByKey.get(def.key);
        const standard = standards.get(def.key);
        const customized = active ? !followsStandard(active, def) : false;
        const standardModel = standard?.model ?? defaultModelFor(def);
        return {
          ...describePrompt(def),
          model: customized && active ? active.model : standardModel,
          version: active?.version ?? null,
          updatedAt: active?.createdAt ?? null,
          updatedBy: active?.createdBy?.name || active?.createdBy?.email || null,
          customized,
          /** version が null なら、会社では決めていない（はじめの設定） */
          standard: { model: standardModel, version: standard?.version ?? null },
          ...(withUsage && { usage: usedByKey.get(def.key) ?? NO_USAGE }),
        };
      }),
      allowedModels: [...PROMPT_ALLOWED_MODELS],
    };
  }

  async getSettings(
    projectId: string,
    key: string,
    createdById?: string | null,
  ) {
    const def = this.definition(key);
    const ensuredActive = await this.getActive(projectId, key, createdById);
    const [rows, standards, usage] = await Promise.all([
      this.prisma.promptVersion.findMany({
        where: { projectId, key },
        orderBy: { version: 'desc' },
        include: {
          createdBy: { select: { id: true, name: true, email: true } },
        },
      }),
      this.standards(projectId, key),
      usageByVersion(this.prisma, { projectId, promptVersion: { key } }),
    ]);
    const history = rows.map((row) => ({ ...row, usage: usage.get(row.id) ?? NO_USAGE }));
    const active = history.find((row) => row.isActive) ?? ensuredActive;
    const standard = standards.get(key);
    return {
      definition: describePrompt(def),
      active,
      customized: !followsStandard(active, def),
      history,
      /** 「標準に戻す」で戻る内容。version が null なら、会社では決めていない（はじめの設定） */
      defaults: standard ?? { ...initialContent(def), version: null },
      allowedModels: [...PROMPT_ALLOWED_MODELS],
      maxLength: PROMPT_MAX_LENGTH,
    };
  }

  /** 渡した項目だけを変え、新しい版として有効にする。標準と同じ内容にすると、以後は標準について行く。 */
  async update(
    projectId: string,
    key: string,
    input: UpdatePromptInput,
    createdById?: string | null,
  ): Promise<any> {
    const def = this.definition(key);
    await this.adoptKnowledgeDefaultModel(projectId);
    const [active, standards] = await Promise.all([
      this.prisma.promptVersion.findFirst({ where: { projectId, key, isActive: true } }),
      this.standards(projectId, key),
    ]);
    const standard = standards.get(key) ?? initialContent(def);
    const base = active && !followsStandard(active, def) ? active : standard;
    const data = validatePrompt(
      def,
      {
        model: input.model ?? base.model,
        systemPrompt: input.systemPrompt ?? base.systemPrompt,
      },
      base.model,
    );
    if (sameContent(base, data)) return this.getActive(projectId, key, createdById);
    return this.append(projectId, key, data, {
      followsStandard: sameContent(data, standard),
      note: input.note,
      createdById,
    });
  }

  /** 会社の標準（無ければ、はじめの設定）に戻し、以後は標準が変わればついて行く。 */
  async reset(projectId: string, key: string, createdById?: string | null): Promise<any> {
    const def = this.definition(key);
    const standard = (await this.standards(projectId, key)).get(key) ?? initialContent(def);
    return this.update(projectId, key, { model: standard.model, systemPrompt: standard.systemPrompt }, createdById);
  }

  private definition(key: string): PromptDefinition {
    const def = getPromptDefinition(key);
    if (!def) {
      throw new NotFoundException(`未知のプロンプトキーです: ${key}`);
    }
    return def;
  }
}
