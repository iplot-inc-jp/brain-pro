import { BadRequestException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import type { PrismaService } from '../persistence/prisma/prisma.service';
import { estimateCostUsd } from '../services/llm-pricing';
import { defaultModelFor, EARLIER_DEFAULT_MODELS, PROMPT_ALLOWED_MODELS, PROMPT_MAX_LENGTH, PromptDefinition } from './prompt-registry';

export interface PromptContent {
  model: string;
  systemPrompt: string;
}

/** 省略した項目は、いまの有効な版の値を引き継ぐ。 */
export interface UpdatePromptInput extends Partial<PromptContent> {
  /** 変えた理由 */
  note?: string;
}

export interface PromptUsage {
  calls: number;
  costUsd: number;
}

/** はじめの設定（アプリに書いてある値）。 */
export const initialContent = (def: PromptDefinition): PromptContent => ({
  model: defaultModelFor(def),
  systemPrompt: def.defaultSystemPrompt,
});

export const sameContent = (a: PromptContent, b: PromptContent): boolean =>
  a.model === b.model && a.systemPrompt === b.systemPrompt;

/** はじめの設定のまま変えていない内容か。前のはじめのモデルのままのものも含む。 */
const isInitial = (row: PromptContent, def: PromptDefinition): boolean =>
  row.systemPrompt === def.defaultSystemPrompt &&
  [defaultModelFor(def), ...(def.earlierModels ?? EARLIER_DEFAULT_MODELS)].includes(row.model);

/** 標準に合わせている版か。区別を持たない前の版は、はじめの設定のままなら合わせているとみなす。 */
export const followsStandard = (
  row: PromptContent & { followsStandard?: boolean | null },
  def: PromptDefinition,
): boolean => row.followsStandard ?? isInitial(row, def);

export const describePrompt = (def: PromptDefinition) => ({
  key: def.key,
  label: def.label,
  description: def.description,
  category: def.category,
  variables: def.variables ?? [],
  usedIn: def.usedIn,
});

export function validatePrompt(def: PromptDefinition, input: PromptContent, currentModel?: string): PromptContent {
  // 環境変数で既定モデルを差し替えている運用（許可リスト外）や、
  // いま使っているモデルのまま本文だけ直す場合も保存できるようにする
  const allowed =
    PROMPT_ALLOWED_MODELS.includes(input.model) ||
    input.model === defaultModelFor(def) ||
    input.model === currentModel;
  if (!allowed) {
    throw new BadRequestException(`許可されていないモデルです: ${input.model}`);
  }
  const systemPrompt = input.systemPrompt?.trim();
  if (!systemPrompt) {
    throw new BadRequestException('システムプロンプトを空にはできません');
  }
  if (systemPrompt.length > PROMPT_MAX_LENGTH) {
    throw new BadRequestException(`システムプロンプトは${PROMPT_MAX_LENGTH}文字以内にしてください`);
  }
  return { model: input.model, systemPrompt };
}

export const isUniqueConflict = (error: unknown): boolean =>
  Boolean(error && typeof error === 'object' && 'code' in error && error.code === 'P2002');

/** 使った回数と概算費用を、プロンプトの版ごとに数える。 */
export async function usageByVersion(
  prisma: PrismaService,
  where: Prisma.LlmUsageLogWhereInput,
): Promise<Map<string, PromptUsage>> {
  const rows = await prisma.llmUsageLog.groupBy({
    by: ['promptVersionId', 'model'],
    where: { ...where, promptVersionId: { not: null } },
    _count: { _all: true },
    _sum: { inputTokens: true, outputTokens: true, cacheReadInputTokens: true, cacheCreationInputTokens: true },
  });
  const usage = new Map<string, PromptUsage>();
  for (const row of rows) {
    const id = row.promptVersionId as string;
    const cost = estimateCostUsd(
      row.model,
      row._sum.inputTokens ?? 0,
      row._sum.outputTokens ?? 0,
      row._sum.cacheReadInputTokens ?? 0,
      row._sum.cacheCreationInputTokens ?? 0,
    );
    const at = usage.get(id) ?? { calls: 0, costUsd: 0 };
    usage.set(id, { calls: at.calls + row._count._all, costUsd: at.costUsd + cost });
  }
  return usage;
}

export const RECENT_USAGE_DAYS = 30;
export const recentUsageSince = (): Date => new Date(Date.now() - RECENT_USAGE_DAYS * 86_400_000);

/** 版ごとの使用量を、機能（key）ごとに足す。 */
export function usageByKey(
  versions: readonly { id: string; key: string }[],
  usage: ReadonlyMap<string, PromptUsage>,
): Map<string, PromptUsage> {
  const out = new Map<string, PromptUsage>();
  for (const { id, key } of versions) {
    const add = usage.get(id);
    if (!add) continue;
    const at = out.get(key) ?? { calls: 0, costUsd: 0 };
    out.set(key, { calls: at.calls + add.calls, costUsd: at.costUsd + add.costUsd });
  }
  return out;
}

export const NO_USAGE: PromptUsage = { calls: 0, costUsd: 0 };
