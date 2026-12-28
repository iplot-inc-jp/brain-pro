import { ClaudeService } from './claude.service';
import { defaultModelFor, getPromptDefinition } from '../prompts/prompt-registry';

const mockCreate = jest.fn();
jest.mock('@anthropic-ai/sdk', () => ({
  __esModule: true,
  // 新しい世代のモデルは beta の入口（断られたときの引き継ぎつき）を使う
  default: jest.fn().mockImplementation(() => ({ messages: { create: mockCreate }, beta: { messages: { create: mockCreate } } })),
}));

const usageRecorder = { record: jest.fn(async () => {}) } as any;

// DBを使わずレジストリ既定値を返すPromptServiceスタブ
const promptStub = {
  resolve: jest.fn(async (key: string) => {
    const def = getPromptDefinition(key);
    if (!def) throw new Error(`unknown prompt key: ${key}`);
    return {
      model: defaultModelFor(def),
      systemPrompt: def.defaultSystemPrompt,
      promptVersionId: null,
    };
  }),
} as any;

const VALID_JSON = '{"requirements":[]}';

describe('ClaudeService runLlm（parseRequirements 経由）', () => {
  const fetchMock = jest.fn();
  beforeEach(() => {
    jest.clearAllMocks();
    (global as any).fetch = fetchMock;
    mockCreate.mockResolvedValue({
      content: [{ type: 'text', text: VALID_JSON }],
      usage: { input_tokens: 1, output_tokens: 2 },
    });
  });

  it('依頼は Anthropic へだけ送り、以前の中継先の設定が環境変数に残っていても使わない', async () => {
    process.env.IPRO_BOT_URL = 'https://relay.example.com';
    process.env.IPRO_BOT_API_TOKEN = 'dummy';
    try {
      const svc = new ClaudeService(usageRecorder, promptStub);
      await svc.parseRequirements('text', 'sk-key', { projectId: 'p1', area: 'REQUIREMENT' });
      expect(mockCreate).toHaveBeenCalledTimes(1);
      expect(fetchMock).not.toHaveBeenCalled();
    } finally {
      delete process.env.IPRO_BOT_URL;
      delete process.env.IPRO_BOT_API_TOKEN;
    }
  });

  it.each([
    ['refusal', /回答を控えました.*プロンプト設定/],
    ['max_tokens', /途中で切れました/],
  ])('%s で終わった応答は、使用量を記録したうえで理由つきで失敗する', async (stop_reason, message) => {
    mockCreate.mockResolvedValue({
      content: [{ type: 'text', text: '{"requirements":[' }],
      usage: { input_tokens: 1, output_tokens: 2 },
      stop_reason,
    });
    const svc = new ClaudeService(usageRecorder, promptStub);
    await expect(
      svc.parseRequirements('text', 'sk-key', { projectId: 'p1', area: 'REQUIREMENT' }),
    ).rejects.toThrow(message);
    expect(usageRecorder.record).toHaveBeenCalledTimes(1);
  });
});
