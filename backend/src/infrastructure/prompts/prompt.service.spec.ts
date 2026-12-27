import { ConflictException, NotFoundException } from '@nestjs/common';
import {
  getPromptDefinition,
  PROMPT_DEFINITIONS,
  renderPromptTemplate,
} from './prompt-registry';
import { PromptService } from './prompt.service';

const ragDefaults = getPromptDefinition('rag')!;

type Row = {
  id: string;
  projectId: string;
  key: string;
  version: number;
  model: string;
  systemPrompt: string;
  isActive: boolean;
  createdById: string | null;
  createdAt: Date;
  followsStandard?: boolean | null;
};

type Standard = { key: string; version: number; model: string; systemPrompt: string };

function makePrisma(initial: Row[] = [], knowledgeModel: string | null = null) {
  /** 会社の標準（いま有効なもの） */
  const standards: Standard[] = [];
  const usage: any[] = [];
  const knowledge = { projectId: 'p1', defaultModel: knowledgeModel };
  const projectKnowledgeSettings = {
    findUnique: jest.fn(async ({ where }: any) =>
      where.projectId === 'p1' ? { ...knowledge } : null),
    updateMany: jest.fn(async ({ where, data }: any) => {
      if (where.projectId !== 'p1' || knowledge.defaultModel !== where.defaultModel) {
        return { count: 0 };
      }
      Object.assign(knowledge, data);
      return { count: 1 };
    }),
  };
  const rows = initial.map((row) => ({ ...row }));
  const promptVersion = {
    findFirst: jest.fn(async ({ where, orderBy }: any) => {
      const found = rows
        .filter((row) => row.projectId === where.projectId)
        .filter((row) => where.key === undefined || row.key === where.key)
        .filter((row) => where.isActive === undefined || row.isActive === where.isActive)
        .sort((a, b) => orderBy?.version === 'desc' ? b.version - a.version : 0);
      return found[0] ?? null;
    }),
    findMany: jest.fn(async ({ where }: any) => rows
      .filter((row) => row.projectId === where.projectId)
      .filter((row) => where.key === undefined || row.key === where.key)
      .filter((row) => where.isActive === undefined || row.isActive === where.isActive)
      .sort((a, b) => b.version - a.version)),
    updateMany: jest.fn(async ({ where, data }: any) => {
      let count = 0;
      for (const row of rows) {
        if (
          row.projectId === where.projectId &&
          row.key === where.key &&
          row.isActive === where.isActive
        ) {
          Object.assign(row, data);
          count += 1;
        }
      }
      return { count };
    }),
    create: jest.fn(async ({ data }: any) => {
      const row = {
        id: `pv-${data.key}-${data.version}`,
        createdAt: new Date(`2026-07-${String(data.version).padStart(2, '0')}T00:00:00Z`),
        ...data,
      } as Row;
      rows.push(row);
      return row;
    }),
  };
  const prisma: any = {
    orgPromptStandard: {
      findMany: jest.fn(async ({ where }: any) =>
        standards.filter((s) => where.key === undefined || s.key === where.key)),
    },
    llmUsageLog: { groupBy: jest.fn(async () => usage) },
    promptVersion,
    projectKnowledgeSettings,
    $transaction: jest.fn(async (callback: any) =>
      callback({ promptVersion, projectKnowledgeSettings })),
  };
  return { prisma, rows, promptVersion, knowledge, standards, usage };
}

describe('PromptService', () => {
  it('未設定ならレジストリの既定値をv1として一度だけ作成する', async () => {
    const db = makePrisma();
    const service = new PromptService(db.prisma);

    const first = await service.getActive('p1', 'rag', 'u1');
    const second = await service.getActive('p1', 'rag', 'u1');

    expect(first).toMatchObject({
      projectId: 'p1', key: 'rag', version: 1, model: ragDefaults.fallbackModel,
      systemPrompt: ragDefaults.defaultSystemPrompt, isActive: true, createdById: 'u1',
    });
    expect(second.id).toBe(first.id);
    expect(db.promptVersion.create).toHaveBeenCalledTimes(1);
  });

  it('はじめの設定のモデルが新しくなったら、前のはじめの設定のまま使っていたプロジェクトも新しいモデルに移る', async () => {
    const db = makePrisma();
    const service = new PromptService(db.prisma);
    // 標準に合わせているかを記録していなかった頃の版（followsStandard が無い）
    db.rows.push({
      id: 'old', projectId: 'p1', key: 'rag', version: 1, isActive: true, createdById: null, createdAt: new Date('2026-07-01T00:00:00Z'),
      model: 'claude-sonnet-4-6', systemPrompt: ragDefaults.defaultSystemPrompt,
    });

    await expect(service.resolve('rag', 'p1')).resolves.toMatchObject({ model: 'claude-opus-5-6' });
    expect(db.rows.find((row) => row.isActive)).toMatchObject({ version: 2, followsStandard: true });
  });

  it('人が選んだモデルや、直した文は、はじめの設定が新しくなっても変えない', async () => {
    const db = makePrisma();
    const service = new PromptService(db.prisma);
    const base = { projectId: 'p1', version: 1, isActive: true, createdById: null, createdAt: new Date('2026-07-01T00:00:00Z') };
    db.rows.push(
      { ...base, id: 'picked', key: 'rag', model: 'claude-haiku-4-5', systemPrompt: ragDefaults.defaultSystemPrompt },
      { ...base, id: 'edited', key: 'kpi-generate', model: 'claude-sonnet-4-6', systemPrompt: '直した文' },
      { ...base, id: 'chosen', projectId: 'p2', key: 'rag', followsStandard: false, model: 'claude-sonnet-4-6', systemPrompt: ragDefaults.defaultSystemPrompt },
    );

    await expect(service.resolve('rag', 'p1')).resolves.toMatchObject({ model: 'claude-haiku-4-5' });
    await expect(service.resolve('kpi-generate', 'p1')).resolves.toMatchObject({ model: 'claude-sonnet-4-6', systemPrompt: '直した文' });
    await expect(service.resolve('rag', 'p2')).resolves.toMatchObject({ model: 'claude-sonnet-4-6' });
  });

  it('版はキーごとに独立して管理する', async () => {
    const db = makePrisma();
    const service = new PromptService(db.prisma);

    await service.getActive('p1', 'rag', 'u1');
    await service.getActive('p1', 'kpi-generate', 'u1');
    await service.update('p1', 'kpi-generate', {
      model: 'claude-haiku-4-5', systemPrompt: 'KPI用の変更版',
    }, 'u1');

    const rag = await service.getActive('p1', 'rag', 'u1');
    const kpi = await service.getActive('p1', 'kpi-generate', 'u1');
    expect(rag).toMatchObject({ key: 'rag', version: 1, isActive: true });
    expect(kpi).toMatchObject({ key: 'kpi-generate', version: 2, model: 'claude-haiku-4-5' });
  });

  it('更新時は旧版を残し、新しい版だけを有効にする', async () => {
    const db = makePrisma();
    const service = new PromptService(db.prisma);
    await service.getActive('p1', 'rag', 'u1');

    const updated = await service.update('p1', 'rag', {
      model: 'claude-haiku-4-5',
      systemPrompt: '検索用に事実だけを短くまとめてください。',
    }, 'u2');

    expect(updated).toMatchObject({ version: 2, model: 'claude-haiku-4-5', isActive: true });
    expect(db.rows).toHaveLength(2);
    expect(db.rows.find((row) => row.version === 1)?.isActive).toBe(false);
    expect(db.prisma.$transaction).toHaveBeenCalled();
  });

  it('履歴を新しい版から返し、リセットも新しい版にする', async () => {
    const db = makePrisma();
    const service = new PromptService(db.prisma);
    await service.getActive('p1', 'rag', 'u1');
    await service.update('p1', 'rag', {
      model: 'claude-haiku-4-5', systemPrompt: '変更版プロンプト',
    }, 'u1');
    const reset = await service.reset('p1', 'rag', 'u2');
    const settings = await service.getSettings('p1', 'rag', 'u2');

    expect(reset).toMatchObject({
      version: 3, model: ragDefaults.fallbackModel,
      systemPrompt: ragDefaults.defaultSystemPrompt,
    });
    expect(settings.history.map((row: Row) => row.version)).toEqual([3, 2, 1]);
    expect(settings.active.version).toBe(3);
    expect(settings.definition.key).toBe('rag');
    expect(db.promptVersion.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        include: { createdBy: { select: { id: true, name: true, email: true } } },
      }),
    );
  });

  it('一覧は全定義を返し、有効版があればそのモデルを反映する', async () => {
    const db = makePrisma();
    const service = new PromptService(db.prisma);
    await service.update('p1', 'rag', {
      model: 'claude-haiku-4-5', systemPrompt: '変更版プロンプト',
    }, 'u1');

    const result = await service.list('p1');
    expect(result.prompts).toHaveLength(PROMPT_DEFINITIONS.length);
    const rag = result.prompts.find((p: any) => p.key === 'rag');
    expect(rag).toMatchObject({ model: 'claude-haiku-4-5', customized: true });
    const kpi = result.prompts.find((p: any) => p.key === 'kpi-generate');
    expect(kpi).toMatchObject({ version: null, customized: false });
  });

  it('resolveはprojectId無しならDBに触れず既定値を返す', async () => {
    const db = makePrisma();
    const service = new PromptService(db.prisma);

    const resolved = await service.resolve('rag');

    expect(resolved).toEqual({
      model: ragDefaults.fallbackModel,
      systemPrompt: ragDefaults.defaultSystemPrompt,
      promptVersionId: null,
    });
    expect(db.promptVersion.findFirst).not.toHaveBeenCalled();
  });

  it('resolveはprojectIdがあればアクティブ版と版IDを返す', async () => {
    const db = makePrisma();
    const service = new PromptService(db.prisma);
    await service.update('p1', 'rag', {
      model: 'claude-haiku-4-5', systemPrompt: '変更版プロンプト',
    }, 'u1');

    const resolved = await service.resolve('rag', 'p1', 'u1');
    expect(resolved).toMatchObject({
      model: 'claude-haiku-4-5',
      systemPrompt: '変更版プロンプト',
      promptVersionId: 'pv-rag-1',
    });
  });

  it('モデルだけを変えたときは、いまの本文を引き継いだ新しい版にする', async () => {
    const db = makePrisma();
    const service = new PromptService(db.prisma);
    await service.update('p1', 'rag', {
      model: 'claude-haiku-4-5', systemPrompt: '変更版プロンプト',
    }, 'u1');

    const updated = await service.update('p1', 'rag', { model: 'claude-opus-5-6' }, 'u1');

    expect(updated).toMatchObject({
      version: 2, model: 'claude-opus-5-6', systemPrompt: '変更版プロンプト',
    });
  });

  describe('会社の標準', () => {
    const company = { key: 'rag', version: 4, model: 'claude-opus-5-6', systemPrompt: '会社で決めた書き方' };

    it('標準のままのプロジェクトは、会社の標準が変わると次の実行から新しい版で追いかける', async () => {
      const db = makePrisma();
      const service = new PromptService(db.prisma);
      await service.getActive('p1', 'rag', 'u1');
      db.standards.push(company);

      await expect(service.resolve('rag', 'p1')).resolves.toMatchObject({
        model: 'claude-opus-5-6', systemPrompt: '会社で決めた書き方', promptVersionId: 'pv-rag-2',
      });
      await service.resolve('rag', 'p1');
      expect(db.rows.map((r) => [r.version, r.isActive])).toEqual([[1, false], [2, true]]);
    });

    it('プロジェクトで変えたものは、会社の標準が変わってもそのまま。標準に戻すと、会社の標準になる', async () => {
      const db = makePrisma();
      const service = new PromptService(db.prisma);
      await service.update('p1', 'rag', { model: 'claude-haiku-5-5' }, 'u1');
      db.standards.push(company);

      await expect(service.resolve('rag', 'p1')).resolves.toMatchObject({ model: 'claude-haiku-5-5' });
      expect((await service.list('p1')).prompts.find((p) => p.key === 'rag')).toMatchObject({
        model: 'claude-haiku-5-5', customized: true, standard: { model: 'claude-opus-5-6', version: 4 },
      });

      await service.reset('p1', 'rag', 'u1');
      await expect(service.resolve('rag', 'p1')).resolves.toMatchObject({ model: 'claude-opus-5-6' });
      expect((await service.list('p1')).prompts.find((p) => p.key === 'rag')).toMatchObject({ customized: false });
    });

    it('まだ使っていない AI も、一覧には会社の標準のモデルが出る', async () => {
      const db = makePrisma();
      db.standards.push(company);
      expect((await new PromptService(db.prisma).list('p1')).prompts.find((p) => p.key === 'rag')).toMatchObject({
        model: 'claude-opus-5-6', version: null, customized: false,
      });
    });

    it('標準と同じ内容に戻したものは「独自」ではなくなり、また標準について行く', async () => {
      const db = makePrisma();
      const service = new PromptService(db.prisma);
      await service.update('p1', 'rag', { model: 'claude-haiku-5-5' }, 'u1');
      await service.update('p1', 'rag', { model: ragDefaults.fallbackModel }, 'u1');
      expect((await service.list('p1')).prompts.find((p) => p.key === 'rag')).toMatchObject({ customized: false });
      db.standards.push(company);
      await expect(service.resolve('rag', 'p1')).resolves.toMatchObject({ model: 'claude-opus-5-6' });
    });
  });

  it('変えた理由を版に残し、版ごとに使った回数と概算費用を返す', async () => {
    const db = makePrisma();
    const service = new PromptService(db.prisma);
    await service.getActive('p1', 'rag', 'u1');
    await service.update('p1', 'rag', { model: 'claude-haiku-4-5', note: ' 速さを優先 ' }, 'u1');
    db.usage.push({
      promptVersionId: 'pv-rag-1', model: 'claude-haiku-4-5', _count: { _all: 3 },
      _sum: { inputTokens: 1_000_000, outputTokens: 200_000, cacheReadInputTokens: null, cacheCreationInputTokens: null },
    });
    const { history } = await service.getSettings('p1', 'rag', 'u1');
    expect(history.map((row: any) => [row.version, row.note ?? null, row.usage])).toEqual([
      [2, '速さを優先', { calls: 0, costUsd: 0 }],
      [1, null, { calls: 3, costUsd: 2 }],
    ]);
    expect((await service.list('p1', true)).prompts.find((p) => p.key === 'rag')?.usage).toEqual({ calls: 3, costUsd: 2 });
    // 各画面のモデル選びからも呼ばれるので、頼まれたときだけ集計する
    expect((await service.list('p1')).prompts.find((p) => p.key === 'rag')?.usage).toBeUndefined();
  });

  it('同じ内容の保存では版を増やさない', async () => {
    const db = makePrisma();
    const service = new PromptService(db.prisma);
    const first = await service.update('p1', 'rag', { model: 'claude-haiku-4-5' }, 'u1');
    const again = await service.update('p1', 'rag', { model: 'claude-haiku-4-5' }, 'u1');
    expect(again.id).toBe(first.id);
  });

  it.each(['claude-haiku-5-5', 'claude-sonnet-5-6', 'claude-opus-5-6', 'claude-fable-5-2'])(
    '現行モデル %s を選べる',
    async (model) => {
      const service = new PromptService(makePrisma().prisma);
      await expect(service.update('p1', 'rag', { model }, 'u1')).resolves.toMatchObject({ model });
    },
  );

  describe('ナレッジ設定の「既定モデル」からの引き継ぎ', () => {
    it('抽出・全文転記の両方のモデルへ移し、以後はプロンプト設定だけを見る', async () => {
      const db = makePrisma([], 'claude-opus-4-8');
      const service = new PromptService(db.prisma);

      await expect(service.resolve('knowledge-extract', 'p1')).resolves.toMatchObject({
        model: 'claude-opus-4-8',
      });
      await expect(service.resolve('page-transcribe', 'p1')).resolves.toMatchObject({
        model: 'claude-opus-4-8',
      });
      expect(db.knowledge.defaultModel).toBeNull();

      await service.update('p1', 'knowledge-extract', { model: 'claude-haiku-5-5' }, 'u1');
      await expect(service.resolve('knowledge-extract', 'p1')).resolves.toMatchObject({
        model: 'claude-haiku-5-5',
      });
      await expect(service.resolve('page-transcribe', 'p1')).resolves.toMatchObject({
        model: 'claude-opus-4-8',
      });
    });

    it('一覧にも引き継いだモデルを出し、変更済みの本文は残す', async () => {
      const db = makePrisma();
      const service = new PromptService(db.prisma);
      await service.update('p1', 'knowledge-extract', { systemPrompt: '独自の抽出指示' }, 'u1');
      db.knowledge.defaultModel = 'claude-opus-4-8';

      const { prompts } = await service.list('p1');
      expect(prompts.find((p) => p.key === 'knowledge-extract')?.model).toBe('claude-opus-4-8');
      await expect(service.resolve('knowledge-extract', 'p1')).resolves.toMatchObject({
        systemPrompt: '独自の抽出指示',
      });
    });

    it('ナレッジ以外の機能では参照しない', async () => {
      const db = makePrisma([], 'claude-opus-4-8');
      const service = new PromptService(db.prisma);
      await service.resolve('rag', 'p1');
      expect(db.knowledge.defaultModel).toBe('claude-opus-4-8');
    });
  });

  it('未知のキーは404にする', async () => {
    const db = makePrisma();
    const service = new PromptService(db.prisma);
    await expect(service.resolve('no-such-key', 'p1')).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it.each([
    ['未許可モデル', { model: 'unknown', systemPrompt: '有効な本文' }, 'モデル'],
    ['空プロンプト', { model: 'claude-sonnet-4-6', systemPrompt: '   ' }, '空'],
    ['長すぎるプロンプト', { model: 'claude-sonnet-4-6', systemPrompt: 'x'.repeat(20_001) }, '20000'],
  ])('%sをDBへ保存しない', async (_caseName, input, message) => {
    const db = makePrisma();
    const service = new PromptService(db.prisma);
    await expect(service.update('p1', 'rag', input, 'u1')).rejects.toThrow(message);
    expect(db.prisma.$transaction).not.toHaveBeenCalled();
  });

  it('同時更新の版番号競合を409へ変換する', async () => {
    const db = makePrisma();
    db.promptVersion.findFirst.mockResolvedValueOnce({
      id: 'pv1', projectId: 'p1', key: 'rag', version: 1,
      model: ragDefaults.fallbackModel,
      systemPrompt: ragDefaults.defaultSystemPrompt, isActive: true,
      createdById: 'u1', createdAt: new Date('2026-07-01T00:00:00Z'),
    });
    db.promptVersion.create.mockRejectedValueOnce({ code: 'P2002' });
    const service = new PromptService(db.prisma);

    await expect(service.update('p1', 'rag', {
      model: ragDefaults.fallbackModel, systemPrompt: '競合する更新',
    }, 'u1')).rejects.toBeInstanceOf(ConflictException);
  });
});

describe('renderPromptTemplate', () => {
  it('{{変数}}を置換し、未定義の変数はそのまま残す', () => {
    const rendered = renderPromptTemplate(
      'kind は "{{expectedKind}}"（{{ expectedKindLabel }}）。{{unknown}} も維持。',
      { expectedKind: 'ACTION', expectedKindLabel: '打ち手' },
    );
    expect(rendered).toBe('kind は "ACTION"（打ち手）。{{unknown}} も維持。');
  });

  it('定義済みプロンプトの変数はすべて既定テンプレートに現れる', () => {
    for (const def of PROMPT_DEFINITIONS) {
      for (const variable of def.variables ?? []) {
        expect(def.defaultSystemPrompt).toContain(`{{${variable.name}}}`);
      }
    }
  });
});
