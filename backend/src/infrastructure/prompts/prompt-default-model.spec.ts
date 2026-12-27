import { PROMPT_ALLOWED_MODELS, PROMPT_DEFINITIONS, defaultModelFor } from './prompt-registry';

describe('AI機能のはじめのモデル', () => {
  it('すべての機能が Opus 5.6 で動き、画面で選べるモデルに入っている', () => {
    expect(new Set(PROMPT_DEFINITIONS.map(defaultModelFor))).toEqual(new Set(['claude-opus-5-6']));
    expect(PROMPT_ALLOWED_MODELS).toContain('claude-opus-5-6');
  });
});
