import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../persistence/prisma/prisma.service';
import {
  describePrompt,
  followsStandard,
  initialContent,
  isUniqueConflict,
  NO_USAGE,
  recentUsageSince,
  sameContent,
  UpdatePromptInput,
  usageByKey,
  usageByVersion,
  validatePrompt,
} from './prompt-common';
import { getPromptDefinition, PROMPT_ALLOWED_MODELS, PROMPT_DEFINITIONS, PROMPT_MAX_LENGTH, PromptDefinition } from './prompt-registry';

const WITH_AUTHOR = { createdBy: { select: { id: true, name: true, email: true } } } as const;

/** 会社でまだ決めていないとき（はじめの設定）。 */
const undecided = (def: PromptDefinition) => ({
  id: null, key: def.key, version: 0, ...initialContent(def), isActive: true, createdAt: null,
});

/**
 * AI機能ごとのモデルとプロンプトの「会社の標準」。
 * 独自に変えていないプロジェクトは、次の実行からこの標準に合わせる（PromptService.getActive）。
 */
@Injectable()
export class PromptStandardService {
  constructor(private readonly prisma: PrismaService) {}

  async list(organizationId: string) {
    const inOrganization = { project: { organizationId } };
    const [standards, versions, usage] = await Promise.all([
      this.prisma.orgPromptStandard.findMany({ where: { organizationId, isActive: true }, include: WITH_AUTHOR }),
      this.prisma.promptVersion.findMany({
        where: inOrganization,
        select: {
          id: true, key: true, model: true, systemPrompt: true, isActive: true, followsStandard: true,
          project: { select: { id: true, name: true } },
        },
      }),
      usageByVersion(this.prisma, { ...inOrganization, createdAt: { gte: recentUsageSince() } }),
    ]);
    const byKey = new Map(standards.map((row) => [row.key, row]));
    const usedByKey = usageByKey(versions, usage);
    return {
      prompts: PROMPT_DEFINITIONS.map((def) => {
        const row = byKey.get(def.key);
        return {
          ...describePrompt(def),
          model: row?.model ?? initialContent(def).model,
          version: row?.version ?? null,
          updatedAt: row?.createdAt ?? null,
          updatedBy: row?.createdBy?.name || row?.createdBy?.email || null,
          customized: row ? !sameContent(row, initialContent(def)) : false,
          usage: usedByKey.get(def.key) ?? NO_USAGE,
          /** 標準とちがう設定にしているプロジェクト */
          customProjects: versions
            .filter((v) => v.key === def.key && v.isActive && !followsStandard(v, def))
            .map((v) => v.project),
        };
      }),
      allowedModels: [...PROMPT_ALLOWED_MODELS],
    };
  }

  async getSettings(organizationId: string, key: string) {
    const def = this.definition(key);
    const history = await this.prisma.orgPromptStandard.findMany({
      where: { organizationId, key },
      orderBy: { version: 'desc' },
      include: WITH_AUTHOR,
    });
    return {
      definition: describePrompt(def),
      active: history.find((row) => row.isActive) ?? undecided(def),
      history,
      defaults: initialContent(def),
      allowedModels: [...PROMPT_ALLOWED_MODELS],
      maxLength: PROMPT_MAX_LENGTH,
    };
  }

  async update(organizationId: string, key: string, input: UpdatePromptInput, createdById?: string | null) {
    const def = this.definition(key);
    const current = await this.prisma.orgPromptStandard.findFirst({ where: { organizationId, key, isActive: true } });
    const base = current ?? initialContent(def);
    const data = validatePrompt(
      def,
      { model: input.model ?? base.model, systemPrompt: input.systemPrompt ?? base.systemPrompt },
      base.model,
    );
    if (sameContent(data, base)) return current ?? undecided(def);
    try {
      return await this.prisma.$transaction(async (tx) => {
        const latest = await tx.orgPromptStandard.findFirst({ where: { organizationId, key }, orderBy: { version: 'desc' } });
        await tx.orgPromptStandard.updateMany({ where: { organizationId, key, isActive: true }, data: { isActive: false } });
        return tx.orgPromptStandard.create({
          data: {
            organizationId, key, version: (latest?.version ?? 0) + 1, ...data,
            isActive: true, note: input.note?.trim() || null, createdById: createdById ?? null,
          },
        });
      });
    } catch (error) {
      if (isUniqueConflict(error)) {
        throw new ConflictException('会社の標準が同時に変更されました。読み直してください');
      }
      throw error;
    }
  }

  /** はじめの設定に戻す（新しい版として積む）。 */
  reset(organizationId: string, key: string, createdById?: string | null) {
    return this.update(organizationId, key, initialContent(this.definition(key)), createdById);
  }

  private definition(key: string): PromptDefinition {
    const def = getPromptDefinition(key);
    if (!def) throw new NotFoundException(`未知のプロンプトキーです: ${key}`);
    return def;
  }
}
