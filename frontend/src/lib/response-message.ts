/**
 * 失敗した応答を画面に出すときの説明文。
 * サーバが利用者向けの日本語メッセージを返していればそれを、無ければ fallback を使う。
 */
export async function responseMessage(res: Response, fallback: string): Promise<string> {
  try {
    const body = (await res.json()) as { message?: unknown; explained?: boolean };
    // 入力チェックのエラーは複数のメッセージが配列で返る
    const message = Array.isArray(body.message) ? body.message.join(' / ') : body.message;
    if (typeof message !== 'string' || !/[ぁ-んァ-ヶ一-龠]/.test(message)) return fallback;
    // request-errors.ts が言い換えた一般的な理由は、画面の文の後ろに添える
    return body.explained ? `${fallback.replace(/。$/, '')}。${message}` : message;
  } catch {
    return fallback;
  }
}
