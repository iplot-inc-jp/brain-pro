import { ValidationError } from '../../../domain';
import { SuggestCharterRowsUseCase } from './suggest-charter-rows.use-case';

const DETAILS = {
  lists: { problem: [{ id: 'p1', item: '転記ミスが月10件ある' }], outcome: [{ id: 'o1', item: '打ち直しなしで終わる', note: '' }] },
  purpose: { goals: [{ id: 'g1', goal: '転記ミスを減らす', metric: '月の件数', current: '10件', target: '', due: '' }] },
  success: { criteria: [{ id: 'c1', criterion: '全員が使っている', method: '', judgeIds: ['s1'] }] },
  resources: { people: { rows: [{ id: 'r1', topic: '体制', asis: '2人で対応', tobe: '5人で対応', gap: '' }] } },
  deleted: [{ table: 'goals', at: 0, deletedAt: '2026-12-20T01:00:00Z', row: { id: 'g9', goal: '売上を増やす' } }],
};

function setup(options: { replies?: unknown[]; details?: unknown; apiKey?: string | null } = {}) {
  const none = { findMany: jest.fn().mockResolvedValue([]) };
  const prisma = {
    projectCharter: { findUnique: jest.fn().mockResolvedValue('details' in options ? options.details && { details: options.details } : { background: '4月に調査した。\n手作業が多い。', details: DETAILS }) },
    constraint: none, gapItem: none, requirement: none, inquiry: none, decision: none, task: none, screen: none, meetingOccurrence: none,
    knowledgeDocument: { findMany: jest.fn().mockResolvedValue('details' in options ? [] : [{ title: '調査報告', summary: null, contentText: '入力に月40時間かかる。\n会議室で開いた会のようす。' }]) },
    kpi: { findMany: jest.fn().mockResolvedValue('details' in options ? [] : [{ name: '入力時間', definition: null, unit: '時間', baselineValue: null, currentValue: 40, targetValue: 10, measurementMethod: null }]) },
    roadmapPhase: { findMany: jest.fn().mockResolvedValue('details' in options ? [] : [{ name: '開発', period: '2027/01〜2027/06', budget: null }]) },
    stakeholder: {
      findMany: jest.fn().mockResolvedValue([
        { id: 's1', name: '田中', affiliation: null, role: '部長', concern: null },
        { id: 's2', name: '佐藤', affiliation: '購買部', role: null, concern: null },
      ]),
    },
  };
  const claude = { suggestCharterRows: jest.fn() };
  for (const reply of options.replies ?? [[]]) claude.suggestCharterRows.mockResolvedValueOnce(reply);
  const keys = { resolveForProject: jest.fn().mockResolvedValue(options.apiKey === undefined ? 'key' : options.apiKey) };
  const useCase = new SuggestCharterRowsUseCase(prisma as never, claude as never, keys as never);
  return { claude, run: (target: string, focus?: string) => useCase.execute({ userId: 'u1', projectId: 'p1', target: target as never, focus }) };
}
const suggest = async (target: string, ...raw: unknown[]) => (await setup({ replies: [raw] }).run(target)).suggestions;

describe('SuggestCharterRowsUseCase', () => {
  it('背景・目的に書いてあることを1件ずつと、数字や課題の出てくる記録・KPI・フェーズを渡す', async () => {
    const { run, claude } = setup();
    const { sources } = await run('goals', ' 事務を中心に ');
    const [context, key, usage] = claude.suggestCharterRows.mock.calls[0];
    const evidence = context.evidence.map((e: { label: string; text: string }) => `[${e.label}] ${e.text}`);
    expect(evidence).toEqual([
      '[背景・目的] 背景: 4月に調査した。',
      '[背景・目的] 背景: 手作業が多い。',
      '[背景・目的] いま困っていることと影響: 転記ミスが月10件ある',
      '[背景・目的] このプロジェクトで実現すること: 打ち直しなしで終わる',
      '[背景・目的] 測れる目標: 転記ミスを減らす（指標: 月の件数、いま: 10件）',
      '[背景・目的] 成功の判定: 全員が使っている（判定する人: 田中）',
      '[背景・目的] 人（体制）のASIS: 2人で対応',
      '[背景・目的] 人（体制）のTOBE: 5人で対応',
      '[KPI] 入力時間（単位: 時間、現在値: 40、目標値: 10）',
      '[ロードマップ] 開発（2027/01〜2027/06）',
      '[ナレッジ] 調査報告: 入力に月40時間かかる。',
    ]);
    expect(context).toMatchObject({
      target: '数値目標',
      columns: ['goal（目標）', 'metric（指標）', 'current（現在値）', 'target（目標値）', 'due（期限）'],
      rows: ['R1 目標: 転記ミスを減らす / 指標: 月の件数 / 現在値: 10件 / 目標値: （空欄） / 期限: （空欄）'],
      people: ['P1 田中（部長）', 'P2 佐藤（購買部）'],
      focus: '事務を中心に',
      known: expect.arrayContaining(['K1 [2026-12-20に人が削除] 売上を増やす']),
    });
    expect([key, usage]).toEqual(['key', expect.objectContaining({ projectId: 'p1', userId: 'u1' })]);
    expect(sources).toEqual([{ label: '背景・目的', count: 8 }, { label: 'KPI', count: 1 }, { label: 'ロードマップ', count: 1 }, { label: 'ナレッジ', count: 1 }]);
  });

  it('新しい行の候補を、根拠つきで返す。中の番号は名前に直し、日付は画面の形にそろえる', async () => {
    const [found, ...rest] = await suggest('goals',
      { row: null, cells: { goal: '入力の時間を減らす', metric: '月の時間', current: '40時間', target: '10時間（案）', due: '2027-06', owner: 'x' }, evidence: ['E11'], reason: 'E11 に月40時間とあるため' },
      { cells: { metric: '名前が無い' }, evidence: ['E1'] },
      { cells: { goal: '根拠が無い' }, evidence: ['E99'] },
      'x',
    );
    expect(rest).toEqual([]);
    expect(found).toEqual({
      table: 'goals', rowId: null,
      values: { goal: '入力の時間を減らす', metric: '月の時間', current: '40時間', target: '10時間（案）', due: '2027/06' },
      reason: 'ナレッジ に月40時間とあるため',
      evidence: [{ source: 'KNOWLEDGE', label: 'ナレッジ', text: '調査報告: 入力に月40時間かかる。' }],
    });
  });

  it('登録済みの行には、空欄だけを埋める。根拠が無ければ、その行を根拠として見せる', async () => {
    const found = await suggest('goals',
      { row: 'R1', cells: { goal: '書き換えない', target: '2件（案）' }, evidence: [], reason: 'r' },
      // 番号を付け忘れても、同じ名前なら同じ行とみなす
      { row: null, cells: { goal: '転記ミスを、減らす', due: '2027/03' }, evidence: ['E3'] },
      { row: 'R1', cells: { current: '9件' }, evidence: ['E3'] },
    );
    expect(found.map(({ rowId, values }) => [rowId, values])).toEqual([['g1', { target: '2件（案）' }], ['g1', { due: '2027/03' }]]);
    expect(found[0].evidence).toEqual([{ source: 'CHARTER', label: '登録済みの行', text: '目標: 転記ミスを減らす / 指標: 月の件数 / 現在値: 10件' }]);
  });

  it('人・もの・金は、ASIS と TOBE のある行の GAP を埋め、種類ごとに新しい行も出す', async () => {
    const { run, claude } = setup({
      replies: [[
        { row: 'R1', cells: { gap: '3人不足している' }, evidence: ['E7', 'E8'] },
        { kind: 'もの', cells: { topic: '受注の画面', asis: '紙で受ける', tobe: '画面で受ける', gap: '画面が無い' }, evidence: ['E2'] },
        { kind: '時間', cells: { gap: '知らない種類' }, evidence: ['E2'] },
        { kind: '金', cells: { topic: '費用', asis: '年600万円' }, evidence: ['E2'] },
      ]],
    });
    const { suggestions } = await run('resources');
    expect(claude.suggestCharterRows.mock.calls[0][0].rows).toEqual(['R1 [人] 項目: 体制 / ASIS: 2人で対応 / TOBE: 5人で対応 / GAP: （空欄）']);
    expect(suggestions.map(({ table, rowId, values }) => [table, rowId, values])).toEqual([
      ['people', 'r1', { gap: '3人不足している' }],
      ['assets', null, { topic: '受注の画面', asis: '紙で受ける', tobe: '画面で受ける', gap: '画面が無い' }],
    ]);
  });

  it('判定者は、登録されている人から付ける。もう決まっている行には付けない', async () => {
    const found = await suggest('criteria',
      { cells: { criterion: '転記ミスが月2件以下', method: '集計表で見る', timing: '2027/09' }, judges: ['P2', 'P9'], evidence: ['E3'] },
      { row: 'R1', cells: { method: '利用の記録で見る' }, judges: ['P2'], evidence: ['E6'] },
    );
    expect(found.map(({ values }) => values)).toEqual([
      { criterion: '転記ミスが月2件以下', method: '集計表で見る', timing: '2027/09', judgeIds: ['s2'] },
      { method: '利用の記録で見る' },
    ]);
  });

  it('人が前に削除した行は、新しい候補にせず、削除済みとして返す', async () => {
    const { suggestions, known } = await setup({ replies: [[{ sameAs: 'K1', reason: '再び出ている' }, { cells: { goal: '売上を増やす' }, evidence: ['E1'] }]] }).run('goals');
    expect(suggestions).toEqual([]);
    expect(known).toEqual([{ model: 'goals', id: 'g9', name: '売上を増やす', state: 'DELETED', status: '2026-12-20に人が削除', reason: '再び出ている' }]);
  });

  it('記録が1つも無いとき・鍵が無いときは、理由を伝えて AI を呼ばない', async () => {
    const empty = setup({ details: null });
    await expect(empty.run('outcome')).rejects.toThrow(ValidationError);
    const noKey = setup({ apiKey: null });
    await expect(noKey.run('outcome')).rejects.toThrow('APIキーが未設定');
    expect(empty.claude.suggestCharterRows).not.toHaveBeenCalled();
    expect(noKey.claude.suggestCharterRows).not.toHaveBeenCalled();
  });
});
