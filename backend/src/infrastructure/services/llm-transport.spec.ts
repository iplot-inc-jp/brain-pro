import { AnthropicTransport } from './llm-transport';
import { LlmRequestError } from './llm-error';
import Anthropic from '@anthropic-ai/sdk';

// AnthropicTransport は SDK をモック（default export をクラスとして差し替え）
const mockCreate = jest.fn();
const mockBetaCreate = jest.fn();
jest.mock('@anthropic-ai/sdk', () => ({
  __esModule: true,
  default: jest.fn().mockImplementation(() => ({
    messages: { create: mockCreate },
    beta: { messages: { create: mockBetaCreate } },
  })),
}));

describe('AnthropicTransport', () => {
  beforeEach(() => {
    mockCreate.mockReset();
    mockCreate.mockResolvedValue({
      content: [{ type: 'text', text: 'hello' }],
      usage: { input_tokens: 1, output_tokens: 2 },
    });
  });

  it('AI に届く前に SDK が止めたときは、読み取りの失敗ではなく、その理由を伝える', async () => {
    class AnthropicError extends Error {}
    mockCreate.mockRejectedValueOnce(new AnthropicError('Streaming is required'));
    const failed = await new AnthropicTransport('sk-test')
      .run({ model: 'claude-sonnet-4-6', maxTokens: 100, messages: [{ role: 'user', content: 'q' }] })
      .catch((e: unknown) => e);
    expect(failed).toBeInstanceOf(LlmRequestError);
    expect((failed as Error).message).toContain('Streaming is required');
  });

  it('messages.create を呼び text と usage を返す', async () => {
    const t = new AnthropicTransport('sk-test');
    const res = await t.run({
      model: 'claude-sonnet-4-6',
      maxTokens: 100,
      system: 'SYS',
      messages: [{ role: 'user', content: 'q' }],
    });
    expect(mockCreate).toHaveBeenCalledWith(
      {
        model: 'claude-sonnet-4-6',
        max_tokens: 100,
        system: 'SYS',
        messages: [{ role: 'user', content: 'q' }],
      },
    );
    expect(Anthropic).toHaveBeenCalledWith({
      apiKey: 'sk-test',
      maxRetries: 0,
      timeout: 240_000,
    });
    expect(res).toEqual({
      text: 'hello',
      model: 'claude-sonnet-4-6',
      usage: { input_tokens: 1, output_tokens: 2 },
      stopReason: undefined,
    });
  });

  it('system 未指定なら system を渡さない', async () => {
    const t = new AnthropicTransport('sk-test');
    await t.run({
      model: 'm',
      maxTokens: 10,
      messages: [{ role: 'user', content: 'q' }],
    });
    expect('system' in mockCreate.mock.calls[0][0]).toBe(false);
  });
});

describe('AnthropicTransport のモデル別の呼び方', () => {
  const req = {
    maxTokens: 4096,
    messages: [{ role: 'user' as const, content: 'q' }],
  };
  const answer = (over: Record<string, unknown> = {}) => ({
    model: 'claude-opus-5-6',
    content: [
      { type: 'thinking', thinking: '' },
      { type: 'text', text: '{}' },
    ],
    usage: { input_tokens: 1, output_tokens: 2 },
    stop_reason: 'end_turn',
    ...over,
  });
  beforeEach(() => {
    mockCreate.mockReset().mockResolvedValue(answer({ model: 'claude-haiku-5-5' }));
    mockBetaCreate.mockReset().mockResolvedValue(answer());
  });

  it('思考する世代には、思考の分だけ上限を上乗せし effort を明示する', async () => {
    const res = await new AnthropicTransport('k').run({ ...req, model: 'claude-haiku-5-5' });
    expect(mockCreate.mock.calls[0][0]).toMatchObject({
      model: 'claude-haiku-5-5',
      max_tokens: 4096 + 8192,
      output_config: { effort: 'medium' },
    });
    expect(res.text).toBe('{}');
  });

  it('断られたとき API 側で別モデルに引き継ぐ指定を、対応モデルにだけ付ける', async () => {
    await new AnthropicTransport('k').run({ ...req, model: 'claude-opus-5-6' });
    expect(mockCreate).not.toHaveBeenCalled();
    expect(mockBetaCreate.mock.calls[0][0]).toMatchObject({
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
    });
  });

  it('別モデルが引き継いで答えたら、そのモデル名で返す（使用量の単価が変わるため）', async () => {
    mockBetaCreate.mockResolvedValue(answer({ model: 'claude-opus-4-8' }));
    const res = await new AnthropicTransport('k').run({ ...req, model: 'claude-opus-5-6' });
    expect(res.model).toBe('claude-opus-4-8');
  });

  it('日付つきの同じモデル名が返っても、指定したモデル名のまま記録する', async () => {
    mockCreate.mockResolvedValue(answer({ model: 'claude-haiku-4-5-20251001' }));
    const res = await new AnthropicTransport('k').run({ ...req, model: 'claude-haiku-4-5' });
    expect(res.model).toBe('claude-haiku-4-5');
  });

  it.each([
    [401, /APIキーが無効/, 422],
    [404, /モデル「claude-haiku-5-5」を利用できません.*プロンプト設定/, 422],
    [400, /credit balance is too low/, 422],
    [429, /利用上限/, 503],
    [529, /混み合って/, 503],
  ])('API エラー %i は理由の分かる文に置き換える', async (status, message, http) => {
    mockCreate.mockRejectedValue(
      Object.assign(new Error('raw'), {
        status,
        error: { error: { message: 'Your credit balance is too low' } },
      }),
    );
    const failure = await new AnthropicTransport('k')
      .run({ ...req, model: 'claude-haiku-5-5' })
      .catch((e) => e);
    expect(failure).toBeInstanceOf(LlmRequestError);
    expect(failure.message).toMatch(message);
    expect(failure.getStatus()).toBe(http);
  });

  it('一覧に無いモデルには追加パラメータを付けない', async () => {
    await new AnthropicTransport('k').run({ ...req, model: 'claude-custom' });
    expect(Object.keys(mockCreate.mock.calls[0][0]).sort()).toEqual([
      'max_tokens',
      'messages',
      'model',
    ]);
  });
});
