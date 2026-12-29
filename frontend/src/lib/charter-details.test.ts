import { describe, expect, it } from 'vitest';
import {
  applyCharterPatch,
  judgeText,
  parseJudges,
  charterProgress,
  describeCharterChange,
  formerTexts,
  moveToLists,
  normalizeDetails,
  scopeRowsFromText,
  splitResourceRow,
} from './charter-details';
import type { ProjectCharter } from './pmbok';

const charter = (over: Partial<ProjectCharter> = {}): ProjectCharter => ({
  id: 'c1',
  projectId: 'p1',
  background: null,
  purpose: null,
  successCriteria: null,
  scopeIn: null,
  scopeOut: null,
  budgetNote: null,
  approverStakeholderId: null,
  sponsorStakeholderId: null,
  details: null,
  createdAt: '',
  updatedAt: '',
  ...over,
});

describe('normalizeDetails（読み込んだ JSON を、画面で使う形にそろえる）', () => {
  it.each([null, undefined, {}, [], 'x', { background: 'x', resources: null, success: { criteria: {} } }])(
    '空・壊れた値 %j でも、すべての項目が空文字でそろう',
    (raw) => {
      const d = normalizeDetails(raw);
      expect(d.background).toEqual({ trigger: '', environment: '', problem: '', whyNow: '' });
      expect(d.purpose).toEqual({ strategy: '', outcome: '', goals: [] });
      expect(d.success).toEqual({ criteria: [] });
      expect(d.resources.money).toEqual([]);
      expect(d.lists.trigger).toEqual([]);
    },
  );

  it('書かれている値を残し、id の無い行は落とす', () => {
    const d = normalizeDetails({
      purpose: { goals: [{ id: 'g1', goal: '減少' }, { goal: 'id なし' }] },
      resources: { people: { gap: '2人足りない' }, money: { rows: [{ id: 'm1', topic: '初期費用', gapItemIds: ['gap-1', 3] }, { topic: 'id なし' }] } },
    });
    expect(d.purpose.goals).toEqual([
      { id: 'g1', goal: '減少', metric: '', current: '', target: '', due: '' },
    ]);
    // 前の形（1マスずつの文章）は、1行として読む
    expect(d.resources.people).toEqual([{ id: 'people', topic: '', asis: '', tobe: '', gap: '2人足りない', gapItemIds: [] }]);
    expect(d.resources.money).toEqual([{ id: 'm1', topic: '初期費用', asis: '', tobe: '', gap: '', gapItemIds: ['gap-1'] }]);
  });
});

describe('applyCharterPatch（送る前・送信中の入力を画面に重ねる）', () => {
  it('渡した項目だけが変わり、他の文章はそのまま残る', () => {
    const before = charter({
      background: '長い文章\n2行目',
      details: { background: { trigger: '元', whyNow: '残る' } },
    });
    const after = applyCharterPatch(before, { details: { background: { trigger: '新' } } });
    expect(after.background).toBe('長い文章\n2行目');
    expect(normalizeDetails(after.details).background).toMatchObject({ trigger: '新', whyNow: '残る' });
  });

  it('まだ何も保存されていない案件にも重ねられる', () => {
    expect(applyCharterPatch(null, { scopeIn: '調達' }).scopeIn).toBe('調達');
  });

  it('表は行ごとに、足す・渡した列だけ変える・消す', () => {
    const row = (id: string, goal: string) => ({ purpose: { goals: [{ id, goal }] } });
    let c = applyCharterPatch(null, { details: row('a', 'A') });
    c = applyCharterPatch(c, { details: row('b', 'B') });
    c = applyCharterPatch(c, { details: { purpose: { goals: [{ id: 'a', due: '3月' }] } } });
    expect(normalizeDetails(c.details).purpose.goals).toMatchObject([
      { id: 'a', goal: 'A', due: '3月' },
      { id: 'b', goal: 'B' },
    ]);
    c = applyCharterPatch(c, { details: { purpose: { goals: [{ id: 'a', deleted: true }] } } });
    expect(normalizeDetails(c.details).purpose.goals.map((g) => g.id)).toEqual(['b']);
  });
});

describe('判定する人（ステークホルダー管理に登録した人）', () => {
  const people = [
    { id: 's1', name: '田中 誠' },
    { id: 's2', name: '東京事業所 営業・設計' },
    { id: 's3', name: '佐藤' },
    { id: 's4', name: '佐藤' },
  ];

  it('選んだ人の並びを読み、無い・壊れた値は空の並びにする', () => {
    const read = (judgeIds: unknown) =>
      normalizeDetails({ success: { criteria: [{ id: 'c', judgeIds }] } }).success.criteria[0].judgeIds;
    expect(read(['s1', 2, ''])).toEqual(['s1']);
    expect(read(undefined)).toEqual([]);
    expect(read('s1')).toEqual([]);
  });

  it('変更を重ねられ、人だけの行も記入済みと数える', () => {
    const c = applyCharterPatch(null, { details: { success: { criteria: [{ id: 'c', judgeIds: ['s1'] }] } } });
    expect(normalizeDetails(c.details).success.criteria[0]).toMatchObject({ judge: '', judgeIds: ['s1'] });
    expect(charterProgress(c).success.filled).toBe(1);
  });

  it('いまの登録名と、自由に書いた相手を並べて見せる。登録から消えた人は出さない', () => {
    expect(judgeText({ judgeIds: ['s1', 'gone'], judge: '監査役' }, people)).toBe('田中 誠、監査役');
    expect(judgeText({ judgeIds: [], judge: '' }, people)).toBe('');
  });

  it('貼り付けた名前は、登録されている人なら紐付け、他は文字で残す', () => {
    expect(parseJudges('田中 誠、監査役', people)).toEqual({ judgeIds: ['s1'], judge: '監査役' });
    expect(parseJudges('東京事業所 営業・設計\n田中 誠', people)).toEqual({ judgeIds: ['s2', 's1'], judge: '' });
    // 同じ名前が2人いるときは、どちらか決められないので文字のまま残す
    expect(parseJudges('佐藤', people)).toEqual({ judgeIds: [], judge: '佐藤' });
    expect(parseJudges('', people)).toEqual({ judgeIds: [], judge: '' });
  });
});

describe('人・もの・金の行', () => {
  const row = (over: object = {}) => ({ id: 'r1', topic: '', asis: '', tobe: '', gap: '', gapItemIds: [], ...over });

  it('送る前の変更を重ねる。足す・直す・消す', () => {
    const before = charter({ details: { resources: { people: { asis: '3人' } } } });
    const after = applyCharterPatch(before, {
      details: { resources: { people: { rows: [{ id: 'people', tobe: '5人' }, { id: 'r1', topic: 'スキル' }] }, money: { rows: [{ id: 'x', deleted: true }] } } },
    });
    const { people, money } = normalizeDetails(after.details).resources;
    expect(people).toEqual([row({ id: 'people', asis: '3人', tobe: '5人' }), row({ topic: 'スキル' })]);
    expect(money).toEqual([]);
  });

  it('箇条書きを、いま・めざす姿・差 を上から順に組にして、行に分ける', () => {
    let n = 0;
    const split = (over: object) => splitResourceRow(row(over), () => `n${++n}`);
    expect(split({ topic: '在庫', asis: '・紙で数える\n  月末だけ\n・Excelに写す', tobe: '1. 画面で見る\n2. 写さない\n3. 毎日数える', gap: '新しい画面', gapItemIds: ['gap-1'] })).toEqual([
      { id: 'r1', topic: '在庫', asis: '紙で数える\n月末だけ', tobe: '画面で見る', gap: '新しい画面' },
      { id: 'n1', after: 'r1', topic: '在庫', asis: 'Excelに写す', tobe: '写さない', gap: '' },
      { id: 'n2', after: 'n1', topic: '在庫', asis: '', tobe: '毎日数える', gap: '' },
    ]);
    // 印が無ければ、1行を1つとみなす。1つしかなければ分けない
    expect(split({ asis: 'A\n\nB' })?.map((r) => r.asis)).toEqual(['A', 'B']);
    expect(split({ asis: '・1つだけ', tobe: '1つ' })).toBeNull();
  });
});

describe('スコープ', () => {
  it('行の形をそろえる。区分が無い行は、実施することとして読む', () => {
    expect(normalizeDetails({ scope: { items: [{ id: 's1', item: '在庫' }, { id: 's2', kind: 'OUT', note: '来期', gapItemIds: ['g'], requirementIds: ['r', 1] }, 'x'] } }).scope).toEqual([
      { id: 's1', kind: 'IN', item: '在庫', note: '', requirementIds: [], gapItemIds: [] },
      { id: 's2', kind: 'OUT', item: '', note: '来期', requirementIds: ['r'], gapItemIds: ['g'] },
    ]);
  });

  it('前からの文章を、範囲と対象外の行にする', () => {
    let n = 0;
    expect(scopeRowsFromText({ scopeIn: '・調達\n・在庫', scopeOut: '会計' }, () => `n${++n}`)).toEqual([
      { id: 'n1', kind: 'IN', item: '調達' },
      { id: 'n2', kind: 'IN', item: '在庫' },
      { id: 'n3', kind: 'OUT', item: '会計' },
    ]);
    expect(scopeRowsFromText({ scopeIn: null, scopeOut: ' ' }, () => 'x')).toEqual([]);
  });
});

describe('表から削除した行', () => {
  it('表からは外れて「削除済み」に残り、元の場所に戻せる。何も書いていない行は残さない', () => {
    const rows = [{ id: 'a', goal: 'A' }, { id: 'b', goal: 'B' }, { id: 'c' }];
    const before = applyCharterPatch(null, { details: { purpose: { goals: rows } } });
    const gone = applyCharterPatch(before, { details: { purpose: { goals: [{ id: 'a', deleted: true }, { id: 'c', deleted: true }] } } });
    const read = normalizeDetails(gone.details);
    expect(read.purpose.goals.map(({ id }) => id)).toEqual(['b']);
    expect(read.deleted).toMatchObject([{ table: 'goals', row: { id: 'a', goal: 'A' } }]);
    const back = normalizeDetails(applyCharterPatch(gone, { details: { purpose: { goals: [{ id: 'a', deleted: false }] } } }).details);
    expect(back.purpose.goals.map(({ id }) => id)).toEqual(['a', 'b']);
    expect(back.deleted).toEqual([]);
  });
});

it('新しい行は、after で決めた行のすぐ下に入る', () => {
  const before = applyCharterPatch(null, { details: { purpose: { goals: [{ id: 'a' }, { id: 'b' }] } } });
  const after = applyCharterPatch(before, { details: { purpose: { goals: [{ id: 'x', after: 'a', goal: 'X' }, { id: 'y', after: 'none' }] } } });
  expect(normalizeDetails(after.details).purpose.goals.map(({ id }) => id)).toEqual(['a', 'x', 'b', 'y']);
});

describe('charterProgress（記入のようす）', () => {
  it('何も無ければすべて 0', () => {
    expect(charterProgress(null)).toEqual({
      background: { filled: 0, total: 5 },
      purpose: { filled: 0, total: 4 },
      success: { filled: 0, total: 2 },
      resources: { filled: 0, total: 9 },
      deciders: { filled: 0, total: 2 },
      scope: { filled: 0, total: 2 },
      budget: { filled: 0, total: 2 },
    });
  });

  it('昔からの文章も1つに数え、空白だけの欄と空の行は数えない', () => {
    const p = charterProgress(
      charter({
        background: '長い文章',
        successCriteria: '   ',
        budgetNote: '1,800万円',
        details: {
          background: { trigger: 'x', problem: ' ' },
          purpose: { goals: [{ id: 'g', goal: '' }] },
          success: { criteria: [{ id: 's', criterion: '月2件以下' }] },
          resources: { people: { asis: 'x', gap: 'y' } },
        },
      }),
    );
    expect(p.background.filled).toBe(2);
    expect(p.purpose.filled).toBe(0);
    expect(p.success.filled).toBe(1);
    expect(p.resources.filled).toBe(2);
    expect(p.scope.filled).toBe(0);
    expect(p.budget.filled).toBe(1);
  });

  it('スコープは表と前からの文章の両方を、予算はフェーズの金額も数える', () => {
    const c = charter({ scopeOut: '会計', details: { scope: { items: [{ id: 's', kind: 'IN', item: '在庫' }] } } });
    expect(charterProgress(c, [{ budget: 0 }]).scope.filled).toBe(2);
    expect(charterProgress(c, [{ budget: 0 }, { budget: null }]).budget.filled).toBe(1);
    expect(charterProgress(c, [{ budget: null }]).budget.filled).toBe(0);
  });
});

describe('まとめと小項目のリスト', () => {
  const text = charter({ background: '・手で写す\n・表が違う', details: { background: { trigger: '2026年4月 調査' }, lists: { problem: [{ id: 'p', item: 'ミスが月10件', note: '月20時間' }] } } });

  it('列をそろえて読み、変更を重ね、削除した行を残す', () => {
    const { lists } = normalizeDetails(text.details);
    expect(lists.problem).toEqual([{ id: 'p', item: 'ミスが月10件', note: '月20時間' }]);
    const after = normalizeDetails(applyCharterPatch(text, { details: { lists: { problem: [{ id: 'p', deleted: true }, { id: 'q', item: '新しい' }] } } }).details);
    expect(after.lists.problem).toEqual([{ id: 'q', item: '新しい', note: '' }]);
    expect(after.deleted).toMatchObject([{ table: 'problem', row: { id: 'p', item: 'ミスが月10件' } }]);
  });

  it('前からの文章を、選んだリストに移す。文章は空にし、移した行は末尾に入る', () => {
    expect(formerTexts(text)).toEqual({ backgroundSummary: '・手で写す\n・表が違う', trigger: '2026年4月 調査' });
    let n = 0;
    const patch = moveToLists(text, ['backgroundSummary', 'trigger', 'problem'], () => `n${++n}`);
    expect(patch).toEqual({
      background: null,
      details: {
        background: { trigger: null },
        lists: { backgroundSummary: [{ id: 'n1', item: '手で写す' }, { id: 'n2', item: '表が違う' }], trigger: [{ id: 'n3', timing: '2026/04', item: '調査' }] },
      },
    });
    const moved = applyCharterPatch(text, patch);
    expect(formerTexts(moved)).toEqual({});
    expect(normalizeDetails(moved.details).lists).toMatchObject({ trigger: [{ timing: '2026/04', item: '調査' }], problem: [{ id: 'p' }] });
  });

  it('リストか文章のどちらかがあれば、記入済みと数える', () => {
    expect(charterProgress(text).background).toEqual({ filled: 3, total: 5 });
    expect(charterProgress(charter({ details: { lists: { outcome: [{ id: 'o', item: 'x' }], strategy: [{ id: 's' }], successSummary: [{ id: 't', topic: 'y' }] } } }))).toMatchObject({ purpose: { filled: 1 }, success: { filled: 1 } });
  });
});

describe('describeCharterChange（変更履歴に出す、変えた項目の名前）', () => {
  it.each([
    [{ background: 'x' }, '背景のまとめ'],
    [{ scopeOut: 'x', budgetNote: null }, '対象外、予算'],
    [{ sponsorStakeholderId: 'x' }, 'スポンサー'],
    [{ details: { background: { whyNow: 'x' } } }, '今取り組む理由'],
    [{ details: { purpose: { goals: [{ id: 'g', goal: 'x' }] } } }, '数値目標'],
    [{ details: { success: { criteria: [{ id: 'g', deleted: true }] } } }, '成功基準の表'],
    [{ background: null, details: { lists: { backgroundSummary: [], outcome: [{ id: 'o' }] } } }, '背景のまとめ、このプロジェクトで実現すること'],
    [{ details: { scope: { items: [{ id: 's', item: 'x' }] } } }, 'スコープの表'],
    [{ details: { resources: { money: { gap: 'x' } } } }, '金のGAP'],
    [{ details: { resources: { people: { rows: [{ id: 'r', asis: 'x' }] }, money: { rows: [] } } } }, '人の表、金の表'],
  ])('%j → %s', (body, expected) => {
    expect(describeCharterChange(JSON.stringify(body))).toBe(expected);
  });

  it('長くて途中で切れた記録でも、分かる項目名を出す', () => {
    expect(describeCharterChange('{"background":"長い文章が…[TRUNCATED]')).toBe('背景のまとめ');
  });

  it.each([null, '', '{}', '{"foo":1}', '[1]'])('分からない記録 %j は空にする', (body) => {
    expect(describeCharterChange(body)).toBe('');
  });
});
