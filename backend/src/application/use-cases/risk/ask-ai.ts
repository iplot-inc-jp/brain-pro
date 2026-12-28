import type { Logger } from '@nestjs/common';
import { ValidationError } from '../../../domain';
import type { CompanyKeyService } from '../../../infrastructure/services/company-key.service';
import { LlmRequestError } from '../../../infrastructure/services/llm-error';

export async function requireApiKey(keys: CompanyKeyService, projectId: string, userId: string) {
  const apiKey = await keys.resolveForProject(projectId, userId);
  if (apiKey) return apiKey;
  throw new ValidationError(
    'Anthropic APIキーが未設定です。会社管理またはユーザー設定で設定してください。',
  );
}

/** 返事の形が崩れていたときだけ、1回やり直す。鍵や利用上限の失敗は、そのまま理由を返す。 */
export async function askTwice<T>(ask: () => Promise<T>, logger: Logger): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await ask();
    } catch (error) {
      if (error instanceof LlmRequestError) throw error;
      logger.warn(`AI の返事を読めませんでした（${attempt}回目）: ${(error as Error).message}`);
      if (attempt === 2) {
        throw new ValidationError('AI の回答を読み取れませんでした。再度お試しください。');
      }
    }
  }
}
