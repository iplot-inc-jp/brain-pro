import { BadRequestException } from '@nestjs/common';
import { getPromptDefinition, PROMPT_DEFINITIONS } from './prompt-registry';
import { PromptStandardService } from './prompt-standard.service';

const rag = getPromptDefinition('rag')!;

function setup() {
  const rows: any[] = [];
  const match = (row: any, where: any) =>
    Object.entries(where).every(([k, v]) => v === undefined || row[k] === v);
  const orgPromptStandard = {
    findMany: jest.fn(async ({ where }: any) => rows.filter((r) => match(r, where)).sort((a, b) => b.version - a.version)),
    findFirst: jest.fn(async ({ where }: any) => rows.filter((r) => match(r, where)).sort((a, b) => b.version - a.version)[0] ?? null),
    updateMany: jest.fn(async ({ where, data }: any) => rows.filter((r) => match(r, where)).forEach((r) => Object.assign(r, data))),
    create: jest.fn(async ({ data }: any) => {
      const row = { id: `s${rows.length + 1}`, createdAt: new Date('2026-12-01'), ...data };
      rows.push(row);
      return row;
    }),
  };
  const projects = [
    { projectId: 'p1', key: 'rag', model: 'claude-haiku-5-5', systemPrompt: '独自', followsStandard: false, isActive: true, project: { id: 'p1', name: '受注' } },
    { projectId: 'p2', key: 'rag', model: 'x', systemPrompt: '標準', followsStandard: true, isActive: true, project: { id: 'p2', name: '在庫' } },
  ];
  const prisma: any = {
    orgPromptStandard,
    promptVersion: { findMany: jest.fn(async ({ where }: any) => projects.filter((p) => !where.key || p.key === where.key)) },
    llmUsageLog: { groupBy: jest.fn(async () => []) },
    $transaction: async (fn: any) => fn({ orgPromptStandard }),
  };
  return { service: new PromptStandardService(prisma), rows };
}

describe('PromptStandardService（会社の標準）', () => {
  it('まだ決めていないときは、はじめの設定を全部の AI について返す。独自に変えているプロジェクトも分かる', async () => {
    const { service } = setup();
    const { prompts, allowedModels } = await service.list('o1');
    expect(prompts).toHaveLength(PROMPT_DEFINITIONS.length);
    expect(prompts.find((p) => p.key === 'rag')).toMatchObject({
      model: rag.fallbackModel, version: null, customized: false, customProjects: [{ id: 'p1', name: '受注' }],
    });
    expect(allowedModels).toContain('claude-opus-5-6');
  });

  it('変えるたびに新しい版になり、前の版は残る。はじめの設定にも戻せる', async () => {
    const { service, rows } = setup();
    await service.update('o1', 'rag', { model: 'claude-sonnet-5-6', note: '費用を下げる' }, 'u1');
    await service.update('o1', 'rag', { systemPrompt: '会社の書き方' }, 'u1');
    await service.reset('o1', 'rag', 'u1');
    expect(rows.map((r) => [r.version, r.model, r.isActive])).toEqual([
      [1, 'claude-sonnet-5-6', false],
      [2, 'claude-sonnet-5-6', false],
      [3, rag.fallbackModel, true],
    ]);
    expect(rows[0]).toMatchObject({ note: '費用を下げる', systemPrompt: rag.defaultSystemPrompt, createdById: 'u1' });
    const settings = await service.getSettings('o1', 'rag');
    expect(settings.history.map((h: any) => h.version)).toEqual([3, 2, 1]);
    expect(settings.active).toMatchObject({ version: 3 });
  });

  it('はじめの設定のまま保存しても、版は増えない', async () => {
    const { service, rows } = setup();
    await expect(service.reset('o1', 'rag', 'u1')).resolves.toMatchObject({ version: 0, model: rag.fallbackModel });
    expect(rows).toEqual([]);
  });

  it('選べないモデルと、空の本文は断る', async () => {
    const { service } = setup();
    await expect(service.update('o1', 'rag', { model: 'gpt-x' }, 'u1')).rejects.toThrow(BadRequestException);
    await expect(service.update('o1', 'rag', { systemPrompt: '  ' }, 'u1')).rejects.toThrow(BadRequestException);
  });
});
