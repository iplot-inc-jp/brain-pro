import {
  charterContextLines,
  charterGapItemIds,
  charterPersonIds,
  charterRecords,
  charterRequirementIds,
  charterRows,
  countCharterBlocks,
  countResourceCells,
  fillEmptyCharterDetails,
  mergeCharterDetails,
  normalizeCharterDetails,
  replaceCharterGapItemIds,
  replaceCharterPersonIds,
  replaceCharterRequirementIds,
} from './charter-details';

let seq = 0;
const newId = () => `new-${++seq}`;
beforeEach(() => {
  seq = 0;
});

/** 人・もの・金の1行。 */
const resource = (id: string, cells: Partial<Record<'topic' | 'asis' | 'tobe' | 'gap', string>>, gapItemIds?: string[]) => ({
  id, topic: '', asis: '', tobe: '', gap: '', ...cells, ...(gapItemIds ? { gapItemIds } : {}),
});

describe('normalizeCharterDetails', () => {
  it('列が増える前のデータ（null）や壊れた値は null にする', () => {
    expect(normalizeCharterDetails(null)).toBeNull();
    expect(normalizeCharterDetails(undefined)).toBeNull();
    expect(normalizeCharterDetails('文章')).toBeNull();
    expect(normalizeCharterDetails([1, 2])).toBeNull();
    expect(normalizeCharterDetails({ background: 'x', purpose: { goals: 'y' } })).toBeNull();
  });

  it('決めた形だけを残し、空欄は持たない', () => {
    expect(
      normalizeCharterDetails({
        background: { trigger: 'きっかけ', environment: '  ', extra: 'x' },
        purpose: { goals: [{ id: 'g1', goal: '早くする', target: 3 }, 'x'] },
        resources: { people: { asis: '3人' }, pets: { asis: '犬' } },
      }),
    ).toEqual({
      background: { trigger: 'きっかけ' },
      purpose: {
        goals: [{ id: 'g1', goal: '早くする', metric: '', current: '', target: '3', due: '' }],
      },
      resources: { people: { rows: [resource('people', { asis: '3人' })] } },
    });
  });

  it('人・もの・金は、いくつもの行で持つ。行ごとに、つないだ GAP 一覧の項目を持てる', () => {
    const rows = [resource('r1', { topic: '体制', asis: '3人', tobe: '5人', gap: '2人' }, ['gap-1', 'gap-2']), resource('r2', { topic: 'スキル' })];
    expect(normalizeCharterDetails({ resources: { people: { rows: [{ ...rows[0], gapItemIds: ['gap-1', 'gap-2', 'gap-1', 5], extra: 'x' }, rows[1], { topic: '番号なし' }] } } })).toEqual({
      resources: { people: { rows } },
    });
  });
});

describe('mergeCharterDetails', () => {
  const current = {
    background: { trigger: 'きっかけ', problem: '困りごと' },
    purpose: {
      goals: [
        { id: 'g1', goal: '早くする', metric: '分', current: '30', target: '10', due: '' },
        { id: 'g2', goal: '減らす', metric: '件', current: '10', target: '2', due: '' },
      ],
    },
    resources: { people: { rows: [resource('people', { asis: '3人' })] }, money: { rows: [resource('money', { gap: '100万円' })] } },
  };

  it('渡した項目だけを変え、ほかの項目は残す', () => {
    const next = mergeCharterDetails(
      current,
      { background: { problem: '新しい困りごと' }, resources: { people: { tobe: '2人' } } },
      newId,
    );
    expect(next).toEqual({
      ...current,
      background: { trigger: 'きっかけ', problem: '新しい困りごと' },
      resources: { ...current.resources, people: { rows: [resource('people', { asis: '3人', tobe: '2人' })] } },
    });
  });

  it('人・もの・金を行で足す・直す・消す・つなぐ。前の形（1マスずつ）で送っても、その行に入る', () => {
    const save = (now: unknown, people: unknown) => mergeCharterDetails(now, { resources: { people } }, newId)?.resources?.people?.rows;
    const added = save(current, { rows: [{ id: 'r1', topic: '体制', tobe: '5人', gapItemIds: ['gap-1'] }] });
    expect(added).toEqual([resource('people', { asis: '3人' }), resource('r1', { topic: '体制', tobe: '5人' }, ['gap-1'])]);
    const details = { resources: { people: { rows: added } } };
    expect(save(details, { rows: [{ id: 'r1', gapItemIds: null, asis: '4人' }, { id: 'people', deleted: true }] })).toEqual([resource('r1', { topic: '体制', asis: '4人', tobe: '5人' })]);
    // 前の形
    expect(save(null, { asis: '3人' })).toEqual([resource('people', { asis: '3人' })]);
    expect(save(current, { asis: null })).toBeUndefined();
    expect(save(null, { asis: '' })).toBeUndefined();
  });

  it('null と空文字はその項目だけを空にする', () => {
    const next = mergeCharterDetails(
      current,
      { background: { trigger: null, problem: '' } },
      newId,
    );
    expect(next?.background).toBeUndefined();
    expect(next?.resources).toEqual(current.resources);
  });

  it('表は id で突き合わせ、渡していない行と列を残す', () => {
    const next = mergeCharterDetails(
      current,
      { purpose: { goals: [{ id: 'g2', target: '1' }, { goal: '新しい目標' }] } },
      newId,
    );
    expect(next?.purpose?.goals).toEqual([
      current.purpose.goals[0],
      { ...current.purpose.goals[1], target: '1' },
      { id: 'new-1', goal: '新しい目標', metric: '', current: '', target: '', due: '' },
    ]);
  });

  it('after を付けた新しい行は、その行のすぐ下に入る。無い行を指したら末尾に足す', () => {
    const goals = [{ id: 'a', after: 'g1', goal: 'A' }, { id: 'b', after: 'a', goal: 'B' }, { id: 'c', after: 'none', goal: 'C' }];
    const next = mergeCharterDetails(current, { purpose: { goals } }, newId);
    expect(next?.purpose?.goals?.map((g) => g.id)).toEqual(['g1', 'a', 'b', 'g2', 'c']);
    expect(next?.purpose?.goals?.[1]).not.toHaveProperty('after');
  });

  it('deleted を付けた行だけを消す。無い行の削除は何もしない', () => {
    const next = mergeCharterDetails(
      current,
      { purpose: { goals: [{ id: 'g1', deleted: true }, { id: 'none', deleted: true }] } },
      newId,
    );
    expect(next?.purpose?.goals?.map((g) => g.id)).toEqual(['g2']);
  });

  it('入力中に行が消えないよう、全部の欄を空にしても行は残す', () => {
    const next = mergeCharterDetails(
      { success: { criteria: [{ id: 'c1', criterion: 'x', method: '', judge: '', timing: '' }] } },
      { success: { criteria: [{ id: 'c1', criterion: '' }] } },
      newId,
    );
    expect(next?.success?.criteria).toHaveLength(1);
  });

  it('すべて空になったら null を返す', () => {
    expect(
      mergeCharterDetails({ background: { trigger: 'x' } }, { background: { trigger: null } }, newId),
    ).toBeNull();
  });
});

describe('削除した行は、消さずに残す', () => {
  const now = new Date('2026-12-28T03:00:00Z');
  const goal = (id: string, text: string) => ({ id, goal: text, metric: '', current: '', target: '', due: '' });
  const current = { purpose: { goals: [goal('g1', '早くする'), goal('g2', '減らす'), goal('g3', '')] } };
  const save = (details: unknown, goals: object[]) => mergeCharterDetails(details, { purpose: { goals } }, newId, () => now);

  it('表からは外れ、どの表の・いつ・どこにあった行かと一緒に残る。何も書いていない行は残さない', () => {
    const next = save(current, [{ id: 'g1', deleted: true }, { id: 'g3', deleted: true }]);
    expect(next?.purpose?.goals).toEqual([goal('g2', '減らす')]);
    expect(next?.deleted).toEqual([{ table: 'goals', at: 0, deletedAt: now.toISOString(), row: goal('g1', '早くする') }]);
    // ほかの項目を保存しても残る
    expect(mergeCharterDetails(next, { background: { trigger: 'x' } }, newId)?.deleted).toEqual(next?.deleted);
    expect(normalizeCharterDetails(next)).toEqual(next);
  });

  it('deleted: false で、元の場所に戻る。無い行には何もしない', () => {
    const gone = save(current, [{ id: 'g1', deleted: true }]);
    const back = save(gone, [{ id: 'g1', deleted: false }, { id: 'none', deleted: false }]);
    expect(back?.purpose?.goals).toEqual(current.purpose.goals);
    expect(back).not.toHaveProperty('deleted');
  });

  it('同じ番号の行をもう一度消したら、新しいほうだけが残る', () => {
    const twice = save(save(save(current, [{ id: 'g1', deleted: true }]), [{ id: 'g1', goal: '書き直し' }]), [{ id: 'g1', deleted: true }]);
    expect(twice?.deleted?.map(({ row }) => row.goal)).toEqual(['書き直し']);
  });

  it('壊れた記録は落とす', () => {
    expect(normalizeCharterDetails({ deleted: [{ table: 'pets', row: { id: 'x', goal: 'y' } }, { table: 'goals', row: {} }, 'x'] })).toBeNull();
  });

  it('取り込みで、削除した行を戻さない', () => {
    const gone = save(current, [{ id: 'g1', deleted: true }]);
    const next = fillEmptyCharterDetails(gone, { purpose: { goals: [goal('g1', '早くする'), goal('g9', '新しい')] } });
    expect(next?.purpose?.goals?.map(({ id }) => id)).toEqual(['g2', 'g3', 'g9']);
    expect(next?.deleted).toEqual(gone?.deleted);
  });
});

describe('スコープ', () => {
  const items = [
    { id: 's1', kind: 'IN', item: '在庫の業務', note: '倉庫2か所', requirementIds: ['req-1'], gapItemIds: ['gap-1'] },
    { id: 's2', kind: 'OUT', item: '販売管理', note: '' },
  ];

  it('実施することと対象外を、行で持つ。区分が無い・知らない行は、実施することとして読む', () => {
    expect(normalizeCharterDetails({ scope: { items } })).toEqual({ scope: { items } });
    const read = normalizeCharterDetails({ scope: { items: [{ id: 'a', item: 'x' }, { id: 'b', kind: 'maybe', item: 'y' }] } });
    expect(read?.scope?.items?.map(({ kind }) => kind)).toEqual(['IN', 'IN']);
  });

  it('行ごとに足す・直す・消す', () => {
    const next = mergeCharterDetails({ scope: { items } }, { scope: { items: [{ id: 's1', kind: 'OUT', requirementIds: null }, { item: '研修' }, { id: 's2', deleted: true }] } }, newId);
    expect(next?.scope?.items).toEqual([
      { id: 's1', kind: 'OUT', item: '在庫の業務', note: '倉庫2か所', gapItemIds: ['gap-1'] },
      { id: 'new-1', kind: 'IN', item: '研修', note: '' },
    ]);
    expect(next?.deleted?.[0]).toMatchObject({ table: 'scope', at: 1, row: { id: 's2', item: '販売管理' } });
  });

  it('つながる要求と GAP の id を集め、取り込み先の id に読み替える', () => {
    const details = { scope: { items }, resources: { people: { rows: [resource('r1', { topic: '体制' }, ['gap-2'])] } } };
    expect(charterRequirementIds(details)).toEqual(['req-1']);
    expect(charterGapItemIds(details)).toEqual(['gap-1', 'gap-2']);
    const moved = replaceCharterGapItemIds(replaceCharterRequirementIds(details, new Map([['req-1', 'R1']])), new Map([['gap-2', 'G2']]));
    expect(moved?.scope?.items?.[0]).toEqual({ id: 's1', kind: 'IN', item: '在庫の業務', note: '倉庫2か所', requirementIds: ['R1'] });
    expect(moved?.resources?.people?.rows[0].gapItemIds).toEqual(['G2']);
  });

  it('AI に渡す文に、範囲と対象外を入れる', () => {
    expect(charterContextLines({ scopeIn: '調達', scopeOut: '会計', details: { scope: { items } } })).toEqual([
      '範囲: 調達', '対象外: 会計', '範囲: 在庫の業務（倉庫2か所）', '対象外: 販売管理',
    ]);
  });
});

describe('判定する人（ステークホルダーの id）', () => {
  const row = (over: object) => ({ success: { criteria: [{ id: 'c1', criterion: 'ミス2件以下', ...over }] } });
  const first = (details: any) => details.success.criteria[0];

  it('文字の id だけを重ならないように残し、無いときは項目を持たない', () => {
    expect(first(normalizeCharterDetails(row({ judgeIds: ['s1', 's1', '', 3, 's2'] }))).judgeIds).toEqual(['s1', 's2']);
    expect(first(normalizeCharterDetails(row({ judgeIds: 'x' })))).not.toHaveProperty('judgeIds');
    expect(first(normalizeCharterDetails(row({})))).not.toHaveProperty('judgeIds');
  });

  it('渡したときだけ入れ替わり、空の並びや null で外れる', () => {
    const now = row({ judgeIds: ['s1'] });
    const save = (patch: object) => first(mergeCharterDetails(now, { success: { criteria: [{ id: 'c1', ...patch }] } }, () => 'new'));
    expect(save({ timing: '3月' })).toMatchObject({ judgeIds: ['s1'], timing: '3月' });
    expect(save({ judgeIds: ['s2', 's3'] }).judgeIds).toEqual(['s2', 's3']);
    expect(save({ judgeIds: [] })).not.toHaveProperty('judgeIds');
    expect(save({ judgeIds: null })).not.toHaveProperty('judgeIds');
  });

  it('新しい行にも付けられ、人だけの行も記入済みと数える', () => {
    const saved = mergeCharterDetails(null, { success: { criteria: [{ judgeIds: ['s1'] }] } }, () => 'new');
    expect(first(saved)).toMatchObject({ id: 'new', judgeIds: ['s1'] });
    expect(countCharterBlocks({ details: saved })).toBe(1);
  });

  it('使われている id を集め、別の id に置き換え、見つからない人は外す', () => {
    const details = normalizeCharterDetails({
      success: { criteria: [{ id: 'c1', judgeIds: ['s1', 's2'] }, { id: 'c2', judgeIds: ['s2'] }, { id: 'c3' }] },
    });
    expect(charterPersonIds(details)).toEqual(['s1', 's2']);
    const rows = replaceCharterPersonIds(details, new Map([['s1', 'n1']]))!.success!.criteria!;
    expect(rows[0].judgeIds).toEqual(['n1']);
    expect(rows[1]).not.toHaveProperty('judgeIds');
    expect(charterPersonIds(null)).toEqual([]);
  });

  it('AI に渡す文では、登録されている名前と、自由に書いた相手を並べる', () => {
    const lines = charterContextLines(
      { details: row({ judgeIds: ['s1', 'gone'], judge: '外部の監査役' }) },
      new Map([['s1', '田中 誠']]),
    );
    expect(lines).toEqual(['成功の判定: ミス2件以下（判定する人: 田中 誠、外部の監査役）']);
  });
});

describe('fillEmptyCharterDetails', () => {
  it('記入済みの項目は変えず、空いている項目と無い行だけを足す', () => {
    const next = fillEmptyCharterDetails(
      { background: { trigger: '元の文' }, success: { criteria: [{ id: 'c1', criterion: '元' }] } },
      {
        background: { trigger: '取り込みの文', whyNow: '期限があるため' },
        success: { criteria: [{ id: 'c1', criterion: '別' }, { id: 'c2', criterion: '追加' }] },
      },
    );
    expect(next?.background).toEqual({ trigger: '元の文', whyNow: '期限があるため' });
    expect(next?.success?.criteria?.map((c) => c.criterion)).toEqual(['元', '追加']);
  });
});

describe('件数', () => {
  it('昔からの文章だけでも、背景・目的・成功基準は記入済みと数える', () => {
    expect(
      countCharterBlocks({ background: 'x', purpose: 'y', successCriteria: 'z', details: null }),
    ).toBe(3);
  });

  it('小項目だけ書いた場合も数え、空の行は数えない', () => {
    expect(
      countCharterBlocks({
        background: null,
        purpose: ' ',
        successCriteria: null,
        details: {
          background: { whyNow: 'x' },
          success: { criteria: [{ id: 'c1', criterion: '' }] },
        },
      }),
    ).toBe(1);
    expect(countCharterBlocks(null)).toBe(0);
  });

  it('人・もの・金の記入済みのマスを数える', () => {
    expect(
      countResourceCells({ resources: { people: { asis: 'a', gap: 'b' }, money: { tobe: 'c' } } }),
    ).toBe(3);
    expect(countResourceCells({ resources: { people: { rows: [resource('a', { asis: 'x' }), resource('b', { asis: 'y', tobe: 'z' })] } } })).toBe(2);
    expect(countResourceCells(null)).toBe(0);
  });
});

describe('charterContextLines', () => {
  it('未記入なら何も出さない', () => {
    expect(charterContextLines(null)).toEqual([]);
    expect(charterContextLines({ background: ' ', details: null })).toEqual([]);
  });

  it('まとめの文・小項目・表・9マスを見出し付きで並べる', () => {
    const lines = charterContextLines({
      background: '手作業が多い',
      purpose: '転記をなくす',
      successCriteria: null,
      details: {
        background: { problem: '月10件の\n転記ミス' },
        purpose: {
          goals: [{ id: 'g1', goal: 'ミスを減らす', metric: '件数', current: '10件', target: '2件', due: '2027年3月' }],
        },
        success: { criteria: [{ id: 'c1', criterion: 'ミス2件以下', method: '月次集計', judge: '購買部長', timing: '2027年3月' }] },
        resources: { people: { asis: '3人', gap: '1人足りない' } },
      },
    });
    expect(lines).toEqual([
      '背景: 手作業が多い',
      'いま困っていることと影響: 月10件の 転記ミス',
      '目的: 転記をなくす',
      '測れる目標: ミスを減らす（指標: 件数、いま: 10件、目標: 2件、期限: 2027年3月）',
      '成功の判定: ミス2件以下（確かめ方: 月次集計、判定する人: 購買部長、時期: 2027年3月）',
      '人のASIS: 3人',
      '人のGAP: 1人足りない',
    ]);
  });

  it('人・もの・金は、行ごとに いま → めざす姿 → 差 の順で並べる', () => {
    const rows = [resource('r1', { topic: '体制', asis: '3人', tobe: '5人', gap: '2人' }, ['gap-1']), resource('r2', { topic: 'スキル', tobe: '全員ができる' })];
    expect(charterContextLines({ details: { resources: { people: { rows } } } })).toEqual([
      '人（体制）のASIS: 3人', '人（体制）のTOBE: 5人', '人（体制）のGAP: 2人', '人（スキル）のTOBE: 全員ができる',
    ]);
  });

  it('長い文章は途中で切り、全体の長さも抑える', () => {
    const long = 'あ'.repeat(5000);
    const lines = charterContextLines({ background: long, purpose: long, details: { background: { trigger: long } } });
    expect(lines[0].length).toBeLessThan(500);
    expect(lines[0].endsWith('…')).toBe(true);
    expect(lines.join('\n').length).toBeLessThanOrEqual(2000);
  });
});

describe('まとめと小項目のリスト', () => {
  const saved = { background: { trigger: '昔の文章' }, lists: { trigger: [{ id: 't1', timing: '2026/04', item: '発注ミスが続いた' }] } };

  it('項目ごとに決めた列だけを持つ行で読む。前からある文章は、そのまま残す', () => {
    expect(
      normalizeCharterDetails({
        ...saved,
        lists: { ...saved.lists, problem: [{ id: 'p1', item: '転記ミス', note: '月10件', timing: 'x' }], environment: [], pets: [{ id: 'x', item: '犬' }] },
      }),
    ).toEqual({ ...saved, lists: { ...saved.lists, problem: [{ id: 'p1', item: '転記ミス', note: '月10件' }] } });
  });

  it('行ごとに足す・直す・消す・戻す。文章を空にして行に移すのも、1回で送れる', () => {
    const moved = mergeCharterDetails(saved, { background: { trigger: null }, lists: { trigger: [{ item: '改善を求められた', after: 't1' }], outcome: [{ id: 'o1', item: '打ち直しなしで終わる' }] } }, newId);
    expect(moved).toEqual({
      lists: {
        trigger: [...saved.lists.trigger, { id: 'new-1', timing: '', item: '改善を求められた' }],
        outcome: [{ id: 'o1', item: '打ち直しなしで終わる', note: '' }],
      },
    });
    const gone = mergeCharterDetails(moved, { lists: { outcome: [{ id: 'o1', deleted: true }] } }, newId, () => new Date('2026-12-29T00:00:00Z'));
    expect(gone?.lists?.outcome).toBeUndefined();
    expect(gone?.deleted).toMatchObject([{ table: 'outcome', row: { id: 'o1' } }]);
    expect(mergeCharterDetails(gone, { lists: { outcome: [{ id: 'o1', deleted: false }] } }, newId)).toEqual(moved);
  });

  it('取り込みでは、無い行だけを足す', () => {
    expect(fillEmptyCharterDetails(saved, { lists: { trigger: [{ id: 't1', item: '別の内容' }, { id: 't2', item: '新しい行' }] } })?.lists?.trigger).toEqual([
      saved.lists.trigger[0], { id: 't2', timing: '', item: '新しい行' },
    ]);
  });

  it('行だけを書いた場合も、背景・目的・成功基準は記入済みと数える', () => {
    const lists = (value: object) => countCharterBlocks({ details: { lists: value } });
    expect(lists({ problem: [{ id: 'p', item: '転記ミス' }] })).toBe(1);
    expect(lists({ problem: [{ id: 'p', item: '転記ミス' }], outcome: [{ id: 'o', item: '早くする' }], successSummary: [{ id: 's', item: '残業なし' }] })).toBe(3);
    expect(lists({ problem: [{ id: 'p', item: ' ' }] })).toBe(0);
  });

  it('AI の前提情報では、同じ項目の行を1つにまとめる', () => {
    expect(
      charterContextLines({
        details: {
          lists: {
            backgroundSummary: [{ id: 'b', topic: '経緯', item: '4月に調査' }],
            trigger: [...saved.lists.trigger, { id: 't2', item: '改善を求められた' }],
            outcome: [{ id: 'o', item: '打ち直しなしで終わる', note: '転記がなくなる' }],
          },
        },
      }),
    ).toEqual([
      '背景: 経緯: 4月に調査',
      'きっかけ・経緯: 2026/04 発注ミスが続いた / 改善を求められた',
      'このプロジェクトで実現すること: 打ち直しなしで終わる（転記がなくなる）',
    ]);
  });

  it('候補づくりには、1行を1つの記録として、全体の長さを抑えずに渡す', () => {
    const problem = Array.from({ length: 30 }, (_, i) => ({ id: `p${i}`, item: `${i}番目の課題${'あ'.repeat(100)}` }));
    const records = charterRecords({ purpose: '目的の文', details: { lists: { problem } } });
    expect(records).toHaveLength(31);
    expect(records[0]).toMatch(/^いま困っていることと影響: 0番目の課題/);
    expect(records[30]).toBe('目的: 目的の文');
  });

  it('文章は、行と文ごとに分けて渡す。表の1行は分けない', () => {
    expect(charterRecords({ background: '【経緯】\n・4月に調査。5月に試算', details: { lists: { problem: [{ id: 'p', item: '転記が多い。月10件' }] } } })).toEqual([
      '背景: 【経緯】', '背景: ・4月に調査。', '背景: 5月に試算', 'いま困っていることと影響: 転記が多い。月10件',
    ]);
  });

  it('表の行を、保存の形によらずに読める', () => {
    const details = { purpose: { goals: [{ id: 'g', goal: '減らす' }] }, resources: { people: { asis: '3人' } }, lists: { outcome: [{ id: 'o', item: '早くなる' }] } };
    expect(charterRows(details, 'goals')).toMatchObject([{ id: 'g', goal: '減らす' }]);
    expect(charterRows(details, 'people')).toMatchObject([{ id: 'people', asis: '3人' }]);
    expect(charterRows(details, 'outcome')).toEqual([{ id: 'o', item: '早くなる', note: '' }]);
    expect(charterRows(null, 'money')).toEqual([]);
  });
});
