import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ReadOnlyProvider } from '@/components/read-only-context';
import { pick, pickField } from '@/components/ui/pick-field.fixture';
import { applyCharterPatch, normalizeDetails } from '@/lib/charter-details';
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

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

beforeEach(() => {
  puts = [];
  failNext = false;
  peopleFail = false;
  gaps = [];
  madeGaps = [];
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
  await screen.findByLabelText('背景のまとめ');
}

describe('背景・目的ページ', () => {
  it('昔の文章（details が null）をそのまま見せ、開いただけでは何も保存しない', async () => {
    saved = { ...applyCharterPatch(null, { background: LONG, scopeIn: '調達' }), details: null };
    await open();
    const box = screen.getByLabelText('背景のまとめ');
    expect(box).toHaveValue(LONG);
    await userEvent.click(box);
    await userEvent.tab();
    expect(puts).toEqual([]);
    expect(screen.getByLabelText('きっかけ・経緯')).toHaveValue('');
    expect(screen.getByLabelText('範囲')).toHaveValue('調達');
  });

  it('小項目を書くと、その項目だけを保存し、昔の文章には触れない', async () => {
    saved = applyCharterPatch(null, { background: LONG });
    await open();
    await userEvent.type(screen.getByLabelText('なぜ今やるのか'), '3月に退職');
    await userEvent.tab();
    await waitFor(() => expect(puts).toEqual([{ details: { background: { whyNow: '3月に退職' } } }]));
    expect(saved?.background).toBe(LONG);
  });

  it('範囲・対象外・予算・スポンサー・承認者を編集できる。空にすると null を送る', async () => {
    saved = applyCharterPatch(null, { scopeOut: '販売管理' });
    await open();
    await userEvent.clear(screen.getByLabelText('対象外'));
    await userEvent.tab();
    await userEvent.type(screen.getByLabelText('予算'), '1,800万円');
    await userEvent.tab();
    await pick('スポンサー', /田中/);
    await pick('承認者', /田中/);
    await waitFor(() =>
      expect(puts).toEqual([
        { scopeOut: null },
        { budgetNote: '1,800万円' },
        { sponsorStakeholderId: 's1' },
        { approverStakeholderId: 's1' },
      ]),
    );
  });

  const resourceCell = (name: string, row: number, col: number) =>
    within(within(screen.getByRole('grid', { name })).getAllByRole('row')[row]).getAllByRole('gridcell')[col];

  it('人・もの・金は、それぞれ何行でも書ける表。前に書いた文章は1行目に出る', async () => {
    saved = { ...applyCharterPatch(null, {}), details: { resources: { people: { asis: '3人' } } } };
    await open();
    for (const name of ['人', 'もの', '金', '測れる目標', '成功基準の表']) expect(screen.getByRole('grid', { name })).toBeInTheDocument();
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
    const buttons = within(screen.getByRole('grid', { name: 'もの' })).getAllByRole('button', { name: '箇条書きを行に分ける' });
    expect(buttons).toHaveLength(1);
    await userEvent.click(buttons[0]);
    await waitFor(() => expect(puts).toHaveLength(1));
    expect(normalizeDetails(saved?.details).resources.assets.map(({ asis, tobe }) => [asis, tobe])).toEqual([['紙', '画面'], ['1つ', ''], ['Excel', '写さない']]);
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
    expect(screen.queryByRole('button', { name: 'GAP一覧に足してつなぐ' })).not.toBeInTheDocument();
  });

  it('「GAP一覧に足してつなぐ」は、行の中身で項目を作り、その行につなぐ', async () => {
    saved = applyCharterPatch(null, { details: { resources: { people: { rows: [{ id: 'r1', topic: '体制', asis: '3人', tobe: '5人', gap: '2人' }] } } } });
    await open();
    await userEvent.click(screen.getByRole('button', { name: 'GAP一覧に足してつなぐ' }));
    await waitFor(() => expect(normalizeDetails(saved?.details).resources.people[0].gapItemIds).toEqual(['gap-new']));
    expect(madeGaps).toEqual([{ businessArea: '体制', asisDescription: '3人', tobeDescription: '5人', gapDescription: '2人' }]);
    expect(resourceCell('人', 1, 4)).toHaveTextContent('体制');
  });

  it('つないだGAPは、業務・項目が同じでも、差の文で見分けられる', async () => {
    saved = applyCharterPatch(null, { details: { resources: { people: { rows: [{ id: 'r1', asis: '3人', gap: '2人たりない' }] } } } });
    await open();
    await userEvent.click(screen.getByRole('button', { name: 'GAP一覧に足してつなぐ' }));
    await waitFor(() => expect(resourceCell('人', 1, 4)).toHaveTextContent('人：2人たりない'));
  });

  const criteria = () => screen.getByRole('grid', { name: '成功基準の表' });
  const cellIn = (row: number, col: number) =>
    within(within(criteria()).getAllByRole('row')[row]).getAllByRole('gridcell')[col];

  it('成功基準の表に Excel から貼ると、判定する人は登録済みの人に紐づき、1回で保存される', async () => {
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
    await userEvent.click(screen.getByRole('button', { name: '1行目の判定する人を選ぶ' }));
    const dialog = within(await screen.findByRole('dialog', { name: '1行目の判定する人' }));
    expect(dialog.getByRole('checkbox', { name: /佐藤/ })).toBeChecked();
    expect(dialog.getByLabelText('登録していない相手')).toHaveValue('購買部長');
    expect(dialog.getByRole('link', { name: /ステークホルダー管理/ })).toHaveAttribute(
      'href',
      '/dashboard/projects/p1/stakeholder-management',
    );
    await userEvent.type(dialog.getByLabelText('名前・所属・役割で探す'), '購買');
    expect(dialog.queryByRole('checkbox', { name: /佐藤/ })).toBeNull();
    await userEvent.click(dialog.getByRole('checkbox', { name: /田中/ }));
    await userEvent.clear(dialog.getByLabelText('登録していない相手'));
    await userEvent.click(dialog.getByRole('button', { name: '決める' }));
    await waitFor(() =>
      expect(puts).toEqual([
        { details: { success: { criteria: [{ id: 'c1', judge: '', judgeIds: ['s2', 's1'] }] } } },
      ]),
    );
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
    const nav = screen.getByRole('navigation', { name: '記入のようす' });
    expect(within(nav).getByRole('link', { name: /人・もの・金/ })).toHaveTextContent('0/9');
    await userEvent.click(resourceCell('人', 1, 1));
    await userEvent.keyboard('2人{Enter}');
    await waitFor(() =>
      expect(within(nav).getByRole('link', { name: /人・もの・金/ })).toHaveTextContent('1/9'),
    );
  });

  it('保存に失敗したら赤い帯で知らせ、書いた文章を残し、もう一度保存できる', async () => {
    await open();
    failNext = true;
    const box = screen.getByLabelText('目的のまとめ');
    await userEvent.type(box, '消えては困る');
    await userEvent.tab();
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('背景・目的の保存に失敗しました');
    expect(box).toHaveValue('消えては困る');
    await userEvent.click(within(alert).getByRole('button', { name: 'もう一度保存' }));
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
    expect(saved?.purpose).toBe('消えては困る');
  });

  it('読み込めなかったときは、空の入力欄を出さない', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => json({}, 500)));
    render(<BackgroundPage />);
    expect(await screen.findByRole('alert')).toHaveTextContent('背景・目的の読み込みに失敗しました');
    expect(screen.queryByLabelText('背景のまとめ')).toBeNull();
  });

  it('ほかの画面で管理している項目は、件数とリンクだけを出す', async () => {
    await open();
    const link = await screen.findByRole('link', { name: /主なリスク.*6件/ });
    expect(link).toHaveAttribute('href', '/dashboard/projects/p1/risk-management');
    expect(screen.getByRole('link', { name: /GAP（課題）.*12件（うちスコープ外 2件）/ })).toBeInTheDocument();
  });

  it('閲覧だけの権限では、読めるが書けない', async () => {
    saved = applyCharterPatch(null, { background: LONG });
    await open(false);
    expect(screen.getByLabelText('背景のまとめ')).toBeDisabled();
    expect(screen.getByLabelText('背景のまとめ')).toHaveValue(LONG);
    expect(pickField('スポンサー')).toBeDisabled();
    expect(screen.queryByRole('grid')).toBeNull();
  });
});
