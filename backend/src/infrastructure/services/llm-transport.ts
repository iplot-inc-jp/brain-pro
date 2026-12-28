import Anthropic from '@anthropic-ai/sdk';
import type { AnthropicUsageLike } from './llm-usage-recorder.service';
import {
  maxTokensFor,
  modelSpecFor,
  SERVER_FALLBACK_BETA,
} from './llm-models';
import { toLlmRequestError } from './llm-error';
import { assertSafeOutboundUrl } from './url-safety';

/** LLM 1回実行の共通リクエスト。ClaudeService の各メソッドが組み立てる。 */
export interface LlmRunRequest {
  model: string;
  /** 回答そのものに必要な上限トークン数（思考の分は送信時に上乗せする）。 */
  maxTokens: number;
  system?: string;
  messages: Anthropic.MessageParam[];
  taskType: string; // LlmUsageArea 値
  /** ipro-bot の IPLoT頭脳(skill)を明示指定（ゲートウェイ経由時のみ効く）。 */
  skill?: string;
  /** true: ipro-bot 側の意図分類agentに頭脳選択を任せる。 */
  classify?: boolean;
  projectRef?: { orgId?: string; projectId?: string };
}

export interface LlmRunResult {
  text: string;
  model: string;
  usage: AnthropicUsageLike | null;
  stopReason?: string | null;
}

export interface LlmTransport {
  run(req: LlmRunRequest): Promise<LlmRunResult>;
}

/** messages に text 以外の content ブロック（document/image 等）が含まれるか。 */
export function hasNonTextContent(messages: Anthropic.MessageParam[]): boolean {
  return messages.some(
    (m) =>
      Array.isArray(m.content) &&
      m.content.some((b) => (b as { type?: string })?.type !== 'text'),
  );
}

/** 現行どおり Anthropic API を直接呼ぶトランスポート。 */
export class AnthropicTransport implements LlmTransport {
  constructor(private readonly apiKey: string) {}

  async run(req: LlmRunRequest): Promise<LlmRunResult> {
    // 待ち時間は、呼び出しごとではなくここで渡す。SDK は、ここに無いと、回答の上限が約 21,000 を超える依頼を送る前に断る
    const client = new Anthropic({ apiKey: this.apiKey, maxRetries: 0, timeout: 4 * 60 * 1000 });
    const spec = modelSpecFor(req.model);
    const params = {
      model: req.model,
      max_tokens: maxTokensFor(req.model, req.maxTokens),
      messages: req.messages,
      ...(req.system ? { system: req.system } : {}),
      // 既定の思考量は世代で違うため、思考する世代には明示する
      ...(spec.thinksByDefault ? { output_config: { effort: 'medium' } } : {}),
    };
    // 安全判定で断られたとき、API 側が別モデルで答え直す（対応モデルのみ・beta）。
    // output_config / fallbacks は現行 SDK の型に無いが、本文としてそのまま送られる。
    let response: Anthropic.Message;
    try {
      response = (
        spec.serverFallback
          ? await client.beta.messages.create(
              {
                ...params,
                betas: [SERVER_FALLBACK_BETA],
                fallbacks: 'default',
              } as unknown as Anthropic.Beta.MessageCreateParamsNonStreaming,
            )
          : await client.messages.create(
              params as Anthropic.MessageCreateParamsNonStreaming,
            )
      ) as Anthropic.Message;
    } catch (error) {
      throw toLlmRequestError(error, req.model);
    }
    const text = response.content
      .filter((c): c is Anthropic.TextBlock => c.type === 'text')
      .map((c) => c.text)
      .join('');
    const answeredBy = response.model as string | undefined;
    return {
      text,
      // 日付つきの別表記（claude-haiku-4-5-20251001 等）は指定名に揃え、
      // 別モデルが引き継いだときだけ、実際に答えたモデル名を記録する
      model:
        !answeredBy || answeredBy.startsWith(req.model) ? req.model : answeredBy,
      usage: (response as any).usage ?? null,
      stopReason: response.stop_reason,
    };
  }
}

export class IproBotGatewayError extends Error {
  constructor(
    public readonly status: number,
    body: string,
  ) {
    super(`ipro-bot gateway error ${status}: ${body}`);
  }
}

/** ipro-bot の POST /api/ai/run に委譲するトランスポート。リトライは呼び出し元ジョブ基盤の責務。 */
export class IproBotTransport implements LlmTransport {
  constructor(
    private readonly baseUrl: string,
    private readonly apiToken: string,
    private readonly timeoutMs = 240_000,
  ) {}

  async run(req: LlmRunRequest): Promise<LlmRunResult> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    try {
      // 内部アドレス宛を拒否し、リダイレクトも追わない（トークンと本文を別の宛先へ送らないため）。
      await assertSafeOutboundUrl(this.baseUrl);
      const res = await fetch(`${this.baseUrl.replace(/\/$/, '')}/api/ai/run`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${this.apiToken}`,
        },
        body: JSON.stringify({
          taskType: req.taskType,
          model: req.model,
          system: req.system,
          messages: req.messages,
          maxTokens: maxTokensFor(req.model, req.maxTokens),
          skill: req.skill,
          classify: req.classify,
          projectRef: req.projectRef,
        }),
        signal: controller.signal,
        redirect: 'manual',
      });
      if (!res.ok) {
        const body = await res.text().catch(() => '');
        throw new IproBotGatewayError(res.status, body.slice(0, 500));
      }
      const data = (await res.json()) as {
        text: string;
        model: string;
        usage?: {
          inputTokens?: number;
          outputTokens?: number;
          cacheReadInputTokens?: number;
          cacheCreationInputTokens?: number;
        };
        stopReason?: string | null;
      };
      return {
        text: data.text,
        model: data.model,
        stopReason: data.stopReason ?? null,
        usage: data.usage
          ? {
              input_tokens: data.usage.inputTokens ?? 0,
              output_tokens: data.usage.outputTokens ?? 0,
              cache_read_input_tokens: data.usage.cacheReadInputTokens ?? null,
              cache_creation_input_tokens: data.usage.cacheCreationInputTokens ?? null,
            }
          : null,
      };
    } finally {
      clearTimeout(timer);
    }
  }
}
