import { ClaudeService } from './claude.service';
import { defaultModelFor, getPromptDefinition } from '../prompts/prompt-registry';

function makeService() {
  const usageRecorder = { record: jest.fn(async () => undefined) };
  // DBを使わずレジストリ既定値を返すPromptServiceスタブ
  const prompts = {
    resolve: jest.fn(async (key: string) => {
      const def = getPromptDefinition(key);
      if (!def) throw new Error(`unknown prompt key: ${key}`);
      return {
        model: defaultModelFor(def),
        systemPrompt: def.defaultSystemPrompt,
        promptVersionId: null,
      };
    }),
  };
  const service = new ClaudeService(
    usageRecorder as never,
    prompts as never,
  );
  return { service, usageRecorder };
}

describe('ClaudeService page extraction', () => {
  it('heartbeats before and after a text-only page LLM call', async () => {
    const { service } = makeService();
    jest.spyOn(service as never, 'runLlm' as never).mockResolvedValueOnce({
      text: JSON.stringify({ summary: 's', tags: [], entities: [], relations: [] }),
      model: 'm',
      usage: null,
    } as never);
    const heartbeat = jest.fn(async () => undefined);

    await service.extractPageKnowledge(
      { filename: 'slide.pptx', text: 'text only' },
      'sk',
      'm',
      undefined,
      heartbeat,
    );

    expect(heartbeat).toHaveBeenCalledTimes(2);
  });

  it('stops before the next paid continuation when heartbeat reports lease loss', async () => {
    const { service } = makeService();
    const runLlm = jest.spyOn(service as never, 'runLlm' as never)
      .mockResolvedValueOnce({
        text: 'partial',
        model: 'm',
        usage: null,
        stopReason: 'max_tokens',
      } as never);
    const heartbeat = jest.fn()
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new Error('lease lost'));

    await expect(service.extractPageKnowledge(
      { filename: 'a.pdf', pdfBase64: 'AAAA' },
      'sk',
      'm',
      undefined,
      heartbeat,
    )).rejects.toThrow('lease lost');
    expect(runLlm).toHaveBeenCalledTimes(1);
  });

  it('continues dense visual transcription and extracts metadata from bounded text chunks', async () => {
    const { service, usageRecorder } = makeService();
    const dense = '資料'.repeat(25_000);
    const runLlm = jest
      .spyOn(
        service as unknown as {
          runLlm(input: unknown): Promise<{
            text: string;
            model: string;
            usage: null;
            stopReason?: string;
          }>;
        },
        'runLlm',
      )
      .mockResolvedValueOnce({
        text: dense,
        model: 'm',
        usage: null,
        stopReason: 'max_tokens',
      })
      .mockResolvedValueOnce({
        text: '終端[[PAGE_COMPLETE]]',
        model: 'm',
        usage: null,
        stopReason: 'end_turn',
      })
      .mockResolvedValueOnce({
        text: JSON.stringify({
          summary: '要約1',
          tags: ['共通', 'A'],
          entities: [{ label: '会社', kind: 'ORG' }],
          relations: [],
        }),
        model: 'm',
        usage: null,
      })
      .mockResolvedValueOnce({
        text: JSON.stringify({
          summary: '要約2',
          tags: ['共通', 'B'],
          entities: [{ label: '会社', kind: 'ORG' }],
          relations: [{ from: 'A', to: 'B', label: '関連' }],
        }),
        model: 'm',
        usage: null,
      });

    const result = await service.extractPageKnowledge(
      {
        filename: 'deck.pptx#slide=1',
        text: 'SOURCE TEXT',
        images: [{ base64: 'AAAA', mimeType: 'image/png' }],
      },
      'sk-test',
      'm',
      { projectId: 'p1', area: 'KNOWLEDGE_EXTRACTION' },
    );

    expect(result.fullText).toBe(`SOURCE TEXT\n\n${dense}終端`);
    expect(result.fullText.length).toBeGreaterThan(40_000);
    expect(result.summary).toBe('要約1\n要約2');
    expect(result.tags).toEqual(['共通', 'A', 'B']);
    expect(result.entities).toEqual([{ label: '会社', kind: 'ORG' }]);
    expect(result.relations).toEqual([{ from: 'A', to: 'B', label: '関連' }]);
    expect(runLlm).toHaveBeenCalledTimes(4);
    expect(usageRecorder.record).toHaveBeenCalledTimes(4);
    expect(runLlm.mock.calls[0][0]).toEqual(
      expect.objectContaining({ maxTokens: 8192 }),
    );
    expect(runLlm.mock.calls.slice(2)).toEqual(
      expect.arrayContaining([
        [expect.objectContaining({ maxTokens: 4096 })],
      ]),
    );
  });

  it('removes a repeated continuation prefix without losing new text', () => {
    const { service } = makeService();
    const stitch = service as unknown as {
      appendContinuation(current: string, next: string): string;
    };
    const overlap = '重複境界'.repeat(10);

    expect(
      stitch.appendContinuation(`前半${overlap}`, `${overlap}後半`),
    ).toBe(`前半${overlap}後半`);
  });

  it('fails explicitly instead of storing a truncated visual transcript', async () => {
    const { service } = makeService();
    jest
      .spyOn(service as never, 'runLlm' as never)
      .mockResolvedValueOnce({
        text: '途中まで',
        model: 'm',
        usage: null,
        stopReason: 'end_turn',
      } as never);

    await expect(
      service.extractPageKnowledge(
        { filename: 'a.pdf', pdfBase64: 'AAAA' },
        'sk-test',
        'm',
      ),
    ).rejects.toThrow('完了マーカーなし');
  });

  it('processes 25 metadata chunks with bounded concurrency and stable ordering', async () => {
    const { service } = makeService();
    const visualText = 'x'.repeat(999_999);
    let calls = 0;
    let active = 0;
    let maxActive = 0;
    jest
      .spyOn(service as never, 'runLlm' as never)
      .mockImplementation((async () => {
        calls += 1;
        active += 1;
        maxActive = Math.max(maxActive, active);
        await Promise.resolve();
        active -= 1;
        if (calls === 1) {
          return {
            text: `${visualText}[[PAGE_COMPLETE]]`,
            model: 'm',
            usage: null,
            stopReason: 'end_turn',
          };
        }
        const index = calls - 1;
        return {
          text: JSON.stringify({
            summary: `S${index}`,
            tags: [`T${index}`],
            entities: [],
            relations: [],
          }),
          model: 'm',
          usage: null,
        };
      }) as never);
    const heartbeat = jest.fn(async () => undefined);

    const result = await service.extractPageKnowledge(
      { filename: 'dense.pdf', pdfBase64: 'AAAA' },
      'sk-test',
      'm',
      undefined,
      heartbeat,
    );

    expect(calls).toBe(26);
    expect(maxActive).toBeLessThanOrEqual(2);
    expect(result.tags).toEqual(
      Array.from({ length: 25 }, (_, index) => `T${index + 1}`),
    );
    expect(heartbeat).toHaveBeenCalledTimes(52);
  });
});

describe('ClaudeService.fillRisks', () => {
  // 日本時間の 12/27 1:00
  beforeEach(() => jest.useFakeTimers({ now: new Date('2026-12-26T16:00:00Z') }));
  afterEach(() => jest.useRealTimers());

  const context = {
    evidence: [{ ref: 'E1', label: 'タスク', text: '移行' }],
    risks: ['R1 遅れる'],
    people: ['P1 田中'],
  };
  const reply = (text: string) => ({ text, model: 'm', usage: null }) as never;

  it('空欄のあるリスクと記録を渡し、返事をそのまま返す。形の違う返事は失敗にする', async () => {
    const { service } = makeService();
    const runLlm = jest
      .spyOn(service as never, 'runLlm' as never)
      .mockResolvedValueOnce(reply('{"risks":[{"risk":"R1"}]}'))
      .mockResolvedValueOnce(reply('{"x":1}'));
    await expect(service.fillRisks(context, 'sk')).resolves.toEqual([{ risk: 'R1' }]);
    const sent = runLlm.mock.calls[0][0] as unknown as { messages: { content: string }[] };
    for (const part of ['# 今日の日付\n2026-12-27', 'E1 [タスク] 移行', '- R1 遅れる', '- P1 田中']) expect(sent.messages[0].content).toContain(part);
    await expect(service.fillRisks(context, 'sk')).rejects.toThrow('解析に失敗');
  });
});

describe('ClaudeService.suggestRisks', () => {
  // 日本時間の 12/27 1:00
  beforeEach(() => jest.useFakeTimers({ now: new Date('2026-12-26T16:00:00Z') }));
  afterEach(() => jest.useRealTimers());

  const context = {
    evidence: [{ ref: 'E1', label: 'タスク', text: '移行（期限 2026-12-20・過ぎている）' }],
    known: ['# 登録済み・削除済みのリスク', 'K1 [対応中] 登録済みのこと'],
    categories: ['スケジュール'],
    people: ['P1 田中'],
    focus: '移行',
    count: 5,
  };
  const reply = (text: string) => ({ text, model: 'm', usage: null }) as never;

  it('番号付きの記録と登録済みのリスクを渡し、返事の候補をそのまま返す', async () => {
    const { service } = makeService();
    const runLlm = jest
      .spyOn(service as never, 'runLlm' as never)
      .mockResolvedValueOnce(reply('```json\n{"risks":[{"event":"x"}]}\n```'));
    await expect(service.suggestRisks(context, 'sk')).resolves.toEqual([{ event: 'x' }]);
    const sent = runLlm.mock.calls[0][0] as unknown as { system: string; messages: { content: string }[] };
    expect(sent.system).toContain('最大 5 件');
    for (const part of ['# 今日の日付\n2026-12-27', 'E1 [タスク] 移行', 'K1 [対応中] 登録済みのこと', '- スケジュール', '- P1 田中', '# 特に見てほしいこと\n移行']) {
      expect(sent.messages[0].content).toContain(part);
    }
  });

  it('0件は成功、形の違う返事は失敗にする', async () => {
    const { service } = makeService();
    jest
      .spyOn(service as never, 'runLlm' as never)
      .mockResolvedValueOnce(reply('{"risks":[]}'))
      .mockResolvedValueOnce(reply('{"items":[]}'));
    await expect(service.suggestRisks(context, 'sk')).resolves.toEqual([]);
    await expect(service.suggestRisks(context, 'sk')).rejects.toThrow('解析に失敗');
  });
});

describe('ClaudeService.suggestCharterRows', () => {
  const context = {
    target: '数値目標', columns: ['goal（目標）'], evidence: [{ ref: 'E1', label: '背景・目的', text: '転記ミスが月10件' }],
    rows: ['R1 目標: ミスを減らす / 目標値: （空欄）'], people: ['P1 田中'], known: ['K1 [2026-12-20に人が削除] 売上を増やす'], focus: '事務を中心に', count: 8,
  };
  const reply = (text: string) => ({ text, model: 'm', usage: null }) as never;

  it('対象の表・記録・登録済みの行・関係者を渡し、返事の候補をそのまま返す', async () => {
    const { service } = makeService();
    const runLlm = jest.spyOn(service as never, 'runLlm' as never).mockResolvedValueOnce(reply('{"items":[{"row":null}]}')).mockResolvedValueOnce(reply('{"rows":[]}'));
    await expect(service.suggestCharterRows(context, 'sk')).resolves.toEqual([{ row: null }]);
    const sent = runLlm.mock.calls[0][0] as unknown as { system: string; messages: { content: string }[] };
    expect(sent.system).toContain('新しい行は最大8件');
    for (const part of [
      '# 対象の表\n数値目標\n列: goal（目標）', '# 記録\nE1 [背景・目的] 転記ミスが月10件', '# 登録済みの行\nR1 目標', '# 関係者\nP1 田中', '# 重視してほしいこと\n事務を中心に', 'K1 [2026-12-20に人が削除]',
    ]) expect(sent.messages[0].content).toContain(part);
    await expect(service.suggestCharterRows(context, 'sk')).rejects.toThrow('解析に失敗');
  });
});

describe('ClaudeService.suggestMeetingTasks', () => {
  const context = {
    meeting: '連携の打合せ（2026-12-14）',
    records: ['E1 [議事録] 一覧を送る。'],
    schedule: ['T1 [未着手] 試験（日程なし）'],
    milestones: ['M1 要件の確定 2027-01-29'],
    meetings: [],
    deadlines: ['制約: 3月に試験を始める'],
    people: ['P1 田中'],
    daysOff: ['2027-01-11 成人の日'],
    focus: '年内は動けない',
    known: ['# 登録済み・削除済みのタスク', 'K1 [2026-12-20に人が削除] 紙の帳票'],
  };
  const reply = (text: string) => ({ text, model: 'm', usage: null }) as never;

  it('会議の記録・全体の日程・節目・休みを渡し、返事の案をそのまま返す', async () => {
    const { service } = makeService();
    const runLlm = jest.spyOn(service as never, 'runLlm' as never).mockResolvedValueOnce(reply('{"tasks":[{"title":"x"}]}'));
    await expect(service.suggestMeetingTasks(context, 'sk')).resolves.toEqual([{ title: 'x' }]);
    const sent = runLlm.mock.calls[0][0] as unknown as { system: string; messages: { content: string }[] };
    expect(sent.system).toContain('そのマイルストーンの日付から逆に数えて');
    for (const part of [
      '# 会議\n連携の打合せ（2026-12-14）', '# 会議の記録\nE1 [議事録]', '# いまの全体の日程\nT1', '# マイルストーン\nM1 要件の確定 2027-01-29',
      '# これからの会議と、会議の頻度\n（なし）', '# 休み（このほかに土曜と日曜）\n2027-01-11 成人の日', '# 日程で考えてほしいこと\n年内は動けない', 'K1 [2026-12-20に人が削除] 紙の帳票',
    ]) expect(sent.messages[0].content).toContain(part);
  });

  it('GAP から作るときは、GAP 用のプロンプトを使い、会議のことは書かない', async () => {
    const { service } = makeService();
    const runLlm = jest.spyOn(service as never, 'runLlm' as never).mockResolvedValueOnce(reply('{"tasks":[]}'));
    await service.suggestMeetingTasks({ ...context, fromGaps: true, records: ['E1 [体制] 差: 3人不足'] }, 'sk');
    const sent = runLlm.mock.calls[0][0] as unknown as { system: string; messages: { content: string }[] };
    expect(sent.system).toContain('GAP を埋めるために必要なことをタスクに分け');
    expect(sent.messages[0].content).toContain('# GAP\nE1 [体制] 差: 3人不足');
    expect(sent.messages[0].content).not.toContain('# 会議\n');
  });

  it('0件は成功、形の違う返事は失敗にする', async () => {
    const { service } = makeService();
    jest.spyOn(service as never, 'runLlm' as never).mockResolvedValueOnce(reply('{"tasks":[]}')).mockResolvedValueOnce(reply('{"items":[]}'));
    await expect(service.suggestMeetingTasks(context, 'sk')).resolves.toEqual([]);
    await expect(service.suggestMeetingTasks(context, 'sk')).rejects.toThrow('解析に失敗');
  });
});

describe('ClaudeService 登録済み・削除済みの項目', () => {
  const known = ['# 登録済み・削除済みの項目', 'K1 [登録済] 在庫が多い'];
  const reply = (text: string) => ({ text, model: 'm', usage: null }) as never;
  const sentBy = (runLlm: jest.SpyInstance) => (runLlm.mock.calls[0][0] as { messages: { content: string }[] }).messages[0].content;

  it('課題ツリーの候補: 項目を渡し、同じだという返事（番号だけ）も捨てずに返す', async () => {
    const { service } = makeService();
    const runLlm = jest
      .spyOn(service as never, 'runLlm' as never)
      .mockResolvedValueOnce(reply('[{"label":"発注が早い"},{"sameAs":"K1","reason":"同じ"},{"label":" "}]'));
    const context = { pattern: 'WHY', treeName: 't', targetLabel: 'x', targetKind: 'CAUSE', parentLabels: [], expectedKind: 'CAUSE', expectedKindLabel: '原因', known };
    await expect(service.suggestIssueNodes(context, 'sk')).resolves.toEqual([
      { label: '発注が早い', kind: 'CAUSE' },
      { label: '', kind: 'CAUSE', sameAs: 'K1', reason: '同じ' },
    ]);
    expect(sentBy(runLlm)).toContain('K1 [登録済] 在庫が多い');
  });

  it('KPI と要求の変換にも渡す', async () => {
    const { service } = makeService();
    const runLlm = jest.spyOn(service as never, 'runLlm' as never).mockResolvedValueOnce(reply('[{"sameAs":"K1"}]'));
    await expect(service.generateKpis({ category: 'BUSINESS', informationTypes: [], count: 3, known }, 'sk')).resolves.toEqual([{ sameAs: 'K1' }]);
    expect(sentBy(runLlm)).toContain('K1 [登録済] 在庫が多い');
    runLlm.mockReset().mockResolvedValueOnce(reply('{"requirements":[]}'));
    await service.parseRequirements('在庫を見たい', 'sk', undefined, known);
    expect(sentBy(runLlm)).toBe(`以下のテキストを要求定義に変換してください：\n\n在庫を見たい\n${known.join('\n')}`);
  });
});
