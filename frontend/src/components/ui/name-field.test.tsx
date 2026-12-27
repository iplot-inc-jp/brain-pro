import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { listMeetings, listStakeholders } from '@/lib/stakeholders';
import { splitNames } from '@/lib/pick-options';
import { NameField, NamesField } from './name-field';
import { openPicker, pick, pickField } from './pick-field.fixture';

vi.mock('@/lib/stakeholders', async (original) => ({
  ...(await original<typeof import('@/lib/stakeholders')>()),
  listStakeholders: vi.fn(),
  listMeetings: vi.fn(),
}));

beforeEach(() => {
  vi.mocked(listStakeholders).mockResolvedValue([
    { id: 's1', name: '佐藤', affiliation: '営業部', role: '課長' },
    { id: 's2', name: '田中', affiliation: null, role: null },
  ] as never);
  vi.mocked(listMeetings).mockResolvedValue([{ id: 'm1', name: '定例', purpose: '進み具合の確認' }] as never);
});

describe('「、」で並べた名前', () => {
  it('かっこの中の「、」では分けない', () => {
    expect(splitNames('A社(佐藤、田中)、鈴木')).toEqual(['A社(佐藤、田中)', '鈴木']);
    expect(splitNames('A社（佐藤、田中）、鈴木\n山田')).toEqual(['A社（佐藤、田中）', '鈴木', '山田']);
  });
  it('空と重なりは除く', () => {
    expect(splitNames(' 佐藤、、佐藤 ')).toEqual(['佐藤']);
    expect(splitNames(null)).toEqual([]);
  });
});

describe('マスタの名前を選ぶ欄', () => {
  it('ステークホルダーから1人選ぶと、名前が入る', async () => {
    const onChange = vi.fn();
    render(<NameField projectId="p1" from="person" label="担当" value="" onChange={onChange} />);
    expect(listStakeholders).not.toHaveBeenCalled(); // 開くまで読まない
    await pick('担当', /佐藤.*営業部/);
    expect(onChange).toHaveBeenCalledWith('佐藤');
  });

  it('登録のない名前も、書いて入れられる。外すと空になる', async () => {
    const onChange = vi.fn();
    const { rerender } = render(<NameField projectId="p1" from="person" label="担当" value="" onChange={onChange} />);
    const list = openPicker('担当');
    await list.findByRole('option', { name: /田中/ });
    fireEvent.change(list.getByRole('combobox'), { target: { value: '山田 太郎' } });
    fireEvent.click(list.getByRole('option', { name: /「山田 太郎」/ }));
    expect(onChange).toHaveBeenCalledWith('山田 太郎');
    rerender(<NameField projectId="p1" from="person" label="担当" value="山田 太郎" onChange={onChange} />);
    expect(pickField('担当')).toHaveTextContent('山田 太郎');
    await pick('担当', '（未設定）');
    expect(onChange).toHaveBeenLastCalledWith('');
  });

  it('何人も選ぶと「、」で並ぶ。空白の入った名前は1人のまま', async () => {
    const onChange = vi.fn();
    render(<NamesField projectId="p1" from="person" label="出席者" value="A社(鈴木、高橋)" onChange={onChange} />);
    fireEvent.click(screen.getByRole('button', { name: '出席者を選ぶ' }));
    fireEvent.click(await screen.findByRole('option', { name: /佐藤/ }));
    fireEvent.change(screen.getByRole('combobox'), { target: { value: '山田 太郎' } });
    fireEvent.click(screen.getByRole('option', { name: /「山田 太郎」/ }));
    fireEvent.click(screen.getByRole('button', { name: '決定（3件）' }));
    expect(onChange).toHaveBeenCalledWith('A社(鈴木、高橋)、佐藤、山田 太郎');
  });

  it('会議から選べる', async () => {
    const onChange = vi.fn();
    render(<NamesField projectId="p1" from="meeting" label="主要な会議" value="" onChange={onChange} />);
    fireEvent.click(screen.getByRole('button', { name: '主要な会議を選ぶ' }));
    fireEvent.click(await screen.findByRole('option', { name: /定例/ }));
    fireEvent.click(screen.getByRole('button', { name: '決定（1件）' }));
    expect(onChange).toHaveBeenCalledWith('定例');
  });
});
