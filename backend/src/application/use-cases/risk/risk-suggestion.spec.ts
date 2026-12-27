import { collectRiskEvidence, meetingEvidence, toRiskSuggestions, withoutRefs, type RiskEvidence } from './risk-suggestion';

const NOW = new Date('2026-12-26T01:00:00Z'); // 日本時間 12/26
const day = (ymd: string) => new Date(`${ymd}T00:00:00Z`);

function fakePrisma(data: Record<string, unknown>) {
  const many = (key: string) => ({ findMany: jest.fn().mockResolvedValue(data[key] ?? []) });
  return {
    projectCharter: { findUnique: jest.fn().mockResolvedValue(data.projectCharter ?? null) },
    constraint: many('constraint'),
    gapItem: many('gapItem'),
    requirement: many('requirement'),
    inquiry: many('inquiry'),
    decision: many('decision'),
    task: many('task'),
    stakeholder: many('stakeholder'),
    screen: many('screen'),
    knowledgeDocument: many('knowledgeDocument'),
    meetingOccurrence: many('meetingOccurrence'),
  };
}
const collect = (data: Record<string, unknown>) => collectRiskEvidence(fakePrisma(data) as never, 'p1', NOW);

describe('collectRiskEvidence', () => {
  it('材料がなければ空', async () => {
    expect(await collect({})).toEqual([]);
  });

  it('種類ごとに、番号と出どころを付けて短い文にする', async () => {
    const found = await collect({
      projectCharter: { background: '紙の回付が多い', purpose: null, successCriteria: null, details: null },
      constraint: [
        { kind: 'CONSTRAINT', title: '本体は改造しない', description: null },
        { kind: 'ASSUMPTION', title: 'データは月次で届く', description: '担当に確認中' },
      ],
      gapItem: [{ businessArea: '見積', gapDescription: '根拠が残らない' }],
      requirement: [{ code: 'REQ-1', title: '1秒で検索できる' }],
      decision: [{ title: 'CSVで連携する', status: 'TENTATIVE' }, { title: '試験は6月', status: 'ACTIVE' }],
      stakeholder: [{ name: '田中', affiliation: '購買部', role: '部長', concern: '入力が増える' }],
      screen: [{ code: 'S1', name: '商談', openQuestions: ['承認の順番'] }],
    });
    expect(found.map((e) => [e.ref, e.source, e.text])).toEqual([
      ['E1', 'CHARTER', '背景: 紙の回付が多い'],
      ['E2', 'CONSTRAINT', '制約: 本体は改造しない'],
      ['E3', 'CONSTRAINT', '前提: データは月次で届く（担当に確認中）'],
      ['E4', 'GAP', '見積: 根拠が残らない'],
      ['E5', 'REQUIREMENT', 'REQ-1 1秒で検索できる'],
      ['E6', 'DECISION', '仮の決定: CSVで連携する'],
      ['E7', 'DECISION', '決定: 試験は6月'],
      ['E8', 'STAKEHOLDER', '田中（購買部・部長）の懸念: 入力が増える'],
      ['E9', 'SCREEN', 'S1 商談の未決事項: 承認の順番'],
    ]);
    expect(found[1].label).toBe('制約条件');
  });

  it('確認事項とタスクは、期限と日本時間の今日を比べて遅れを書く', async () => {
    const found = await collect({
      inquiry: [
        { title: '桁数は？', status: 'WAITING', dueDate: day('2026-12-25'), assumption: '10桁' },
        { title: '休日は？', status: 'DRAFT', dueDate: null, assumption: null },
      ],
      task: [
        { title: '移行', status: 'OPEN', dueDate: day('2026-12-20'), milestone: null, assigneeName: null, progress: 0 },
        { title: '要件の合意', status: 'IN_PROGRESS', dueDate: day('2026-12-26'), milestone: '要件定義完了', assigneeName: '佐藤', progress: 40 },
      ],
    });
    expect(found.map((e) => e.text)).toEqual([
      '桁数は？（回答待ち、期限 2026-12-25・過ぎている、想定: 10桁）',
      '休日は？（未送付）',
      '移行（期限 2026-12-20・過ぎている、進み 0%、担当が未定）',
      '要件の合意（節目: 要件定義完了、期限 2026-12-26、進み 40%、担当: 佐藤）',
    ]);
  });

  it('ナレッジの文書は、困りごと・未決・遅れが書かれた文だけを、文書名つきで拾う', async () => {
    const found = await collect({
      knowledgeDocument: [
        {
          title: '12/10 打ち合わせ',
          summary: '見積の進め方を話した。',
          contentText: [
            '# 決まったこと',
            '次回は来週に行う。',
            '- 単価の表は未確定で、1月に見直す',
            '| 項目 | 状況 |',
            '| 連携 | 仕様がまだ決まっていない |',
            '担当者が一人だけで、休むと止まるのが心配。良い点もある。',
            '- 単価の表は未確定で、1月に見直す',
          ].join('\n'),
        },
        { title: '用語集', summary: '言葉の説明', contentText: 'SFA は営業支援のこと。' },
        { title: '本文なし', summary: '移行の遅れを心配している', contentText: null },
      ],
    });
    expect(found.map((e) => [e.label, e.text])).toEqual([
      ['ナレッジ', '12/10 打ち合わせ: 単価の表は未確定で、1月に見直す'],
      ['ナレッジ', '12/10 打ち合わせ: 連携 / 仕様がまだ決まっていない'],
      ['ナレッジ', '12/10 打ち合わせ: 担当者が一人だけで、休むと止まるのが心配。'],
      ['ナレッジ', '本文なし: 移行の遅れを心配している'],
    ]);
  });

  it('議事録からも、手がかりの文を会議の名前と日付つきで拾う', async () => {
    const found = await collect({
      meetingOccurrence: [{ title: '定例', heldAt: day('2026-12-15'), decisions: '来週に決める。', nextActions: null, minutes: '順調です。\n担当が足りない。' }],
    });
    expect(found.map((e) => [e.source, e.label, e.text])).toEqual([['MEETING', '議事録', '定例（2026-12-15）: 担当が足りない。']]);
  });

  it('ナレッジは1つの文書に偏らせず、全体の行数を抑える', async () => {
    const lines = (n: number) => Array.from({ length: n }, (_, i) => `課題その${i}がある。`).join('\n');
    const found = await collect({
      knowledgeDocument: Array.from({ length: 40 }, (_, i) => ({ title: `文書${i}`, summary: null, contentText: lines(50) })),
    });
    expect(found).toHaveLength(120);
    expect(new Set(found.map((e) => e.text.split(':')[0])).size).toBe(40);
  });

  it('長い文は切り詰め、改行をならす', async () => {
    const [e] = await collect({ gapItem: [{ businessArea: 'A', gapDescription: `一行目\n${'あ'.repeat(500)}` }] });
    expect(e.text.startsWith('A: 一行目 あ')).toBe(true);
    expect(e.text.length).toBeLessThanOrEqual(201);
    expect(e.text.endsWith('…')).toBe(true);
  });
});

describe('withoutRefs（内部の番号を文に残さない）', () => {
  const evidence: RiskEvidence[] = [
    { ref: 'E1', source: 'INQUIRY', label: '確認事項', text: '桁数は？' },
    { ref: 'E2', source: 'TASK', label: 'タスク', text: '移行' },
    { ref: 'E3', source: 'TASK', label: 'タスク', text: 'E5の帳票とP3の画面を直す' },
    { ref: 'E5', source: 'GAP', label: 'GAP', text: '紙' },
  ];
  const people = [
    { ref: 'P1', name: '田中様' },
    { ref: 'P2', name: '品質管理課' },
    { ref: 'P3', name: '鈴木' },
  ];
  it.each([
    ['E1で未回答と書かれている', '確認事項で未回答と書かれている'],
    ['E1・E2・E3で決まっていない', '確認事項・タスクで決まっていない'],
    ['E2〜E3の担当が未定', 'タスクの担当が未定'],
    ['移行（E2）が1月末で、担当が未定（E1、E3）である', '移行が1月末で、担当が未定である'],
    ['P1田中様に聞く', '田中様に聞く'],
    ['P1とP2に確認する', '田中様と品質管理課に確認する'],
    ['P2品質管理課と決める', '品質管理課と決める'],
    ['P1(田中様)とP2（品質管理課）に知らせる', '田中様と品質管理課に知らせる'],
    ['P1(購買部)に聞く', '田中様(購買部)に聞く'],
    ['P1さんに聞く', '田中さんに聞く'],
    ['画面が多い（E1・E2など）。担当が未定（E2含む）', '画面が多い。担当が未定'],
    ['回答が遅い(E1の進み0%)', '回答が遅い(確認事項の進み0%)'],
  ])('%s', (before, after) => expect(withoutRefs(before, evidence, people)).toBe(after));

  it('番号ではない言葉や、記録そのものに出てくる記号は変えない', () => {
    const text = 'E2Eの試験、FR-E2、E99、E5の帳票、P3の画面、P9';
    expect(withoutRefs(text, evidence, people)).toBe(text);
    expect(withoutRefs(null, evidence, people)).toBeNull();
  });
});

describe('toRiskSuggestions', () => {
  const evidence: RiskEvidence[] = [
    { ref: 'E1', source: 'INQUIRY', label: '確認事項', text: '桁数は？' },
    { ref: 'E2', source: 'TASK', label: 'タスク', text: '移行' },
  ];
  const ctx = {
    evidence,
    categories: [{ id: 'c1', name: 'スケジュール' }],
    people: [{ ref: 'P1', id: 's1', name: '田中' }],
    existingEvents: ['すでに ある リスク'],
    count: 2,
  };
  const raw = {
    event: ' 回答が遅れ、移行が遅れるおそれがある ',
    reason: '回答待ちのまま期限が近い',
    evidence: ['E1', 'E99', 'E1'],
    riskType: 'THREAT',
    category: 'スケジュール',
    probability: 4,
    impact: 5,
    strategy: '軽減',
    responsePlan: '先に催促する',
    contingencyPlan: '',
    trigger: '返事が3日ない',
    owner: 'P1',
  };

  it('根拠の番号を、実際の記録に結び付ける', () => {
    expect(toRiskSuggestions([raw], ctx)).toEqual([
      {
        event: '回答が遅れ、移行が遅れるおそれがある',
        reason: '回答待ちのまま期限が近い',
        evidence: [{ source: 'INQUIRY', label: '確認事項', text: '桁数は？' }],
        riskType: 'THREAT',
        categoryId: 'c1',
        probabilityScore: 4,
        impactScore: 5,
        strategy: '軽減',
        responsePlan: '先に催促する',
        contingencyPlan: null,
        trigger: '返事が3日ない',
        ownerStakeholderId: 's1',
      },
    ]);
  });

  it('画面に出る文から、内部の番号を外す', () => {
    const [found] = toRiskSuggestions(
      [{
        ...raw, event: 'E1が遅れる', reason: 'E1が未回答', responsePlan: 'P1田中に聞く',
        contingencyPlan: 'P1に知らせる', trigger: 'E2が止まる',
      }],
      ctx,
    );
    expect(found).toMatchObject({
      event: '確認事項が遅れる', reason: '確認事項が未回答', responsePlan: '田中に聞く',
      contingencyPlan: '田中に知らせる', trigger: 'タスクが止まる',
    });
  });

  it('根拠のないもの・内容のないもの・登録済みと同じもの・重なるものは出さない', () => {
    const found = toRiskSuggestions(
      [
        { ...raw, evidence: ['E99'] },
        { ...raw, event: ' ' },
        { ...raw, event: 'すでにあるリスク' },
        raw,
        { ...raw },
        null,
        '文字',
      ],
      ctx,
    );
    expect(found).toHaveLength(1);
  });

  it('決まった値にないものは未設定にし、件数の上限を守る', () => {
    const odd = { ...raw, category: 'なぞ', probability: 9, impact: '3', strategy: '活用', owner: 'P9', riskType: 'X' };
    const found = toRiskSuggestions([odd, { ...raw, event: 'B' }, { ...raw, event: 'C' }], ctx);
    expect(found).toHaveLength(2);
    expect(found[0]).toMatchObject({
      riskType: 'THREAT', categoryId: null, probabilityScore: null, impactScore: null, strategy: null, ownerStakeholderId: null,
    });
    expect(toRiskSuggestions([{ ...odd, riskType: 'OPPORTUNITY' }], ctx)[0].strategy).toBe('活用');
  });
});

describe('meetingEvidence（1つの会議だけを読む）', () => {
  const meeting = { title: '定例', heldAt: day('2026-12-15'), agenda: null, decisions: '・CSVで連携する', nextActions: '田中が確かめる', minutes: '# 見積\n単価は順調。\n担当が足りない。' };

  it('決定と宿題は全部、議事録は文ごとに渡す', () => {
    expect(meetingEvidence(meeting).map((e) => [e.ref, e.source, e.text])).toEqual([
      ['E1', 'MEETING', '決定事項: CSVで連携する'],
      ['E2', 'MEETING', 'ネクストアクション: 田中が確かめる'],
      ['E3', 'MEETING', '見積'],
      ['E4', 'MEETING', '単価は順調。'],
      ['E5', 'MEETING', '担当が足りない。'],
    ]);
  });

  it('長い文字起こしは、手がかりのある文を優先して上限に収める', () => {
    const minutes = [...Array.from({ length: 400 }, (_, i) => `ふつうの発言その${i}です。`), '納期が間に合わないかもしれない。'].join('\n');
    const found = meetingEvidence({ ...meeting, decisions: null, nextActions: null, minutes });
    expect(found).toHaveLength(250);
    expect(found[found.length - 1].text).toContain('間に合わない');
  });

  it('全文（文字起こし）も読む。時刻は渡さない', () => {
    const found = meetingEvidence({ ...meeting, decisions: null, nextActions: null, minutes: '要約です。', transcript: '[00:01] 担当が足りないです。' });
    expect(found.map((e) => e.text)).toEqual(['要約です。', '担当が足りないです。']);
  });

  it('文章がなければ空', () => {
    expect(meetingEvidence({ ...meeting, decisions: ' ', nextActions: null, minutes: null })).toEqual([]);
  });
});
