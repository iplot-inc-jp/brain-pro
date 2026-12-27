import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ReadOnlyProvider } from '@/components/read-only-context';
import { openPicker, pickField } from '@/components/ui/pick-field.fixture';
import { inquiry } from '@/lib/inquiries.fixture';
import type { Inquiry } from '@/lib/inquiries';
import InquiriesPage from './page';

const api = vi.hoisted(() => ({ list: vi.fn(), create: vi.fn(), update: vi.fn(), remove: vi.fn() }));
const createDecision = vi.hoisted(() => vi.fn());
const importSection = vi.hoisted(() => vi.fn());
const query = vi.hoisted(() => ({ id: null as string | null }));
vi.mock('next/navigation', () => ({ useParams: () => ({ projectId: 'p1' }), useSearchParams: () => ({ get: () => query.id }) }));
vi.mock('@/components/io/FeatureSectionIo', () => ({ FeatureSectionIo: () => null }));
vi.mock('@/lib/meeting-occurrences', () => ({ listMeetingOccurrences: async () => [] }));
vi.mock('@/lib/stakeholders', () => ({ listStakeholders: async () => [] }));
vi.mock('@/lib/io', async (original) => ({ ...(await original<typeof import('@/lib/io')>()), featureIo: { importSection } }));
vi.mock('@/lib/inquiries', async (original) => ({ ...(await original<typeof import('@/lib/inquiries')>()), inquiryApi: api }));
vi.mock('@/lib/decisions', async (original) => ({ ...(await original<typeof import('@/lib/decisions')>()), decisionApi: { create: createDecision } }));

const ROWS = [
  inquiry({ id: 'q1', title: '締め時間はいつですか', status: 'WAITING', dueDate: '2020-01-01' }),
  inquiry({ id: 'q2', title: '返品の流れは', status: 'ANSWERED', answer: '電話で受ける', department: '倉庫', person: '佐藤' }),
  inquiry({ id: 'f1', kind: 'FEEDBACK', title: '文字を大きく', status: 'DRAFT', department: '倉庫', person: '佐藤' }),
];

const show = async (canEdit = true) => {
  render(
    <ReadOnlyProvider value={{ canEdit, level: canEdit ? 'EDIT' : 'VIEW', loading: false }}>
      <InquiriesPage />
    </ReadOnlyProvider>,
  );
  await screen.findByRole('button', { name: '返品の流れは' });
};
const titles = () => screen.getAllByTestId('inquiry-row').map((r) => within(r).getAllByRole('button')[0].textContent);
const rowOf = (title: string) => within(screen.getByRole('button', { name: title }).closest('tr')!);

/** 上の帯で絞り込む。選択肢には件数も出る */
const narrow = (label: string, option: RegExp) => {
  const select = screen.getByRole('combobox', { name: `${label}で絞り込む` });
  fireEvent.change(select, { target: { value: (within(select).getByRole('option', { name: option }) as HTMLOptionElement).value } });
};
/** 「…」の中の操作 */
const more = async (name: string) => {
  const user = userEvent.setup();
  await user.click(screen.getByRole('button', { name: 'その他の操作' }));
  await user.click(await screen.findByRole('menuitem', { name: new RegExp(`^${name}`) }));
};

beforeEach(() => {
  vi.clearAllMocks();
  query.id = null;
  api.list.mockResolvedValue(ROWS);
  api.update.mockImplementation(async (id: string, input: Partial<Inquiry>) => ({ ...ROWS.find((r) => r.id === id)!, ...input }));
});
afterEach(cleanup);

describe('確認事項・ご意見のページ', () => {
  it('種類・状態・部署・期限切れ・検索で絞り、件数を出す', async () => {
    await show();
    fireEvent.click(screen.getByRole('tab', { name: /ご意見・要望/ }));
    expect(titles()).toEqual(['文字を大きく']);
    fireEvent.click(screen.getByRole('tab', { name: /すべて/ }));
    narrow('状態', /回答あり.*1/);
    expect(titles()).toEqual(['返品の流れは']);
    fireEvent.click(screen.getByRole('button', { name: 'クリア' }));
    narrow('部署', /倉庫 2件/);
    expect(titles()).toEqual(['返品の流れは', '文字を大きく']);
    fireEvent.click(screen.getByRole('button', { name: 'クリア' }));
    fireEvent.click(screen.getByRole('button', { name: '期限切れ 1' }));
    expect(titles()).toEqual(['締め時間はいつですか']);
    expect(screen.getByText('3 件中 1 件を表示')).toBeTruthy();
  });

  it('一覧で回答を書くと保存する。絞り込みから外れても、条件を変えるまでは残る', async () => {
    api.update.mockResolvedValue({ ...ROWS[0], status: 'ANSWERED', answer: '16時' });
    await show();
    narrow('状態', /回答待ち.*1/);
    const box = screen.getByLabelText('回答を書く');
    fireEvent.change(box, { target: { value: ' 16時 ' } });
    fireEvent.blur(box);
    await waitFor(() => expect(api.update).toHaveBeenCalledWith('q1', { answer: '16時' }));
    await waitFor(() => expect((rowOf('締め時間はいつですか').getByRole('combobox') as HTMLSelectElement).value).toBe('ANSWERED'));
    fireEvent.change(screen.getByLabelText('検索'), { target: { value: '締め' } });
    expect(screen.queryAllByTestId('inquiry-row')).toHaveLength(0);
  });

  it('保存できなかったときは、書いた文を残して知らせる', async () => {
    api.update.mockRejectedValue(new Error('通信できません'));
    await show();
    const box = rowOf('締め時間はいつですか').getByLabelText('回答を書く') as HTMLTextAreaElement;
    fireEvent.change(box, { target: { value: '16時' } });
    fireEvent.blur(box);
    expect((await screen.findByRole('alert')).textContent).toContain('通信できません');
    expect(box.value).toBe('16時');
  });

  it('回答のあるものだけ、1 クリックで決定の記録にできる', async () => {
    createDecision.mockResolvedValue({ id: 'd1', title: '返品の流れは' });
    await show();
    expect(rowOf('締め時間はいつですか').queryByRole('button', { name: '決定の記録にする' })).toBeNull();
    fireEvent.click(rowOf('返品の流れは').getByRole('button', { name: '決定の記録にする' }));
    const link = await screen.findByRole('link', { name: '決定の記録を見る' });
    expect(createDecision).toHaveBeenCalledWith('p1', { inquiryId: 'q2' });
    expect(link.getAttribute('href')).toBe('/dashboard/projects/p1/decisions?id=d1');
  });

  it('閲覧だけの人は、見られるが直せない', async () => {
    await show(false);
    for (const name of ['追加', 'まとめて追加', '決定の記録にする']) expect(screen.queryByRole('button', { name })).toBeNull();
    const row = rowOf('返品の流れは');
    expect((row.getByRole('combobox') as HTMLSelectElement).disabled).toBe(true);
    expect((row.getByRole('textbox') as HTMLTextAreaElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: '返品の流れは' }));
    const dialog = within(screen.getByRole('dialog'));
    expect(dialog.queryByRole('button', { name: '保存' })).toBeNull();
    expect((dialog.getByDisplayValue('電話で受ける') as HTMLTextAreaElement).matches(':disabled')).toBe(true);
  });

  it('?id= で来たら、その 1 件を開く。直した項目だけを送る', async () => {
    query.id = 'q2';
    await show();
    const dialog = within(await screen.findByRole('dialog'));
    expect(pickField('部署')).toHaveTextContent('倉庫');
    fireEvent.change(openPicker('部署').getByRole('combobox'), { target: { value: '物流部' } });
    fireEvent.click(screen.getByRole('option', { name: /物流部/ }));
    fireEvent.click(dialog.getByRole('button', { name: '保存' }));
    await waitFor(() => expect(api.update).toHaveBeenCalledWith('q2', { department: '物流部' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('貼り付けた表を確かめてから、まとめて足す', async () => {
    importSection.mockResolvedValue({ counts: { inquiry: 1 }, updated: { inquiry: 0 }, warnings: ['会議が見つかりません'] });
    await show();
    await more('まとめて追加');
    fireEvent.change(screen.getByLabelText('貼り付ける欄'), { target: { value: '題名\t部署\n見積の期限は\t営業部\n返品の流れは\t倉庫' } });
    expect(screen.getByText('同じ内容がもうあるため、1 件は足しません')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '1 件を追加' }));
    await screen.findByText('1 件を追加しました。');
    expect(importSection).toHaveBeenCalledWith('p1', 'inquiries', { rows: { inquiry: [{ id: 'row-1', title: '見積の期限は', department: '営業部', kind: 'QUESTION' }] } }, 'merge');
    expect(screen.getByText('会議が見つかりません')).toBeTruthy();
    expect(api.list).toHaveBeenCalledTimes(2);
  });

  it('メールの文は、いま見えている相手のものだけ。送ったら回答待ちにできる', async () => {
    api.list.mockResolvedValue([ROWS[0], inquiry({ id: 'q3', title: '帳票の見本', kind: 'DOCUMENT_REQUEST', status: 'DRAFT' }), ROWS[2]]);
    api.update.mockResolvedValue(inquiry({ id: 'q3', title: '帳票の見本', status: 'WAITING' }));
    render(<InquiriesPage />);
    await screen.findByRole('button', { name: '帳票の見本' });
    await more('メールに貼る文');
    const area = screen.getByLabelText('メールに貼る文') as HTMLTextAreaElement;
    expect(area.value).toContain('山田様');
    expect(area.value).toContain('1. 締め時間はいつですか');
    expect(area.value).not.toContain('文字を大きく');
    fireEvent.click(screen.getByRole('button', { name: '送ったら 1 件を「回答待ち」にする' }));
    await waitFor(() => expect(api.update).toHaveBeenCalledWith('q3', { status: 'WAITING' }));
  });
});
