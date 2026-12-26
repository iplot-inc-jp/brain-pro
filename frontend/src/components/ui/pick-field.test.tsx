import { useState } from 'react';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { RecordModal, Field } from '@/components/records/record-modal';
import { PickField, PickManyField, matchOptions } from './pick-field';

const MEETINGS = [
  { value: 'm1', label: '第1回 定例会', sub: '2026-04-10' },
  { value: 'm2', label: '第2回 定例会', sub: '2026-04-24' },
  { value: 'm3', label: 'ＡＢ工場の見学', sub: '2026-05-01' },
];
const CODES = [
  { value: 'REQ-001', label: 'REQ-001', sub: '注文を画面で受ける' },
  { value: 'REQ-002', label: 'REQ-002', sub: '在庫を見られる' },
];

function One({ onChange }: { onChange?: (v: string) => void }) {
  const [value, setValue] = useState('m1');
  return <PickField label="会議" emptyLabel="（結ばない）" options={MEETINGS} value={value} onChange={(v) => { setValue(v); onChange?.(v); }} />;
}
function Many({ options = CODES, initial = ['REQ-001'] }: { options?: typeof CODES | (() => Promise<typeof CODES>); initial?: string[] }) {
  const [values, setValues] = useState(initial);
  return <><PickManyField label="要求の番号" options={options} values={values} onChange={setValues} allowNew /><output>{values.join('|')}</output></>;
}
const dialog = () => within(screen.getByRole('dialog', { name: /を選ぶ$/ }));
afterEach(cleanup);

describe('選ぶ欄（検索できるモーダル）', () => {
  it('押すと検索つきの一覧が開き、選ぶと閉じる', () => {
    const onChange = vi.fn();
    render(<One onChange={onChange} />);
    fireEvent.click(screen.getByRole('button', { name: /第1回 定例会/ }));
    expect(dialog().getAllByRole('option')).toHaveLength(4); // 結ばない＋3件
    fireEvent.change(dialog().getByRole('combobox'), { target: { value: '04-24' } });
    expect(dialog().getAllByRole('option')).toHaveLength(1);
    fireEvent.click(dialog().getByRole('option', { name: /第2回/ }));
    expect(onChange).toHaveBeenCalledWith('m2');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByRole('button', { name: /第2回 定例会/ })).toBeTruthy();
  });

  it('矢印とEnterでも選べ、「（結ばない）」で外せる', () => {
    const onChange = vi.fn();
    render(<One onChange={onChange} />);
    fireEvent.click(screen.getByRole('button', { name: /第1回/ }));
    const box = dialog().getByRole('combobox');
    fireEvent.change(box, { target: { value: '定例' } });
    fireEvent.keyDown(box, { key: 'ArrowDown' });
    fireEvent.keyDown(box, { key: 'Enter' });
    expect(onChange).toHaveBeenLastCalledWith('m2');
    fireEvent.click(screen.getByRole('button', { name: /第2回/ }));
    fireEvent.click(dialog().getByRole('option', { name: '（結ばない）' }));
    expect(onChange).toHaveBeenLastCalledWith('');
  });

  it('言葉を空白で区切ると全部を含むものに絞る。全角と半角は同じに扱う', () => {
    expect(matchOptions(MEETINGS, '定例 04-10').map((o) => o.value)).toEqual(['m1']);
    expect(matchOptions(MEETINGS, 'ab').map((o) => o.value)).toEqual(['m3']);
  });

  it('いくつも選べる。「決定」を押すまでは変わらない', () => {
    render(<Many />);
    fireEvent.click(screen.getByRole('button', { name: '要求の番号を選ぶ' }));
    fireEvent.click(dialog().getByRole('option', { name: /在庫/ }));
    expect(screen.getByRole('status', { hidden: true }).textContent).toBe('REQ-001');
    fireEvent.click(dialog().getByRole('button', { name: '決定（2件）' }));
    expect(screen.getByRole('status', { hidden: true }).textContent).toBe('REQ-001|REQ-002');
    fireEvent.click(screen.getByRole('button', { name: 'REQ-001を外す' }));
    expect(screen.getByRole('status', { hidden: true }).textContent).toBe('REQ-002');
  });

  it('一覧にない番号も、書いて足せる', () => {
    render(<Many initial={[]} />);
    fireEvent.click(screen.getByRole('button', { name: '要求の番号を選ぶ' }));
    fireEvent.change(dialog().getByRole('combobox'), { target: { value: 'FR-9-1、FR-9-2' } });
    fireEvent.click(dialog().getByRole('option', { name: /「FR-9-1」「FR-9-2」を足す/ }));
    expect((dialog().getByRole('combobox') as HTMLInputElement).value).toBe('');
    fireEvent.click(dialog().getByRole('button', { name: '決定（2件）' }));
    expect(screen.getByRole('status', { hidden: true }).textContent).toBe('FR-9-1|FR-9-2');
  });

  it('候補は開いた時に読む。読めなければ、もう一度読める', async () => {
    const load = vi.fn().mockRejectedValueOnce(new Error('x')).mockResolvedValue(CODES);
    render(<Many options={load} />);
    expect(load).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: '要求の番号を選ぶ' }));
    fireEvent.click(await dialog().findByRole('button', { name: 'もう一度読む' }));
    expect(await dialog().findByRole('option', { name: /在庫/ })).toBeTruthy();
  });

  it('入力のモーダルの上で Esc を押すと、選ぶ画面だけが閉じる', async () => {
    const onClose = vi.fn();
    render(<RecordModal title="記録" onClose={onClose}><Field label="会議"><One /></Field></RecordModal>);
    fireEvent.click(screen.getByLabelText('会議'));
    const box = dialog().getByRole('combobox');
    await waitFor(() => expect(document.activeElement).toBe(box));
    fireEvent.keyDown(box, { key: 'Escape' });
    expect(screen.queryByRole('dialog', { name: /を選ぶ$/ })).toBeNull();
    expect(onClose).not.toHaveBeenCalled();
  });
});
