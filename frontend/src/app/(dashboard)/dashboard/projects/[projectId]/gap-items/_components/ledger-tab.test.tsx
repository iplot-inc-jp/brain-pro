import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, expect, it, vi } from 'vitest';
import { ReadOnlyProvider } from '@/components/read-only-context';
import { LedgerTab, type LedgerGapItem } from './ledger-tab';

const api = vi.hoisted(() => ({ list: vi.fn(), save: vi.fn() }));
vi.mock('@/lib/gap-ledger', async (importOriginal) => ({ ...(await importOriginal<typeof import('@/lib/gap-ledger')>()), gapLedgerApi: api }));
vi.mock('@/lib/roadmap-phases', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/roadmap-phases')>()),
  roadmapPhaseApi: { list: async () => [{ id: 'r1', name: '3ヶ月', legacyKey: 'Q', order: 0 }, { id: 'r2', name: '来期', legacyKey: null, order: 1 }] },
}));

const gap = (id: string, businessArea: string, extra: Partial<LedgerGapItem> = {}): LedgerGapItem => ({
  id, businessArea, asisDescription: '手入力', tobeDescription: '自動', gapDescription: '14分', priority: 'HIGH', status: 'OPEN', ownerName: null, ...extra,
});
const ITEMS = [gap('g1', '受注'), gap('g2', '出荷', { gapDescription: null, priority: 'LOW' }), gap('g3', '検収')];

const LEDGER = ['ID', '業務・領域', 'ASIS', 'TOBE', 'GAP', '優先度', '対応表（A/T/G・揃）', '補完すべきこと'];
const SCORES = ['順', '業務・領域', '主観優先度', 'インパクト(件/月)', '難易度', 'スコア', 'TOBE 3段階'];
const grid = (name: string) => screen.getByRole('grid', { name });
const cellIn = (name: string, columns: string[]) => (row: number, column: string) =>
  within(within(grid(name)).getAllByRole('row')[row]).getAllByRole('gridcell')[columns.indexOf(column)];
const ledger = cellIn('課題一覧 / 対応表', LEDGER);
const score = cellIn('優先度スコア', SCORES);
const order = () => [1, 2, 3].map((r) => score(r, '業務・領域').textContent);
const paste = (text: string) => fireEvent.paste(document.activeElement!, { clipboardData: { getData: () => text } });

const open = async (canEdit = true) => {
  render(
    <ReadOnlyProvider value={{ canEdit, level: canEdit ? 'EDIT' : 'VIEW', loading: false }}>
      <LedgerTab projectId="p1" items={ITEMS} loading={false} />
    </ReadOnlyProvider>,
  );
  await waitFor(() => expect(score(1, '業務・領域')).toHaveTextContent('検収'));
  return userEvent.setup();
};

beforeEach(() => {
  vi.clearAllMocks();
  api.list.mockResolvedValue([{ gapId: 'g3', impact: '-30', difficulty: 'LOW', phase: 'Q', toComplete: null, target: null, note: null, order: 0 }]);
  api.save.mockResolvedValue([]);
});

it('足りない欄が分かり、補完すべきことを打つとすぐ保存する。本文はここでは直せない', async () => {
  const user = await open();
  expect(ledger(2, 'GAP')).toHaveTextContent('？');
  expect(ledger(2, '対応表（A/T/G・揃）')).toHaveTextContent('A✓T✓G✗揃✗');
  await user.click(ledger(2, 'ASIS'));
  await user.keyboard('字{Enter}');
  await user.click(ledger(2, '補完すべきこと'));
  await user.keyboard('何分かかるか{Enter}');
  await waitFor(() => expect(api.save).toHaveBeenCalledWith('p1', [{ gapId: 'g2', toComplete: '何分かかるか' }]));
  expect(api.save).toHaveBeenCalledTimes(1);
  await user.selectOptions(screen.getByRole('combobox', { name: '対応表で絞り込む' }), 'incomplete');
  expect(within(grid('課題一覧 / 対応表')).getAllByRole('row')).toHaveLength(2);
});

it('インパクト・難易度・段階を貼ると、1回で保存してスコアを出す。並びは押したときに変える', async () => {
  const user = await open();
  expect(order()).toEqual(['検収', '受注', '出荷']);
  expect(score(1, 'スコア')).toHaveTextContent('30.0');
  await user.click(score(2, 'インパクト(件/月)'));
  paste('-300\t高\t\t来期\n10\t中');
  await waitFor(() => expect(api.save).toHaveBeenCalledTimes(1));
  expect(api.save).toHaveBeenCalledWith('p1', [
    { gapId: 'g1', impact: '-300', difficulty: 'HIGH', phase: '来期' },
    { gapId: 'g2', impact: '10' },
  ]);
  expect(order()).toEqual(['検収', '受注', '出荷']);
  expect([1, 2, 3].map((r) => score(r, '順').textContent)).toEqual(['2', '1', '3']);
  await user.click(screen.getByRole('button', { name: 'スコアの高い順に並べ直す' }));
  expect(order()).toEqual(['受注', '検収', '出荷']);
});

it('取り込みで「高」「中」「低」のまま入った難易度も、同じ意味で出して計算する', async () => {
  api.list.mockResolvedValue([{ gapId: 'g3', impact: '50', difficulty: '高', phase: null, toComplete: null, target: null, note: null, order: 0 }]);
  const user = await open();
  expect(score(1, '難易度')).toHaveTextContent('高 (=5)');
  expect(score(1, 'スコア')).toHaveTextContent('10.0');
  await user.click(score(1, 'インパクト(件/月)'));
  await user.keyboard('60{Enter}');
  await waitFor(() => expect(api.save).toHaveBeenCalledWith('p1', [{ gapId: 'g3', impact: '60' }]));
});

it('保存できなかったら知らせ、もう一度保存できる', async () => {
  api.save.mockRejectedValueOnce(new Error('だめ'));
  const user = await open();
  await user.click(score(2, 'インパクト(件/月)'));
  await user.keyboard('5{Enter}');
  await user.click(await screen.findByRole('button', { name: 'もう一度保存する' }));
  await waitFor(() => expect(api.save).toHaveBeenCalledTimes(2));
  expect(api.save).toHaveBeenLastCalledWith('p1', [{ gapId: 'g1', impact: '5' }]);
  await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
});

it('閲覧だけの人には、直すためのものを出さない', async () => {
  await open(false);
  expect(screen.queryByRole('textbox')).toBeNull();
  expect(score(1, 'TOBE 3段階')).toHaveTextContent('3ヶ月');
});
