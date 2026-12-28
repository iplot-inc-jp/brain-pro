import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { CLAUDE_MODELS } from './llm-models';
import { AnthropicTransport } from './llm-transport';

/** SDK を差し替えずに、送る直前の SDK 自身の検査まで通す（検査に落ちると、AI に届く前に失敗する）。 */
describe('AnthropicTransport（本物の SDK）', () => {
  const before = process.env.ANTHROPIC_BASE_URL;
  const received: { model: string; max_tokens: number }[] = [];
  let server: Server;

  beforeAll(async () => {
    server = createServer((req, res) => {
      let body = '';
      req.on('data', (chunk) => (body += chunk));
      req.on('end', () => {
        const { model, max_tokens } = JSON.parse(body);
        received.push({ model, max_tokens });
        res.setHeader('content-type', 'application/json');
        res.end(JSON.stringify({
          id: 'msg_1', type: 'message', role: 'assistant', model, stop_reason: 'end_turn',
          usage: { input_tokens: 1, output_tokens: 1 }, content: [{ type: 'text', text: 'はい' }],
        }));
      });
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    process.env.ANTHROPIC_BASE_URL = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(async () => {
    if (before === undefined) delete process.env.ANTHROPIC_BASE_URL;
    else process.env.ANTHROPIC_BASE_URL = before;
    await new Promise((resolve) => server.close(resolve));
  });

  it.each(CLAUDE_MODELS.map((m) => m.id))('長い回答の上限（16000）でも送れる: %s', async (model) => {
    const run = await new AnthropicTransport('test-key').run({ taskType: 'OTHER', model, maxTokens: 16000, messages: [{ role: 'user', content: 'x' }] });
    expect(run.text).toBe('はい');
    expect(received.at(-1)?.model).toBe(model);
  });
});
