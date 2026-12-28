import { HttpException, HttpStatus } from '@nestjs/common';

/**
 * AI 呼び出しの失敗。画面やジョブ一覧にそのまま出せる日本語の理由を持つ。
 * 同じ入力・同じ設定で呼び直しても直らないため、呼び出し側は即時リトライしないこと
 * （応答 JSON の解析失敗は通常の Error のまま。こちらは呼び直すと直ることがある）。
 */
export class LlmRequestError extends HttpException {
  constructor(message: string, status: number = HttpStatus.UNPROCESSABLE_ENTITY, cause?: unknown) {
    super(message, status, { cause });
  }
}

const CHANGE_MODEL_HINT = '「プロンプト設定」でこの機能のモデルを変更できます。';

/** Anthropic SDK の例外を、理由の分かる日本語に置き換える。想定外の例外はそのまま返す。 */
export function toLlmRequestError(error: unknown, model: string): unknown {
  if (!error || typeof error !== 'object') return error;
  const status = (error as { status?: unknown }).status;
  const name = error.constructor?.name ?? '';
  if (/Timeout/.test(name)) {
    return new LlmRequestError(
      `AI の応答が時間内に返りませんでした（モデル: ${model}）。入力を分割するか、より高速なモデルを選択してください。${CHANGE_MODEL_HINT}`,
      HttpStatus.SERVICE_UNAVAILABLE,
      error,
    );
  }
  if (name === 'AnthropicError') {
    return new LlmRequestError(`AI へのリクエストを送信できませんでした（モデル: ${model} / ${apiMessage(error)}）`, undefined, error);
  }
  if (typeof status !== 'number') return error;
  const detail = apiMessage(error);
  if (status === 401) {
    // 401 のまま返すと画面側がログイン切れと誤解するため 422 にする
    return new LlmRequestError(
      'Anthropic の APIキーが無効です。会社設定または個人設定の APIキーを確認してください。',
      undefined,
      error,
    );
  }
  if (status === 403 || status === 404) {
    return new LlmRequestError(
      `モデル「${model}」を利用できません（${detail}）。${CHANGE_MODEL_HINT}`,
      undefined,
      error,
    );
  }
  if (status === 429) {
    return new LlmRequestError(
      'Anthropic API の利用上限に達しました。しばらく待ってから、再度お試しください。',
      HttpStatus.SERVICE_UNAVAILABLE,
      error,
    );
  }
  if (status >= 500) {
    return new LlmRequestError(
      'Anthropic API が混み合っているか、一時的に利用できません。しばらく待ってから、再度お試しください。',
      HttpStatus.SERVICE_UNAVAILABLE,
      error,
    );
  }
  return new LlmRequestError(
    `AI へのリクエストが受け付けられませんでした（モデル: ${model} / ${detail}）`,
    undefined,
    error,
  );
}

function apiMessage(error: object): string {
  const nested = (error as { error?: { error?: { message?: unknown } } }).error?.error?.message;
  const message = typeof nested === 'string' ? nested : (error as { message?: string }).message;
  return (message ?? '理由は不明です').slice(0, 300);
}
