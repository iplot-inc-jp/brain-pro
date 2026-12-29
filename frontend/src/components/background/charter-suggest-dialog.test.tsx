import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { normalizeDetails } from '@/lib/charter-details';
import type { CharterSuggestTarget } from '@/lib/charter-suggest';
import { CharterSuggestDialog } from './charter-suggest-dialog';

const EVIDENCE = [{ source: 'CHARTER', label: '背景・目的', text: 'ミスが月10件' }];
const DETAILS = normalizeDetails({
  purpose: { goals: [{ id: 'g1', goal: 'ミスを減らす', current: '10件' }] },
  resources: { people: { rows: [{ id: 'r1', topic: '体制', asis: '2人', tobe: '5人' }] } },
});
let sent: { path: string; body: unknown }[];
let reply: () => unknown;
beforeEach(() => {
  sent = [];
  reply = () => ({ suggestions: [], known: [], sources: [] });
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit = {}) => {
    sent.push({ path: new URL(url).pathname, body: JSON.parse(String(init.body)) });
    const result = reply();
    return result instanceof Response ? result : Response.json(result);
  }));
});
afterEach(() => vi.unstubAllGlobals());

const open = (target: CharterSuggestTarget) => {
  const onAdd = vi.fn();
  const onClose = vi.fn();
  render(<CharterSuggestDialog projectId="p1" target={target} details={DETAILS} people={[{ id: 's1', name: '田中' }]} onAdd={onAdd} onRestore={vi.fn()} onClose={onClose} />);
  return { onAdd, onClose, user: userEvent.setup() };
};

describe('背景・目的の候補', () => {
  it('開いただけでは AI を使わない。記入例は、選んだものだけを、値を空けて追加する', async () => {
    const { user, onAdd, onClose } = open('goals');
    expect(sent).toEqual([]);
    expect(screen.getByRole('button', { name: '追加' })).toBeDisabled();
    const examples = within(screen.getByRole('region', { name: '記入例' }));
    // 登録済みの目標と同じ例は出さない
    expect(examples.queryByRole('checkbox', { name: /^ミスを減らす/ })).toBeNull();
    await user.click(examples.getByRole('checkbox', { name: /入力にかかる時間を減らす/ }));
    await user.click(screen.getByRole('button', { name: '1件を追加' }));
    expect(onAdd).toHaveBeenCalledWith('goals', [{ id: expect.any(String), goal: '入力にかかる時間を減らす', metric: '1件あたりの入力時間（分）' }]);
    expect(onClose).toHaveBeenCalled();
  });

  it('AI の提案は、理由と根拠を付けて出す。空欄を埋める提案は、元の行に入れる', async () => {
    reply = () => ({
      suggestions: [
        { table: 'goals', rowId: 'g1', values: { target: '2件（案）' }, reason: '直しの時間から', evidence: EVIDENCE },
        { table: 'goals', rowId: null, values: { goal: '入力を早くする', due: '2027/03' }, reason: null, evidence: EVIDENCE },
      ],
      known: [], sources: [{ label: '背景・目的', count: 8 }],
    });
    const { user, onAdd } = open('goals');
    await user.type(screen.getByLabelText(/重視すること/), '事務');
    await user.click(screen.getByRole('button', { name: 'AIで提案' }));
    const fill = (await screen.findByRole('checkbox', { name: /ミスを減らす/ })).closest('li') as HTMLElement;
    expect(sent).toEqual([{ path: '/api/projects/p1/charter/suggest', body: { target: 'goals', focus: '事務' } }]);
    expect(fill).toHaveTextContent('空欄の補完');
    expect(fill).toHaveTextContent('目標値2件（案）');
    expect(fill).toHaveTextContent('直しの時間から');
    expect(fill).toHaveTextContent('ミスが月10件');
    expect(screen.getByText(/「（案）」/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '2件を追加' }));
    expect(onAdd).toHaveBeenCalledTimes(1);
    expect(onAdd).toHaveBeenCalledWith('goals', [{ id: 'g1', target: '2件（案）' }, { id: expect.any(String), goal: '入力を早くする', due: '2027/03' }]);
  });

  it('人・もの・金は、種類ごとに分けて出し、それぞれの表に入れる。記入例は無い', async () => {
    reply = () => ({
      suggestions: [
        { table: 'people', rowId: 'r1', values: { gap: '3人不足' }, reason: null, evidence: EVIDENCE },
        { table: 'money', rowId: null, values: { topic: '費用', tobe: '年100万円', gap: '500万円の削減' }, reason: null, evidence: EVIDENCE },
      ],
      known: [], sources: [],
    });
    const { user, onAdd } = open('resources');
    expect(screen.queryByRole('region', { name: '記入例' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'AIで提案' }));
    expect(within(await screen.findByRole('region', { name: '人' })).getByRole('checkbox', { name: /体制/ })).toBeChecked();
    await user.click(within(screen.getByRole('region', { name: '金' })).getByRole('checkbox'));
    await user.click(screen.getByRole('button', { name: '1件を追加' }));
    expect(onAdd.mock.calls).toEqual([['people', [{ id: 'r1', gap: '3人不足' }]]]);
  });

  it('成功基準は、判定者を名前で見せる。記入例にも確認方法が付く', async () => {
    reply = () => ({ suggestions: [{ table: 'criteria', rowId: null, values: { criterion: 'ミスが月2件以下', judgeIds: ['s1'] }, reason: null, evidence: EVIDENCE }], known: [], sources: [] });
    const { user, onAdd } = open('criteria');
    expect(within(screen.getByRole('region', { name: '記入例' })).getAllByText('確認方法').length).toBeGreaterThan(3);
    await user.click(screen.getByRole('button', { name: 'AIで提案' }));
    expect((await screen.findByRole('checkbox', { name: /月2件以下/ })).closest('li')).toHaveTextContent('判定者田中');
    await user.click(screen.getByRole('button', { name: '1件を追加' }));
    expect(onAdd).toHaveBeenCalledWith('criteria', [{ id: expect.any(String), criterion: 'ミスが月2件以下', judgeIds: ['s1'] }]);
  });

  it('提案が無いとき・失敗したときは、そう伝える。記入例は選べるまま', async () => {
    const { user } = open('outcome');
    await user.click(screen.getByRole('button', { name: 'AIで提案' }));
    expect(await screen.findByText(/新しい候補は見つかりませんでした/)).toBeInTheDocument();
    reply = () => Response.json({ message: 'AI鍵が未設定です。' }, { status: 400 });
    await user.click(screen.getByRole('button', { name: '再提案' }));
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('AI鍵が未設定です。'));
    expect(screen.getByRole('region', { name: '記入例' })).toBeInTheDocument();
  });

  it('人が前に削除した行は、分けて出し、元に戻せる', async () => {
    reply = () => ({ suggestions: [], known: [{ model: 'goals', id: 'g9', name: '売上を増やす', state: 'DELETED', status: '2026-12-20に人が削除', reason: null }], sources: [] });
    const onRestore = vi.fn();
    render(<CharterSuggestDialog projectId="p1" target="goals" details={DETAILS} people={[]} onAdd={vi.fn()} onRestore={onRestore} onClose={vi.fn()} />);
    await userEvent.click(screen.getByRole('button', { name: 'AIで提案' }));
    await userEvent.click(await screen.findByRole('button', { name: '「売上を増やす」を復元' }));
    expect(onRestore).toHaveBeenCalledWith('goals', 'g9');
  });
});
