import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ReadOnlyProvider } from '@/components/read-only-context';
import { pick, pickField } from '@/components/ui/pick-field.fixture';
import { BACKGROUND_SECTIONS } from '@/components/background/sections';
import { applyCharterPatch, normalizeDetails } from '@/lib/charter-details';
import { CHARTER_LISTS } from '@/lib/charter-lists';
import type { ProjectCharter } from '@/lib/pmbok';
import BackgroundPage from './page';

vi.mock('next/navigation', () => ({ useParams: () => ({ projectId: 'p1' }) }));
vi.mock('@/components/ui/manual-dialog', () => ({ ManualButton: () => null }));
vi.mock('@/components/io/ProjectBundleIo', () => ({ ProjectBundleIo: () => null }));

const LONG = '昔から入っている長い文章です。\n\n・1つ目\n・2つ目';
let saved: ProjectCharter | null;
let puts: unknown[];
let failNext: boolean;
let peopleFail: boolean;
let gaps: object[];
let madeGaps: object[];
let phases: Record<string, unknown>[];
let phaseSaves: [string, unknown][];

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

beforeEach(() => {
  puts = [];
  failNext = false;
  peopleFail = false;
  gaps = [];
  madeGaps = [];
  phases = [
    { id: 'ph1', name: '1年以内', legacyKey: 'Q', order: 0, period: '2026/04〜2027/03', budget: 18_000_000, budgetNote: null },
    { id: 'ph2', name: '3年以内', legacyKey: 'P2', order: 1, period: null, budget: null, budgetNote: null },
  ];
  phaseSaves = [];
  saved = null;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      if (url.endsWith('/charter') && init?.method === 'PUT') {
        const patch = JSON.parse(String(init.body));
        puts.push(patch);
        if (failNext) {
          failNext = false;
          return json({}, 500);
        }
        saved = applyCharterPatch(saved, patch);
        return json(saved);
      }
      if (url.endsWith('/charter')) return json(saved);
      if (url.endsWith('/charter/related')) {
        return json({ requirements: 4, gaps: 12, gapsOutOfScope: 2, constraints: 3, assumptions: 1, budgetConstraints: 1, milestones: 5, risks: 6, kpis: 7 });
      }
      if (url.endsWith('/stakeholders')) {
        return peopleFail ? json({}, 500) : json([
          { id: 's1', projectId: 'p1', name: '田中', affiliation: '購買部', order: 0 },
          { id: 's2', projectId: 'p1', name: '佐藤', order: 1 },
        ]);
      }
      if (url.endsWith('/gap-items')) {
        if (init?.method !== 'POST') return json(gaps);
        const body = JSON.parse(String(init.body));
        madeGaps.push(body);
        return json({ id: 'gap-new', ...body });
      }
      if (url.endsWith('/roadmap-phases')) return json(phases);
      if (url.includes('/roadmap-phases/') && init?.method === 'PATCH') {
        const id = url.split('/').at(-1)!;
        const patch = JSON.parse(String(init.body));
        phaseSaves.push([id, patch]);
        phases = phases.map((phase) => (phase.id === id ? { ...phase, ...patch } : phase));
        return json(phases.find((phase) => phase.id === id));
      }
      if (url.includes('/requirements')) return json([{ id: 'req-1', code: 'R-001', title: '在庫を1画面で見る' }]);
      return json([]);
    }),
  );
});
afterEach(() => vi.unstubAllGlobals());

async function open(canEdit = true) {
  render(
    <ReadOnlyProvider value={{ canEdit, level: canEdit ? 'EDIT' : 'VIEW', loading: false }}>
      <BackgroundPage />
    </ReadOnlyProvider>,
  );
  await screen.findByRole('navigation', { name: '記入状況' });
}

const cellOf = (name: string, row: number, col: number) =>
  within(within(screen.getByRole('grid', { name })).getAllByRole('row')[row]).getAllByRole('gridcell')[col];

describe('背景・目的ページ', () => {
  it('昔の文章（details が null）をそのまま見せ、開いただけでは何も保存しない', async () => {
    saved = { ...applyCharterPatch(null, { background: LONG, scopeIn: '調達' }), details: null };
    await open();
    const box = screen.getByLabelText('背景のまとめの文章');
    expect(box).toHaveValue(LONG);
    await userEvent.click(box);
    await userEvent.tab();
    expect(puts).toEqual([]);
    expect(screen.queryByLabelText('きっかけ・経緯の文章')).toBeNull();
    expect(screen.getByRole('region', { name: '記入済みの文章' })).toHaveTextContent('範囲調達');
  });

  it('まとめと小項目は、どれも1件1行のリスト。書いた行だけを保存し、昔の文章には触れない', async () => {
    saved = applyCharterPatch(null, { background: LONG });
    await open();
    for (const { label } of CHARTER_LISTS) expect(screen.getByRole('grid', { name: label })).toBeInTheDocument();
    await userEvent.click(cellOf('今取り組む理由', 1, 0));
    await userEvent.keyboard('3月に退職{Tab}続けられない{Enter}');
    await waitFor(() => expect(normalizeDetails(saved?.details).lists.whyNow).toMatchObject([{ item: '3月に退職', note: '続けられない' }]));
    expect(puts.every((put) => Object.keys((put as { details: object }).details).join() === 'lists')).toBe(true);
    expect(saved?.background).toBe(LONG);
  });

  it('経緯の時期は、パネルで選べる。リストの行も、削除して元に戻せる', async () => {
    saved = applyCharterPatch(null, { details: { lists: { trigger: [{ id: 't1', item: '調査' }] } } });
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    await open();
    await userEvent.dblClick(cellOf('きっかけ・経緯', 1, 0));
    await userEvent.click(await within(screen.getByRole('dialog', { name: '1行目の時期' })).findByRole('button', { name: /1年以内/ }));
    await waitFor(() => expect(puts).toEqual([{ details: { lists: { trigger: [{ id: 't1', timing: '2026/04〜2027/03' }] } } }]));
    await userEvent.keyboard('{Escape}');
    await userEvent.click(within(screen.getByRole('grid', { name: 'きっかけ・経緯' })).getByRole('button', { name: '1行目を削除' }));
    await userEvent.click(screen.getByRole('checkbox', { name: '削除済みを除く' }));
    await userEvent.click(screen.getByRole('button', { name: '「調査」を復元' }));
    await waitFor(() => expect(normalizeDetails(saved?.details).lists.trigger).toHaveLength(1));
  });

  it('前からの文章は、1つずつでも、まとめてでもリストに変換できる', async () => {
    saved = applyCharterPatch(null, { background: LONG, purpose: '業務: 写さない', details: { background: { trigger: '2026年4月 調査' } } });
    await open();
    await userEvent.click(within(screen.getByRole('region', { name: '記入済みのきっかけ・経緯' })).getByRole('button', { name: 'リストに変換' }));
    await waitFor(() => expect(puts).toHaveLength(1));
    expect(cellOf('きっかけ・経緯', 1, 0)).toHaveTextContent('2026/04');
    expect(saved?.background).toBe(LONG);
    await userEvent.click(screen.getByRole('button', { name: 'すべてリストに変換' }));
    await waitFor(() => expect(puts).toHaveLength(2));
    expect(saved).toMatchObject({ background: null, purpose: null });
    expect(normalizeDetails(saved?.details).lists).toMatchObject({
      backgroundSummary: [{ item: '昔から入っている長い文章です。' }, { item: '1つ目' }, { item: '2つ目' }],
      purposeSummary: [{ topic: '業務', item: '写さない' }],
    });
    expect(screen.queryByRole('button', { name: /リストに変換/ })).toBeNull();
  });

  it('左のメニューに出す場所が、すべてページにある', async () => {
    await open();
    const ids = BACKGROUND_SECTIONS.flatMap(({ id, children = [] }) => [id, ...children.map((child) => child.id)]);
    await waitFor(() => expect(ids.filter((id) => !document.getElementById(id))).toEqual([]));
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('予算の補足・スポンサー・承認者を編集できる。空にすると null を送る', async () => {
    saved = applyCharterPatch(null, { budgetNote: '来期' });
    await open();
    await userEvent.clear(screen.getByLabelText('予算の補足'));
    await userEvent.tab();
    await pick('スポンサー', /田中/);
    await pick('承認者', /田中/);
    await waitFor(() => expect(puts).toEqual([{ budgetNote: null }, { sponsorStakeholderId: 's1' }, { approverStakeholderId: 's1' }]));
  });

  it('スコープは、実施することと対象外を行で書く表', async () => {
    await open();
    await userEvent.click(cellOf('スコープ', 1, 0));
    fireEvent.paste(document.activeElement!, { clipboardData: { getData: () => '実施\t在庫の業務\t倉庫2か所\n対象外\t販売管理\t来期に検討' } });
    await waitFor(() => expect(puts).toHaveLength(1));
    expect(normalizeDetails(saved?.details).scope).toMatchObject([
      { kind: 'IN', item: '在庫の業務', note: '倉庫2か所' },
      { kind: 'OUT', item: '販売管理', note: '来期に検討' },
    ]);
    expect(cellOf('スコープ', 2, 0)).toHaveTextContent('対象外');
    expect(within(screen.getByRole('navigation', { name: '記入状況' })).getByRole('link', { name: /スコープ/ })).toHaveTextContent('2/2');
  });

  it('スコープの行を、要求につなげる', async () => {
    saved = applyCharterPatch(null, { details: { scope: { items: [{ id: 's1', item: '在庫' }] } } });
    await open();
    await userEvent.dblClick(cellOf('スコープ', 1, 3));
    const dialog = within(await screen.findByRole('dialog'));
    await userEvent.click(dialog.getByRole('option', { name: /在庫を1画面で見る/ }));
    await userEvent.click(dialog.getByRole('button', { name: '決定（1件）' }));
    await waitFor(() => expect(puts).toEqual([{ details: { scope: { items: [{ id: 's1', requirementIds: ['req-1'] }] } } }]));
    expect(cellOf('スコープ', 1, 3)).toHaveTextContent('R-001');
  });

  it('前から書いてある範囲・対象外の文章は、1回で表に移せる', async () => {
    saved = applyCharterPatch(null, { scopeIn: '・調達\n・在庫', scopeOut: '会計' });
    await open();
    await userEvent.click(screen.getByRole('button', { name: '表に移動' }));
    await waitFor(() => expect(puts).toHaveLength(1));
    expect(puts[0]).toMatchObject({ scopeIn: null, scopeOut: null });
    expect(normalizeDetails(saved?.details).scope.map(({ kind, item }) => [kind, item])).toEqual([['IN', '調達'], ['IN', '在庫'], ['OUT', '会計']]);
    expect(screen.queryByRole('region', { name: '記入済みの文章' })).toBeNull();
  });

  it('予算は、ロードマップのフェーズごとに入れる。合計も出す', async () => {
    await open();
    await waitFor(() => expect(cellOf('予算', 1, 2)).toHaveTextContent('1,800万円'));
    await userEvent.click(cellOf('予算', 2, 2));
    await userEvent.keyboard('240万{Enter}');
    await waitFor(() => expect(phaseSaves).toEqual([['ph2', { budget: 2_400_000 }]]));
    expect(cellOf('予算', 2, 2)).toHaveTextContent('240万円');
    expect(screen.getByRole('grid', { name: '予算' })).toHaveTextContent('合計2,040万円');
    // 金額として読めない文字は、送らずに知らせる
    await userEvent.click(cellOf('予算', 2, 2));
    await userEvent.keyboard('未定{Enter}');
    expect(await screen.findByRole('alert')).toHaveTextContent('「未定」は、金額として読み取れません');
    expect(phaseSaves).toHaveLength(1);
  });

  it('時期は、右側のパネルで選ぶ。ロードマップのフェーズの時期も選べる', async () => {
    saved = applyCharterPatch(null, { details: { success: { criteria: [{ id: 'c1', criterion: 'ミス2件以下' }] } } });
    await open();
    await userEvent.dblClick(cellOf('成功基準の表', 1, 3));
    const panel = within(screen.getByRole('dialog', { name: '1行目の時期' }));
    await userEvent.click(await panel.findByRole('button', { name: /1年以内/ }));
    await waitFor(() => expect(puts).toEqual([{ details: { success: { criteria: [{ id: 'c1', timing: '2026/04〜2027/03' }] } } }]));
    expect(cellOf('成功基準の表', 1, 3)).toHaveTextContent('2026/04〜2027/03');
  });

  it('削除した行は、「削除済みを除く」を外すと見え、元に戻せる', async () => {
    saved = applyCharterPatch(null, { details: { purpose: { goals: [{ id: 'g1', goal: 'ミスを減らす', target: '2件' }, { id: 'g2', goal: '早くする' }] } } });
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    await open();
    await userEvent.click(within(screen.getByRole('grid', { name: '数値目標' })).getByRole('button', { name: '1行目を削除' }));
    await waitFor(() => expect(puts).toHaveLength(1));
    expect(screen.queryByText('ミスを減らす')).toBeNull();
    await userEvent.click(screen.getByRole('checkbox', { name: '削除済みを除く' }));
    expect(screen.getByRole('grid', { name: '数値目標' })).toHaveTextContent('目標値: 2件');
    await userEvent.click(screen.getByRole('button', { name: '「ミスを減らす」を復元' }));
    await waitFor(() => expect(puts.at(-1)).toEqual({ details: { purpose: { goals: [{ id: 'g1', deleted: false }] } } }));
    expect(cellOf('数値目標', 1, 0)).toHaveTextContent('ミスを減らす');
  });

  const resourceCell = (name: string, row: number, col: number) =>
    within(within(screen.getByRole('grid', { name })).getAllByRole('row')[row]).getAllByRole('gridcell')[col];

  it('人・もの・金は、それぞれ何行でも書ける表。前に書いた文章は1行目に出る', async () => {
    saved = { ...applyCharterPatch(null, {}), details: { resources: { people: { asis: '3人' } } } };
    await open();
    for (const name of ['人', 'もの', '金', '数値目標', '成功基準の表']) expect(screen.getByRole('grid', { name })).toBeInTheDocument();
    expect(resourceCell('人', 1, 1)).toHaveTextContent('3人');
    await userEvent.click(resourceCell('金', 1, 0));
    fireEvent.paste(document.activeElement!, { clipboardData: { getData: () => '初期費用\t1,100万円\t1,800万円\t700万円\n保守\t0円\t240万円\t240万円' } });
    await waitFor(() => expect(puts).toHaveLength(1));
    expect(normalizeDetails(saved?.details).resources.money).toMatchObject([
      { topic: '初期費用', asis: '1,100万円', tobe: '1,800万円', gap: '700万円' },
      { topic: '保守', asis: '0円', tobe: '240万円', gap: '240万円' },
    ]);
  });

  it('箇条書きで書いてある行は、ボタンで行に分けられる', async () => {
    saved = applyCharterPatch(null, { details: { resources: { assets: { rows: [{ id: 'r1', asis: '・紙\n・Excel', tobe: '・画面\n・写さない' }, { id: 'r2', asis: '1つ' }] } } } });
    await open();
    const buttons = within(screen.getByRole('grid', { name: 'もの' })).getAllByRole('button', { name: '行に分割' });
    expect(buttons).toHaveLength(1);
    await userEvent.click(buttons[0]);
    await waitFor(() => expect(puts).toHaveLength(1));
    expect(normalizeDetails(saved?.details).resources.assets.map(({ asis, tobe }) => [asis, tobe])).toEqual([['紙', '画面'], ['Excel', '写さない'], ['1つ', '']]);
  });

  it('分けられる行がいくつかあれば、まとめて分けられる', async () => {
    saved = applyCharterPatch(null, { details: { resources: { people: { rows: [{ id: 'r1', topic: '体制', asis: '3人。残業が多い。' }, { id: 'r2', asis: '・A\n・B' }, { id: 'r3', asis: '1つ' }] } } } });
    await open();
    await userEvent.click(screen.getByRole('button', { name: '2行をまとめて分割' }));
    await waitFor(() => expect(puts).toHaveLength(1));
    expect(normalizeDetails(saved?.details).resources.people.map(({ topic, asis }) => [topic, asis])).toEqual([['体制', '3人。'], ['体制', '残業が多い。'], ['', 'A'], ['', 'B'], ['', '1つ']]);
  });

  it('行を GAP 一覧の項目につなげる。新しく足すこともできる', async () => {
    gaps = [{ id: 'gap-1', businessArea: '在庫の画面', gapDescription: '画面がない' }, { id: 'gap-2', businessArea: '研修', gapDescription: null }];
    saved = applyCharterPatch(null, { details: { resources: { people: { rows: [{ id: 'r1', topic: '体制', asis: '3人', tobe: '5人', gap: '2人' }] } } } });
    await open();
    await userEvent.dblClick(resourceCell('人', 1, 4));
    const dialog = within(await screen.findByRole('dialog'));
    await userEvent.click(dialog.getByRole('option', { name: /研修/ }));
    await userEvent.click(dialog.getByRole('button', { name: '決定（1件）' }));
    await waitFor(() => expect(normalizeDetails(saved?.details).resources.people[0].gapItemIds).toEqual(['gap-2']));
    expect(resourceCell('人', 1, 4)).toHaveTextContent('研修');
    // つないであるものは、足すボタンを出さない
    expect(screen.queryByRole('button', { name: 'GAP一覧に追加して紐付け' })).not.toBeInTheDocument();
  });

  it('GAP一覧に無い行を、種類ごとにまとめて足せる。つないである行と、差を書いていない行はそのまま', async () => {
    gaps = [{ id: 'gap-2', businessArea: '教育', gapDescription: '時間' }];
    saved = applyCharterPatch(null, { details: { resources: { people: { rows: [
      { id: 'r1', topic: '体制', gap: '2人' }, { id: 'r2', topic: '技能', gap: '研修' }, { id: 'r3', topic: '採用', asis: '年1人' }, { id: 'r4', topic: '教育', gap: '時間', gapItemIds: ['gap-2'] },
    ] } } } });
    await open();
    await userEvent.click(await screen.findByRole('button', { name: 'GAP一覧に一括追加' }));
    await waitFor(() => expect(normalizeDetails(saved?.details).resources.people.map(({ gapItemIds }) => gapItemIds.length)).toEqual([1, 1, 0, 1]));
    expect(madeGaps.map((gap) => (gap as { businessArea: string }).businessArea)).toEqual(['体制', '技能']);
    await waitFor(() => expect(screen.queryByRole('button', { name: 'GAP一覧に一括追加' })).toBeNull());
  });

  it('GAP から、1行でも、種類ごとでも、タスクを作る画面を開ける', async () => {
    saved = applyCharterPatch(null, { details: { resources: { people: { rows: [{ id: 'r1', topic: '体制', gap: '2人不足' }, { id: 'r2', topic: '技能', gap: '研修' }] } } } });
    await open();
    await userEvent.click((await screen.findAllByRole('button', { name: 'タスクを作成' }))[1]);
    const dialog = within(await screen.findByRole('dialog'));
    expect(await dialog.findByDisplayValue('技能：研修')).toBeInTheDocument();
    expect(dialog.queryByDisplayValue('体制：2人不足')).toBeNull();
    await userEvent.click(dialog.getByRole('button', { name: 'キャンセル' }));
    await userEvent.click(screen.getByRole('button', { name: 'タスクを一括作成' }));
    expect(await screen.findByDisplayValue('体制：2人不足')).toBeInTheDocument();
  });

  it('候補は、実現すること・数値目標・成功基準・人もの金の見出しから開き、選んだ記入例が表に入る', async () => {
    await open();
    expect(screen.getAllByRole('button', { name: '候補' })).toHaveLength(4);
    await userEvent.click(within(document.getElementById('goals')!).getByRole('button', { name: '候補' }));
    await userEvent.click(screen.getByRole('checkbox', { name: /入力にかかる時間を減らす/ }));
    await userEvent.click(screen.getByRole('button', { name: '1件を追加' }));
    await waitFor(() => expect(normalizeDetails(saved?.details).purpose.goals).toMatchObject([{ goal: '入力にかかる時間を減らす' }]));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('「GAP一覧に足してつなぐ」は、行の中身で項目を作り、その行につなぐ', async () => {
    saved = applyCharterPatch(null, { details: { resources: { people: { rows: [{ id: 'r1', topic: '体制', asis: '3人', tobe: '5人', gap: '2人' }] } } } });
    await open();
    await userEvent.click(screen.getByRole('button', { name: 'GAP一覧に追加して紐付け' }));
    await waitFor(() => expect(normalizeDetails(saved?.details).resources.people[0].gapItemIds).toEqual(['gap-new']));
    expect(madeGaps).toEqual([{ businessArea: '体制', asisDescription: '3人', tobeDescription: '5人', gapDescription: '2人' }]);
    expect(resourceCell('人', 1, 4)).toHaveTextContent('体制');
  });

  it('つないだGAPは、業務・項目が同じでも、差の文で見分けられる', async () => {
    saved = applyCharterPatch(null, { details: { resources: { people: { rows: [{ id: 'r1', asis: '3人', gap: '2人たりない' }] } } } });
    await open();
    await userEvent.click(screen.getByRole('button', { name: 'GAP一覧に追加して紐付け' }));
    await waitFor(() => expect(resourceCell('人', 1, 4)).toHaveTextContent('人：2人たりない'));
  });

  const criteria = () => screen.getByRole('grid', { name: '成功基準の表' });
  const cellIn = (row: number, col: number) =>
    within(within(criteria()).getAllByRole('row')[row]).getAllByRole('gridcell')[col];

  it('成功基準の表に Excel から貼ると、判定する人は登録済みの人に紐付き、1回で保存される', async () => {
    await open();
    await userEvent.click(cellIn(1, 0));
    fireEvent.paste(document.activeElement!, {
      clipboardData: { getData: () => 'ミス2件以下\t月次集計\t田中、監査役\t3月\n残業なし\t勤怠\t佐藤\t4月' },
    });
    await waitFor(() => expect(puts).toHaveLength(1));
    const rows = normalizeDetails(saved?.details).success.criteria;
    expect(rows).toMatchObject([
      { criterion: 'ミス2件以下', method: '月次集計', judge: '監査役', judgeIds: ['s1'], timing: '3月' },
      { criterion: '残業なし', judge: '', judgeIds: ['s2'] },
    ]);
    expect(cellIn(1, 2)).toHaveTextContent('田中監査役');
  });

  it('判定する人は、ステークホルダー管理に登録した人から選べる', async () => {
    saved = applyCharterPatch(null, {
      details: { success: { criteria: [{ id: 'c1', criterion: 'ミス2件以下', judge: '購買部長', judgeIds: ['s2'] }] } },
    });
    await open();
    await userEvent.click(cellIn(1, 2));
    await userEvent.click(screen.getByRole('button', { name: '1行目の判定者を選択' }));
    const panel = within(await screen.findByRole('dialog', { name: '1行目の判定者' }));
    expect(panel.getByRole('checkbox', { name: /佐藤/ })).toBeChecked();
    expect(panel.getByLabelText('未登録の相手')).toHaveValue('購買部長');
    expect(panel.getByRole('link', { name: /ステークホルダー管理/ })).toHaveAttribute('href', '/dashboard/projects/p1/stakeholder-management');
    await userEvent.type(panel.getByLabelText('名前・所属・役割で検索'), '購買');
    expect(panel.queryByRole('checkbox', { name: /佐藤/ })).toBeNull();
    // 選んだら、その場で保存する
    await userEvent.click(panel.getByRole('checkbox', { name: /田中/ }));
    await userEvent.clear(panel.getByLabelText('未登録の相手'));
    await userEvent.tab();
    const change = (over: object) => ({ details: { success: { criteria: [{ id: 'c1', ...over }] } } });
    await waitFor(() => expect(puts).toEqual([change({ judgeIds: ['s2', 's1'] }), change({ judge: '' })]));
    // 開いたまま、次の行へ移れる
    await userEvent.click(cellIn(2, 2));
    expect(screen.getByRole('dialog', { name: '2行目の判定者' })).toBeInTheDocument();
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('人の一覧が読めないときは、選んであった人を消さないよう、判定する人は文字だけを扱う', async () => {
    peopleFail = true;
    saved = applyCharterPatch(null, {
      details: { success: { criteria: [{ id: 'c1', criterion: 'x', judge: '監査役', judgeIds: ['s1'] }] } },
    });
    await open();
    await userEvent.click(cellIn(1, 2));
    await userEvent.keyboard('社長{Enter}');
    await waitFor(() => expect(puts).toEqual([{ details: { success: { criteria: [{ id: 'c1', judge: '社長' }] } } }]));
    expect(normalizeDetails(saved?.details).success.criteria[0].judgeIds).toEqual(['s1']);
  });

  it('ステークホルダーの追加と編集はここではせず、専用の画面へ案内する', async () => {
    await open();
    expect(screen.queryByRole('button', { name: '人を追加' })).toBeNull();
    expect(screen.queryByLabelText('田中の役割')).toBeNull();
    expect(screen.getByRole('link', { name: /ステークホルダー管理を開く（2人）/ })).toHaveAttribute(
      'href',
      '/dashboard/projects/p1/stakeholder-management',
    );
  });

  it('記入のようすが、書くたびに変わる', async () => {
    await open();
    const nav = screen.getByRole('navigation', { name: '記入状況' });
    expect(within(nav).getByRole('link', { name: /人・もの・金/ })).toHaveTextContent('0/9');
    await userEvent.click(resourceCell('人', 1, 1));
    await userEvent.keyboard('2人{Enter}');
    await waitFor(() =>
      expect(within(nav).getByRole('link', { name: /人・もの・金/ })).toHaveTextContent('1/9'),
    );
  });

  it('保存に失敗したら赤い帯で知らせ、書いた文章を残し、もう一度保存できる', async () => {
    saved = applyCharterPatch(null, { purpose: '前の文。' });
    await open();
    failNext = true;
    const box = screen.getByLabelText('目的のまとめの文章');
    await userEvent.type(box, '消えては困る');
    await userEvent.tab();
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('背景・目的の保存に失敗しました');
    expect(box).toHaveValue('前の文。消えては困る');
    await userEvent.click(within(alert).getByRole('button', { name: '再保存' }));
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
    expect(saved?.purpose).toBe('前の文。消えては困る');
  });

  it('読み込めなかったときは、空の入力欄を出さない', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => json({}, 500)));
    render(<BackgroundPage />);
    expect(await screen.findByRole('alert')).toHaveTextContent('背景・目的の読込に失敗しました');
    expect(screen.queryByRole('grid')).toBeNull();
  });

  it('他の画面で管理している項目は、件数とリンクだけを出す', async () => {
    await open();
    const link = await screen.findByRole('link', { name: /主なリスク.*6件/ });
    expect(link).toHaveAttribute('href', '/dashboard/projects/p1/risk-management');
    expect(screen.getByRole('link', { name: /GAP（課題）.*12件（うちスコープ外 2件）/ })).toBeInTheDocument();
  });

  it('閲覧だけの権限では、読めるが書けない', async () => {
    saved = applyCharterPatch(null, { background: LONG });
    await open(false);
    expect(screen.getByLabelText('背景のまとめの文章')).toBeDisabled();
    expect(screen.getByLabelText('背景のまとめの文章')).toHaveValue(LONG);
    expect(screen.queryByRole('button', { name: /リストに変換/ })).toBeNull();
    expect(pickField('スポンサー')).toBeDisabled();
    expect(screen.queryByRole('grid', { name: 'スコープ' })).toBeNull();
    // 予算は、フェーズの表を読めるだけ
    expect(within(await screen.findByRole('grid', { name: '予算' })).queryByRole('textbox')).toBeNull();
  });
});
