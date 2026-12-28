import Anthropic from '@anthropic-ai/sdk';
import type { AnthropicUsageLike } from './llm-usage-recorder.service';
import {
  maxTokensFor,
  modelSpecFor,
  SERVER_FALLBACK_BETA,
} from './llm-models';
import { toLlmRequestError } from './llm-error';

/** LLM 1回実行の共通リクエスト。ClaudeService の各メソッドが組み立てる。 */
export interface LlmRunRequest {
  model: string;
  /** 回答そのものに必要な上限トークン数（思考の分は送信時に上乗せする）。 */
  maxTokens: number;
  system?: string;
  messages: Anthropic.MessageParam[];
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

/** Anthropic API を呼ぶトランスポート。 */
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
