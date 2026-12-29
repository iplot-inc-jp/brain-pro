import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, expect, it, vi } from 'vitest';
import { ReadOnlyProvider } from '@/components/read-only-context';
import { pick } from '@/components/ui/pick-field.fixture';
import GapItemsPage from './page';

vi.mock('next/navigation', () => ({
  useParams: () => ({ projectId: 'p1' }),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => '/',
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock('@/components/io/FeatureSectionIo', () => ({ FeatureSectionIo: () => null }));
vi.mock('./_components/analysis-tab', () => ({ AnalysisTab: () => null }));
vi.mock('./_components/ledger-tab', () => ({ LedgerTab: () => null }));
vi.mock('@/lib/stakeholders', () => ({ listStakeholders: async () => [{ id: 's1', name: '佐藤' }] }));
vi.mock('@/lib/masters', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/masters')>()),
  subProjectApi: { list: async () => [{ id: 'd1', name: '受注', parentId: null, order: 0 }, { id: 'd2', name: '出荷', parentId: null, order: 1 }] },
}));

const gap = {
  id: 'g1', projectId: 'p1', businessArea: '転記', subProjectId: 'd1', asisDescription: '', tobeDescription: '', gapDescription: '',
  priority: 'MEDIUM', ownerName: null, status: 'OPEN', outOfScope: false, order: 0, issueTreeId: null, asisFlowId: 'f1', tobeFlowId: null,
};
const other = { ...gap, id: 'g2', businessArea: '照合', priority: 'HIGH', order: 1, issueTreeId: 't1', asisFlowId: null };
const COLUMNS = ['領域', '業務・項目', 'ASIS', 'ASISフロー', 'TOBE', 'TOBEフロー', 'GAP', '優先度', '担当', '状態', '対象', '課題ツリー'];
const sent: { method: string; url: string; body: any }[] = [];
/** サーバーにある行。保存すると変わる */
let stored: Record<string, unknown>[] = [];

function answer(method: string, url: string, body: Record<string, unknown>) {
  const id = url.match(/gap-items\/([^/?]+)/)?.[1];
  if (url.endsWith('/check-dates')) return { warnings: [], milestones: [] };
  if (method === 'POST' && url.endsWith('/projects/p1/gap-items')) {
    stored = [...stored, { ...gap, subProjectId: null, asisFlowId: null, ...body, id: `new${stored.length}`, order: stored.length }];
    return stored.at(-1);
  }
  const patch = url.endsWith('/resolve') ? { status: 'RESOLVED' } : url.endsWith('/reopen') ? { status: 'OPEN' } : body;
  stored = method === 'DELETE' ? stored.filter((g) => g.id !== id) : stored.map((g) => (g.id === id ? { ...g, ...patch } : g));
  return stored.find((g) => g.id === id) ?? {};
}

const open = async (canEdit = true) => {
  render(
    <ReadOnlyProvider value={{ canEdit, level: canEdit ? 'EDIT' : 'VIEW', loading: false }}>
      <GapItemsPage />
    </ReadOnlyProvider>,
  );
  await screen.findByRole('grid', { name: 'GAP一覧' });
  await screen.findAllByText('受注');
  return userEvent.setup();
};
const cell = (row: number, column: string) =>
  within(within(screen.getByRole('grid')).getAllByRole('row')[row]).getAllByRole('gridcell')[COLUMNS.indexOf(column)];
const paste = (text: string) => fireEvent.paste(document.activeElement!, { clipboardData: { getData: () => text } });
const areas = () => within(screen.getByRole('grid')).getAllByRole('row').slice(1).map((_, i) => cell(i + 1, '業務・項目').textContent).filter(Boolean);

beforeEach(() => {
  sent.length = 0;
  stored = [gap, other];
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    if (init?.method) sent.push({ method: init.method, url: url.split('/api')[1], body });
    const data = init?.method ? answer(init.method, url, body ?? {}) : url.includes('/business-flows/project/') ? [{ id: 'f1', name: '出荷の流れ', kind: 'ASIS', subProjectId: 'd2' }] : url.includes('/gap-items') ? stored : url.endsWith('/tasks') ? { tasks: [], dependencies: [] } : {};
    return Response.json(data);
  }));
});

it('決めた列が並び、選んだ値は途中で切れない言葉で出る。フローと課題ツリーは、押すと開く', async () => {
  await open();
  expect(within(screen.getByRole('grid')).getAllByRole('columnheader').map((h) => h.textContent)).toEqual(COLUMNS);
  expect(cell(1, '優先度')).toHaveTextContent('MEDIUM');
  expect(within(cell(1, 'ASISフロー')).getByRole('link', { name: '出荷の流れ' })).toHaveAttribute('href', '/dashboard/projects/p1/flows/f1');
  expect(within(cell(1, '課題ツリー')).getByRole('button', { name: '課題ツリーを作成' })).toBeTruthy();
  expect(within(cell(2, '課題ツリー')).getByRole('link')).toHaveAttribute('href', '/dashboard/projects/p1/issue-trees/t1');
});

it('セルを選んで打つと書き換わる。領域と担当は、マスタから探して選ぶ', async () => {
  const user = await open();
  await user.click(cell(1, 'ASIS'));
  await user.keyboard('1件15分{Enter}');
  await waitFor(() => expect(sent.at(-1)).toEqual({ method: 'PUT', url: '/gap-items/g1', body: { asisDescription: '1件15分' } }));
  await user.dblClick(cell(1, '担当'));
  await user.click(await screen.findByRole('option', { name: /佐藤/ }));
  await waitFor(() => expect(sent.at(-1)?.body).toEqual({ ownerName: '佐藤' }));
  await user.dblClick(cell(1, '領域'));
  await user.click(await screen.findByRole('option', { name: /出荷/ }));
  await waitFor(() => expect(sent.at(-1)?.body).toEqual({ subProjectId: 'd2' }));
  await user.dblClick(cell(1, '領域'));
  await user.click(await screen.findByRole('option', { name: '（未設定）' }));
  await waitFor(() => expect(sent.at(-1)?.body).toEqual({ subProjectId: null }));
});

it('下の空いている行に業務・項目を書くと、GAPが1行増える', async () => {
  const user = await open();
  await user.click(cell(3, 'GAP'));
  await user.keyboard('待ち時間{Enter}');
  expect(cell(3, '業務・項目')).toHaveTextContent('入力すると保存されます');
  expect(sent).toEqual([]);
  await user.click(cell(3, '業務・項目'));
  await user.keyboard('検収{Enter}');
  await waitFor(() => expect(cell(3, '優先度')).toHaveTextContent('MEDIUM'));
  expect(sent).toEqual([{ method: 'POST', url: '/projects/p1/gap-items', body: { gapDescription: '待ち時間', businessArea: '検収' } }]);
  expect(areas()).toEqual(['転記', '照合', '検収']);
});

it('Excel の表を貼ると、名前から選んで1行ずつ保存する。一覧にない名前は、入れずに知らせる', async () => {
  const user = await open();
  await user.click(cell(2, '領域'));
  paste('出荷\t照合する\t手で\tない流れ\t自動で\t\t30分\t高\t田中\t解決\tスコープ外\n受注\t入力\t\t出荷の流れ\t\t\t\t低\t\tRESOLVED');
  await waitFor(() => expect(sent).toHaveLength(4));
  expect(sent).toEqual([
    { method: 'PUT', url: '/gap-items/g2', body: { subProjectId: 'd2', businessArea: '照合する', asisDescription: '手で', tobeDescription: '自動で', gapDescription: '30分', ownerName: '田中', outOfScope: true } },
    { method: 'POST', url: '/gap-items/g2/resolve', body: undefined },
    { method: 'POST', url: '/projects/p1/gap-items', body: { subProjectId: 'd1', businessArea: '入力', asisFlowId: 'f1', priority: 'LOW' } },
    { method: 'POST', url: '/gap-items/new2/resolve', body: undefined },
  ]);
  expect(screen.getByRole('alert')).toHaveTextContent('2行目のASISフロー：「ない流れ」は一覧にありません');
  await waitFor(() => expect(cell(3, '状態')).toHaveTextContent('RESOLVED'));
});

it('解決・対象の切り替え・削除は、行から1回押すだけでできる', async () => {
  const user = await open();
  await user.click(screen.getAllByRole('button', { name: '解決済みにする' })[0]);
  await waitFor(() => expect(cell(1, '状態')).toHaveTextContent('RESOLVED'));
  expect(sent.at(-1)?.url).toBe('/gap-items/g1/resolve');
  await user.click(within(cell(1, '対象')).getByRole('button', { name: '対象' }));
  await waitFor(() => expect(cell(1, '対象')).toHaveTextContent('スコープ外'));
  expect(sent.at(-1)?.body).toEqual({ outOfScope: true });
  vi.spyOn(window, 'confirm').mockReturnValue(true);
  await user.click(screen.getByRole('button', { name: '1行目を削除' }));
  await waitFor(() => expect(areas()).toEqual(['照合']));
  expect(sent.at(-1)).toMatchObject({ method: 'DELETE', url: '/gap-items/g1' });
});

it('見出しで並べ替え、スコープで絞り込む。直した行は、選び直すまで消えない', async () => {
  const user = await open();
  await user.click(screen.getByRole('button', { name: '優先度' }));
  expect(areas()).toEqual(['照合', '転記']);
  const scope = screen.getByRole('combobox', { name: 'スコープで絞込' });
  await user.selectOptions(scope, 'IN');
  await user.click(within(cell(1, '対象')).getByRole('button'));
  await waitFor(() => expect(cell(1, '対象')).toHaveTextContent('スコープ外'));
  expect(areas()).toEqual(['照合', '転記']);
  await user.selectOptions(scope, 'OUT');
  expect(areas()).toEqual(['照合']);
});

it('1件も無いときは、例を見せて、そのまま書き始められる', async () => {
  stored = [];
  render(
    <ReadOnlyProvider value={{ canEdit: true, level: 'EDIT', loading: false }}>
      <GapItemsPage />
    </ReadOnlyProvider>,
  );
  await screen.findByRole('grid', { name: 'GAP一覧' });
  expect(cell(1, '業務・項目')).toHaveTextContent('例：受発注業務');
  expect(screen.getByText(/この差分＝本当の課題を/)).toBeTruthy();
});

it('閲覧だけの人には、同じ表を見せて、直すためのものは出さない', async () => {
  await open(false);
  expect(areas()).toEqual(['転記', '照合']);
  const grid = within(screen.getByRole('grid'));
  expect(grid.queryByRole('textbox')).toBeNull();
  expect(grid.queryByRole('button', { name: '解決済みにする' })).toBeNull();
  expect(grid.queryByRole('button', { name: '課題ツリーを作成' })).toBeNull();
  expect(grid.getByRole('link', { name: '出荷の流れ' })).toBeTruthy();
  expect(within(cell(1, '対象')).getByRole('button')).toBeDisabled();
});

it('対象業務のフローを選ぶと、領域も入る', async () => {
  await open();
  fireEvent.click(screen.getByRole('button', { name: 'GAP追加' }));
  await pick('対象業務', /出荷の流れ/);
  fireEvent.click(screen.getByRole('button', { name: '追加' }));
  await waitFor(() => expect(sent.at(-1)).toMatchObject({ method: 'POST', body: { businessArea: '出荷の流れ', subProjectId: 'd2' } }));
});

it('1行にまとめて書いた内容を、行に分ける。続きは、元の行のすぐ下に、同じ領域・業務・優先度で入る', async () => {
  stored = [{ ...gap, priority: 'HIGH', ownerName: '佐藤', asisDescription: '・紙で受ける\n・手で写す', tobeDescription: '・画面で受ける\n・写さない', gapDescription: '30分' }, other];
  const user = await open();
  // 分けるものが無い行には出さない
  const buttons = screen.getAllByRole('button', { name: '行に分割' });
  expect(buttons).toHaveLength(1);
  await user.click(buttons[0]);
  await waitFor(() => expect(sent).toHaveLength(2));
  expect(sent).toEqual([
    { method: 'PUT', url: '/gap-items/g1', body: { asisDescription: '紙で受ける', tobeDescription: '画面で受ける' } },
    { method: 'POST', url: '/projects/p1/gap-items', body: { after: 'g1', businessArea: '転記', subProjectId: 'd1', asisFlowId: 'f1', priority: 'HIGH', ownerName: '佐藤', asisDescription: '手で写す', tobeDescription: '写さない' } },
  ]);
  await waitFor(() => expect(cell(2, 'ASIS')).toHaveTextContent('手で写す'));
  expect(areas()).toEqual(['転記', '転記', '照合']);
});

it('行のボタンから、その GAP のタスクを作る画面を開ける', async () => {
  stored = [{ ...gap, gapDescription: '1件14分のロス', ownerName: '佐藤' }, other];
  const user = await open();
  await user.click(within(within(screen.getByRole('grid')).getAllByRole('row')[1]).getByRole('button', { name: 'タスクを作成' }));
  expect(await screen.findByDisplayValue('転記：1件14分のロス')).toBeInTheDocument();
});
