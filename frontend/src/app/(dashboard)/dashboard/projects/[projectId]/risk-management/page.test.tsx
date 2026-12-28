import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ReadOnlyProvider } from '@/components/read-only-context';
import { pick } from '@/components/ui/pick-field.fixture';
import RiskManagementPage from './page';

vi.mock('next/navigation', () => ({ useParams: () => ({ projectId: 'p1' }) }));
vi.mock('@/components/ui/manual-dialog', () => ({ ManualButton: () => null }));
vi.mock('@/components/io/FeatureSectionIo', () => ({ FeatureSectionIo: () => null }));

type Row = Record<string, unknown> & { id: string };
const row = (id: string, patch = {}): Row => ({
  id, projectId: 'p1', event: id, type: 'リスク', order: 0, lifecycle: 'RESPONDING', responsePlan: '手を打つ',
  probabilityScore: 2, impactScore: 2, ownerStakeholderId: 's1', riskType: 'THREAT', ...patch,
});
const CANDIDATE = {
  event: '回答が遅れ、移行が遅れるおそれがある', reason: '回答待ちのまま期限が近い',
  evidence: [{ source: 'INQUIRY', label: '確認事項', text: '桁数は？（回答待ち）' }],
  riskType: 'THREAT', categoryId: 'c1', probabilityScore: 4, impactScore: 5, strategy: '軽減',
  responsePlan: '先に催促する', contingencyPlan: null, trigger: null, ownerStakeholderId: 's1',
};

let risks: Row[];
let sent: Array<[string, string, Record<string, unknown>]>;
let suggest: () => Response;
let failCreate: string | null;
let gone: { model: string; id: string; name: string; status: string }[];
let signs: unknown[];
let fills: unknown;
const SIGN = {
  key: 'task-overdue', title: '期限切れのタスクがある', count: 6, items: [{ text: '設計（期限 2026-12-20、進み 0%）', path: 'tasks/t1' }],
  firstStep: '担当の人に、あと何日かかるかを聞く。', registeredRiskId: null,
  risk: { event: '後ろの作業まで遅れるおそれがある', probabilityScore: 4, impactScore: 3, strategy: '軽減', responsePlan: '1件ずつ見る', contingencyPlan: '日程をずらす', trigger: '減らない', categoryId: 'c1' },
};
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

beforeEach(() => {
  risks = [];
  sent = [];
  failCreate = null;
  gone = [{ model: 'risk', id: 'g1', name: '担当が辞める', status: '2026-12-20に人が削除' }];
  signs = [];
  fills = { fills: [], remaining: 0 };
  suggest = () =>
    json({
      suggestions: [CANDIDATE, { ...CANDIDATE, event: '担当者が足りなくなるおそれがある', evidence: [{ source: 'TASK', label: 'タスク', text: '移行（担当者が未定）' }] }],
      sources: [{ label: '確認事項', count: 22 }, { label: 'タスク', count: 6 }],
    });
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      const path = String(url).replace(/^.*\/api/, '').replace(/\?model=risk$/, '');
      const method = init?.method ?? 'GET';
      const body = init?.body ? JSON.parse(String(init.body)) : {};
      if (method !== 'GET') sent.push([method, path, body]);
      if (path.endsWith('/risks/suggest')) return suggest();
      if (path.endsWith('/risks/signs')) return json(signs);
      if (path.endsWith('/risks/fill')) return json(fills);
      if (path.endsWith('/meeting-occurrences')) return json([{ id: 'm1', projectId: 'p1', title: '定例', heldAt: '2026-12-15T01:00:00Z', minutes: '担当が足りない' }]);
      if (path.endsWith('/review')) {
        const id = path.split('/')[2];
        const grew = body.result === 'GREW' ? { probabilityScore: 3 } : {};
        const closed = body.result === 'CLOSED' ? { lifecycle: 'CLOSED' } : {};
        risks = risks.map((r) => (r.id === id ? { ...r, reviewedAt: new Date().toISOString(), ...grew, ...closed } : r));
        return json(risks.find((r) => r.id === id));
      }
      if (path === '/projects/p1/deleted-items/restore') {
        risks = [...risks, row(gone[0].name)];
        gone = [];
        return json({ restored: {} });
      }
      if (path === '/projects/p1/deleted-items') return json({ items: gone });
      if (path === '/projects/p1/risks' && method === 'POST') {
        if (body.event === failCreate) return json({}, 500);
        risks = [...risks, row(`n${risks.length}`, body)];
        return json(risks[risks.length - 1]);
      }
      if (method === 'PATCH') {
        const id = path.split('/').pop();
        risks = risks.map((r) => (r.id === id ? { ...r, ...body } : r));
        return json(risks.find((r) => r.id === id));
      }
      if (path === '/projects/p1/risks') return json(risks);
      if (path.endsWith('/risk-categories')) return json([{ id: 'c1', projectId: 'p1', name: 'スケジュール', order: 0 }]);
      if (path.endsWith('/stakeholders')) return json([{ id: 's1', projectId: 'p1', name: '田中', affiliation: '購買部', order: 0 }]);
      if (path.includes('/tasks')) return json({ tasks: [], dependencies: [] });
      return json([]);
    }),
  );
});
afterEach(() => vi.unstubAllGlobals());

async function open(canEdit = true) {
  const user = userEvent.setup();
  render(
    <ReadOnlyProvider value={{ canEdit } as never}>
      <RiskManagementPage />
    </ReadOnlyProvider>,
  );
  await waitFor(() => expect(screen.queryByText('読込中')).toBeNull());
  return user;
}
const names = () =>
  within(screen.getByRole('table', { name: 'リスク一覧' })).queryAllByRole('button', { name: /を開く$/ })
    .map((button) => button.textContent);

describe('リスクマネジメント', () => {
  it('まだ1件もないときは、AI での洗い出しと、自分で書くことを案内する', async () => {
    const user = await open();
    expect(screen.queryByRole('table')).toBeNull();
    expect(screen.getAllByRole('button', { name: 'AIで抽出' }).length).toBeGreaterThan(0);
    expect(screen.getByRole('button', { name: '質問から抽出' })).toBeTruthy();
    await user.click(screen.getByRole('button', { name: '手動で追加' }));
    expect(screen.getByRole('dialog', { name: 'リスクを追加' })).toBeTruthy();
  });

  it('「削除済みを除く」を外すと、削除したリスクが同じ表に並び、その行から復元できる', async () => {
    risks = [row('前からある')];
    const user = await open();
    await user.click(screen.getByRole('checkbox', { name: '削除済みを除く' }));
    const table = within(screen.getByRole('table', { name: 'リスク一覧' }));
    await user.click(await table.findByRole('button', { name: '「担当が辞める」を復元' }));
    await waitFor(() => expect(names()).toContain('担当が辞める'));
    expect(table.queryByRole('button', { name: '「担当が辞める」を復元' })).toBeNull();
  });

  it('「リスクを追加」は画面の右上にあり、自動点検を読み終える前でも押せる', async () => {
    risks = [row('前からある')];
    const user = await open();
    const now = screen.getByRole('region', { name: '要確認' });
    expect(within(now).queryByRole('button', { name: 'リスクを追加' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'リスクを追加' }));
    const dialog = within(screen.getByRole('dialog', { name: 'リスクを追加' }));
    await user.type(dialog.getByRole('textbox', { name: '発生しうる事象' }), '手で書いた');
    await user.click(dialog.getByRole('button', { name: '保存' }));
    await waitFor(() => expect(names()).toContain('手で書いた'));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('一覧のいちばん上の行に書いて Enter を押すだけで、続けて追加できる', async () => {
    risks = [row('前からある', { probabilityScore: 5, impactScore: 5 })];
    const user = await open();
    const event = screen.getByRole('textbox', { name: '追加するリスク' });
    await user.type(event, '回答が遅れるおそれがある');
    await user.type(screen.getByRole('textbox', { name: '追加するリスクの対応策' }), '今週中に聞く');
    await pick('追加するリスクの担当', /田中/);
    await user.type(screen.getByRole('textbox', { name: '追加するリスクの期限' }), '2027/1/15{Enter}');
    // 書いたばかりのものは、大きさをまだ決めていなくても、いちばん上で確かめられる
    await waitFor(() => expect(names()).toEqual(['回答が遅れるおそれがある', '前からある']));
    expect(risks.at(-1)).toMatchObject({ responsePlan: '今週中に聞く', ownerStakeholderId: 's1', deadline: '2027/1/15' });
    expect(event).toHaveValue('');
    expect(event).toHaveFocus();
    await user.type(event, '続けて書いた{Enter}');
    await waitFor(() => expect(names()).toEqual(['続けて書いた', '回答が遅れるおそれがある', '前からある']));
  });

  it('何も書いていなければ追加しない。漢字の変換を決める Enter でも追加しない。失敗したら、書いた内容を残す', async () => {
    risks = [row('前からある')];
    const user = await open();
    const event = screen.getByRole('textbox', { name: '追加するリスク' });
    await user.type(event, '   {Enter}');
    expect(risks).toHaveLength(1);
    await user.clear(event);
    await user.type(event, 'へんかん');
    fireEvent.keyDown(event, { key: 'Enter', isComposing: true });
    expect(risks).toHaveLength(1);
    failCreate = 'へんかん';
    await user.type(event, '{Enter}');
    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(event).toHaveValue('へんかん');
  });

  it('大きいものから並べ、「いま見るもの」を押すとその分だけにする', async () => {
    risks = [
      row('小さい'),
      row('大きいのに策がない', { probabilityScore: 5, impactScore: 4, responsePlan: null }),
      row('担当がいない', { probabilityScore: 3, impactScore: 3, ownerStakeholderId: null }),
    ];
    const user = await open();
    expect(names()).toEqual(['大きいのに策がない', '担当がいない', '小さい']);
    const now = screen.getByRole('region', { name: '要確認' });
    await user.click(within(now).getByRole('button', { name: /担当未定/ }));
    expect(names()).toEqual(['担当がいない']);
    await user.click(screen.getByRole('button', { name: '絞込を解除' }));
    expect(names()).toHaveLength(3);
    // 検索は上の帯にある
    await user.type(within(screen.getByRole('banner')).getByRole('searchbox', { name: 'キーワードで検索' }), '策が');
    expect(names()).toEqual(['大きいのに策がない']);
  });

  it('洗い出した候補を根拠と一緒に見て、選んだものだけ登録する', async () => {
    const user = await open();
    await user.click(screen.getAllByRole('button', { name: 'AIで抽出' })[0]);
    const dialog = screen.getByRole('dialog', { name: 'AIでリスクを抽出' });
    await user.type(within(dialog).getByRole('textbox', { name: /特に確認してほしい点/ }), '移行');
    await user.click(within(dialog).getByRole('button', { name: '抽出' }));
    await within(dialog).findByText('桁数は？（回答待ち）', { exact: false });
    expect(sent[0]).toEqual(['POST', '/projects/p1/risks/suggest', { focus: '移行' }]);
    expect(within(dialog).getByText(/確認事項 22件・タスク 6件/)).toBeTruthy();
    expect(sent).toHaveLength(1); // 選ぶまで登録しない

    await user.click(within(dialog).getByRole('checkbox', { name: /担当者が足りなくなる/ }));
    await user.click(within(dialog).getByRole('button', { name: '1件を登録' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(sent.slice(1).map(([, path, body]) => [path, body.event])).toEqual([['/projects/p1/risks', CANDIDATE.event]]);
    expect(String(sent[1][2].note)).toContain('確認事項「桁数は？（回答待ち）」');
    expect(names()).toEqual([CANDIDATE.event]);
    expect(screen.getByRole('status').textContent).toContain('1件を登録しました');
  });

  it('AI の候補を見ながら、自分で思いついたものも足して、いっしょに登録できる', async () => {
    const user = await open();
    await user.click(screen.getAllByRole('button', { name: 'AIで抽出' })[0]);
    const dialog = within(screen.getByRole('dialog'));
    expect(dialog.queryByRole('textbox', { name: 'リスクを手入力で追加' })).toBeNull(); // 候補が出てから
    await user.click(dialog.getByRole('button', { name: '抽出' }));
    await user.type(await dialog.findByRole('textbox', { name: 'リスクを手入力で追加' }), '自分で思いついた{Enter}');
    expect(dialog.getByRole('checkbox', { name: /自分で思いついた/ })).toBeChecked();
    expect(dialog.getByRole('textbox', { name: 'リスクを手入力で追加' })).toHaveValue('');
    await user.click(dialog.getByRole('button', { name: '3件を登録' }));
    await waitFor(() => expect(risks).toHaveLength(3));
    expect(risks.at(-1)).toMatchObject({ event: '自分で思いついた', lifecycle: 'IDENTIFIED', note: null });
  });

  it('洗い出しに失敗したら理由を出し、やり直せる。登録に失敗した候補は残す', async () => {
    const ok = suggest;
    suggest = () => json({ message: 'AI鍵が未設定です。' }, 400);
    const user = await open();
    await user.click(screen.getAllByRole('button', { name: 'AIで抽出' })[0]);
    const dialog = screen.getByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: '抽出' }));
    expect((await within(dialog).findByRole('alert')).textContent).toContain('AI鍵が未設定です。');
    suggest = ok;
    failCreate = CANDIDATE.event;
    await user.click(within(dialog).getByRole('button', { name: '抽出' }));
    await user.click(await within(dialog).findByRole('button', { name: '2件を登録' }));
    expect((await within(dialog).findByRole('alert')).textContent).toContain('1件を登録できませんでした');
    expect(within(dialog).getAllByRole('checkbox')).toHaveLength(1);
    expect(risks.map((r) => r.event)).toEqual(['担当者が足りなくなるおそれがある']);
  });

  it('自動点検は開いただけで並び、中身・最初の一歩を見て、そのまま登録できる', async () => {
    signs = [SIGN, { ...SIGN, key: 'new-year', title: '年末年始が期限のタスクがある', count: 1, registeredRiskId: 'old' }];
    risks = [row('old')];
    const user = await open();
    const panel = await screen.findByRole('region', { name: '自動点検' });
    // 一覧がすぐ見えるよう、ふだんは1行にたたむ。リスクがまだ無いときは開いておく
    expect(await within(panel).findByText('2件見つかりました')).toBeInTheDocument();
    expect(panel.querySelector('details')!.open).toBe(false);
    await within(panel).findByText('期限切れのタスクがある');
    const [first, second] = within(panel).getAllByRole('listitem').filter((li) => li.parentElement!.closest('li') === null);
    expect(within(first).getByText('6件')).toBeTruthy();
    expect(within(first).getByRole('link', { name: /設計（期限/ })).toHaveAttribute('href', '/dashboard/projects/p1/tasks/t1');
    expect(first.textContent).toContain('担当の人に、あと何日かかるかを聞く。');
    expect(first.textContent).toContain('ほか5件');
    expect(within(second).queryByRole('button', { name: 'リスクに登録' })).toBeNull();

    signs = [{ ...SIGN, registeredRiskId: 'n1' }];
    await user.click(within(first).getByRole('button', { name: 'リスクに登録' }));
    await waitFor(() => expect(within(panel).queryByRole('button', { name: 'リスクに登録' })).toBeNull());
    expect(sent).toHaveLength(1);
    expect(sent[0][2]).toMatchObject({ event: SIGN.risk.event, signKey: 'task-overdue', categoryId: 'c1', lifecycle: 'IDENTIFIED', type: 'リスク' });
    expect(String(sent[0][2].note)).toContain('設計（期限 2026-12-20、進み 0%）');
    await user.click(within(panel).getByRole('button', { name: '登録したリスクを開く' }));
    expect(screen.getByRole('dialog', { name: 'リスクを編集' })).toBeTruthy();
  });

  it('空欄を AI で埋める: 案を確かめ、選んだものだけを保存する', async () => {
    risks = [
      row('a', { probabilityScore: null, impactScore: null }),
      row('b', { responsePlan: null, strategy: '軽減' }),
      row('c', { strategy: '軽減' }),
    ];
    fills = {
      fills: [
        { riskId: 'a', reason: '回答待ちが多い', patch: { probabilityScore: 5, impactScore: 4, strategy: '回避', ownerStakeholderId: 's1' } },
        { riskId: 'b', reason: null, patch: { responsePlan: '先に聞く' } },
      ],
      remaining: 3,
    };
    const user = await open();
    await user.click(screen.getByRole('button', { name: /空欄を AI で埋める（2件）/ }));
    const dialog = screen.getByRole('dialog', { name: '空欄を AI で埋める' });
    await within(dialog).findByText('回答待ちが多い');
    expect(dialog.textContent).toContain('田中');
    expect(dialog.textContent).toContain('残り3件');
    expect(sent).toHaveLength(1); // 案を出しただけでは保存しない
    await user.click(within(dialog).getByRole('checkbox', { name: /^b/ }));
    await user.click(within(dialog).getByRole('button', { name: '1件に反映' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(sent.slice(1)).toEqual([['PATCH', '/risks/a', { probabilityScore: 5, impactScore: 4, strategy: '回避', ownerStakeholderId: 's1' }]]);
  });

  it('週1回の見直し: 1件ずつ押すだけで進み、押しまちがいは戻せる', async () => {
    const old = '2020-01-01T00:00:00Z';
    risks = [
      row('重い', { probabilityScore: 4, impactScore: 5, createdAt: old }),
      row('軽い', { createdAt: old }),
      row('今週見た', { createdAt: old, reviewedAt: new Date().toISOString() }),
      row('終了', { createdAt: old, lifecycle: 'CLOSED' }),
    ];
    const user = await open();
    await user.click(screen.getByRole('button', { name: /見直しを開始（2件）/ }));
    const dialog = screen.getByRole('dialog', { name: '週1回の見直し' });
    expect(dialog.textContent).toContain('1 / 2件');
    expect(within(dialog).getByText('重い')).toBeTruthy(); // 大きいものから
    await user.click(within(dialog).getByRole('button', { name: /終了/ }));
    await within(dialog).findByText('2 / 2件');
    expect(sent).toEqual([['POST', '/risks/重い/review', { result: 'CLOSED' }]]);

    await user.click(within(dialog).getByRole('button', { name: '1つ前を取消' }));
    await within(dialog).findByText('1 / 2件');
    expect(sent[1]).toEqual(['PATCH', '/risks/重い', { probabilityScore: 4, impactScore: 5, lifecycle: 'RESPONDING', reviewedAt: null }]);

    await user.click(within(dialog).getByRole('button', { name: /変化なし/ }));
    await within(dialog).findByText('2 / 2件');
    await user.click(within(dialog).getByRole('button', { name: /拡大/ }));
    await within(dialog).findByText(/見直しが完了しました/);
    expect(sent.slice(2).map(([, path, body]) => [path, body.result])).toEqual([['/risks/重い/review', 'SAME'], ['/risks/軽い/review', 'GREW']]);
    await user.click(within(dialog).getByRole('button', { name: '閉じる' }));
    expect(screen.queryByRole('button', { name: /見直しを開始/ })).toBeNull();
  });

  it('会議の記録から拾う: 会議を選ぶか、議事録を貼り付ける', async () => {
    const user = await open();
    await user.click(screen.getAllByRole('button', { name: 'AIで抽出' })[0]);
    const dialog = screen.getByRole('dialog');
    await user.click(within(dialog).getByRole('radio', { name: /登録した会議/ }));
    expect(within(dialog).getByRole('button', { name: '抽出' })).toBeDisabled();
    await within(dialog).findByRole('button', { name: '会議：選択してください' });
    await pick('会議', /定例/, dialog);
    await user.click(within(dialog).getByRole('button', { name: '抽出' }));
    await within(dialog).findByRole('button', { name: '2件を登録' });
    await user.click(within(dialog).getByRole('radio', { name: /貼り付け/ }));
    await user.type(within(dialog).getByRole('textbox', { name: '議事録' }), '担当が足りない');
    await user.click(within(dialog).getByRole('button', { name: '再抽出' }));
    await within(dialog).findByRole('button', { name: '2件を登録' });
    expect(sent.map(([, , body]) => body)).toEqual([{ meetingOccurrenceId: 'm1' }, { meetingText: '担当が足りない' }]);
  });

  it('質問に答えるだけで候補が出て、選んだものを登録できる', async () => {
    const user = await open();
    await user.click(screen.getByRole('button', { name: '質問から抽出' }));
    const dialog = screen.getByRole('dialog', { name: '質問からリスクを抽出' });
    const groups = within(dialog).getAllByRole('radiogroup');
    const next = within(dialog).getByRole('button', { name: '候補を表示' });
    expect(next).toBeDisabled();
    for (const group of groups) {
      await user.click(within(group).getByRole('radio', { name: group === groups[0] ? 'いいえ' : 'はい' }));
    }
    await user.click(next);
    await user.click(within(dialog).getByRole('button', { name: '1件を登録' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(sent).toHaveLength(1);
    expect(risks).toHaveLength(1);
  });

  it('編集は変えた内容を保存し、画面にない昔の項目も消さない', async () => {
    risks = [row('r1', { event: '遅れる', needsMtg: '要', status: '対応中', note: 'メモ', deadline: '2027/1/15' })];
    const user = await open();
    await user.click(screen.getByRole('button', { name: '遅れるを開く' }));
    const dialog = screen.getByRole('dialog', { name: 'リスクを編集' });
    await user.selectOptions(within(dialog).getByRole('combobox', { name: '発生確率' }), '5');
    await user.selectOptions(within(dialog).getByRole('combobox', { name: '影響度' }), '4');
    expect(within(dialog).getByText(/大（5 × 4 = 20）/)).toBeTruthy();
    await user.click(within(dialog).getByRole('radio', { name: /回避/ }));
    await user.click(within(dialog).getByRole('button', { name: '保存' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(sent).toHaveLength(1);
    expect(sent[0][0]).toBe('PATCH');
    expect(sent[0][2]).toMatchObject({
      event: '遅れる', probabilityScore: 5, impactScore: 4, strategy: '回避', needsMtg: '要', status: '対応中',
      note: 'メモ', deadline: '2027/1/15', ownerStakeholderId: 's1', responsePlan: '手を打つ',
    });
  });

  it('前の画面や取り込みで入れた対応策と担当は、そのまま続きを書ける', async () => {
    risks = [row('古いリスク', { responsePlan: null, countermeasure: '方式を打ち合わせる', ownerStakeholderId: null, owner: '情報システム部門', categoryId: 'c1' })];
    const user = await open();
    await user.click(screen.getByRole('button', { name: '古いリスクを開く' }));
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByLabelText(/対応策/)).toHaveValue('方式を打ち合わせる');
    expect(within(dialog).getByRole('button', { name: '担当：情報システム部門（名前のみ）' })).toBeTruthy();
    await user.type(within(dialog).getByLabelText(/対応策/), '。決まったら再見積する');
    await user.click(within(dialog).getByRole('button', { name: '保存' }));
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0][2]).toMatchObject({ responsePlan: '方式を打ち合わせる。決まったら再見積する', owner: '情報システム部門' });
  });

  it('閲覧だけの人は、開いて読めるが、追加・洗い出し・保存はできない', async () => {
    risks = [row('r1', { probabilityScore: null, createdAt: '2020-01-01T00:00:00Z' })];
    signs = [SIGN];
    const user = await open(false);
    await screen.findByText(SIGN.title);
    expect(screen.queryByRole('button', { name: 'AIで抽出' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'リスクを追加' })).toBeNull();
    expect(screen.queryByRole('textbox', { name: '追加するリスク' })).toBeNull();
    expect(screen.queryByRole('button', { name: /質問に答えて|空欄を AI|見直しを開始|リスクに登録/ })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'r1を開く' }));
    const dialog = screen.getByRole('dialog');
    expect((within(dialog).getByRole('combobox', { name: '発生確率' }) as HTMLSelectElement).matches(':disabled')).toBe(true);
    expect(within(dialog).queryByRole('button', { name: '保存' })).toBeNull();
    await user.click(within(dialog).getByRole('button', { name: '閉じる' }));
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});
