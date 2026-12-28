import { useState } from 'react';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { PeriodPanel, periodColumn } from './period-panel';

const saves: string[] = [];
function Panel({ first = '', typed = '', onClose = () => {} }: { first?: string; typed?: string; onClose?: () => void }) {
  const [value, setValue] = useState(first);
  return (
    <PeriodPanel
      label="1行目の時期"
      value={value}
      typed={typed}
      presets={[{ name: '1年以内', period: '2026/04〜2027/03' }, { name: '未定のフェーズ', period: null }]}
      onSave={(text) => {
        saves.push(text);
        setValue(text);
      }}
      onClose={onClose}
    />
  );
}
const open = (props: Parameters<typeof Panel>[0] = {}) => {
  saves.length = 0;
  render(<Panel {...props} />);
  return within(screen.getByRole('dialog', { name: '1行目の時期' }));
};

it('セルの幅が足りないときは、日付の途中ではなく「〜」の後ろで折り返す', () => {
  const show = (when: string) => render(<p>{periodColumn({ key: 'when', label: '時期', width: '10%' }).custom!.render!({ id: 'a', when })}</p>).container;
  expect(Array.from(show('2026/06/01〜2026/06/30').querySelectorAll('.whitespace-nowrap'), (e) => e.textContent)).toEqual(['2026/06/01〜', '2026/06/30']);
  expect(show('稼働の3か月後').querySelector('.whitespace-nowrap')).toBeNull();
});

describe('時期のパネル', () => {
  it('月を2回押すと、いつからいつまでになる。もう一度押すと、選び直しになる', async () => {
    const panel = open({ first: '2026/04' });
    await userEvent.click(panel.getByRole('button', { name: '2026年5月' }));
    await userEvent.click(panel.getByRole('button', { name: '2026年8月' }));
    await userEvent.click(panel.getByRole('button', { name: '2026年2月' }));
    expect(saves).toEqual(['2026/05', '2026/05〜2026/08', '2026/02']);
  });

  it('日単位に替えると、日で選べる。年月は前後に送れる', async () => {
    const panel = open({ first: '2026/04' });
    await userEvent.click(panel.getByRole('radio', { name: '日' }));
    expect(saves).toEqual(['2026/04/01〜2026/04/30']);
    await userEvent.click(panel.getByRole('button', { name: '次の月' }));
    await userEvent.click(panel.getByRole('button', { name: '2026年5月10日' }));
    await userEvent.click(panel.getByRole('button', { name: '2026年5月20日' }));
    expect(saves.at(-1)).toBe('2026/05/10〜2026/05/20');
    expect(panel.getByRole('button', { name: '2026年5月15日' })).toHaveAttribute('aria-pressed', 'true');
    expect(panel.getByRole('button', { name: '2026年5月21日' })).toHaveAttribute('aria-pressed', 'false');
  });

  it('文でも書ける。日付として読めるものは、形をそろえる', async () => {
    const panel = open({ first: '稼働の3か月後' });
    const text = panel.getByLabelText('文字で入力');
    expect(text).toHaveValue('稼働の3か月後');
    await userEvent.clear(text);
    await userEvent.type(text, '検収の翌月{Enter}');
    expect(saves).toEqual(['検収の翌月']);
    await userEvent.clear(text);
    await userEvent.type(text, '2026年4月〜6月{Enter}');
    expect(saves.at(-1)).toBe('2026/04〜2026/06');
  });

  it('ロードマップのフェーズから選べる。時期の無いフェーズは出さない', async () => {
    const panel = open();
    await userEvent.click(panel.getByRole('button', { name: /1年以内/ }));
    expect(saves).toEqual(['2026/04〜2027/03']);
    expect(panel.queryByRole('button', { name: /未定のフェーズ/ })).toBeNull();
  });

  it('空にできる。Esc で閉じる。セルで打った文字を引き継ぐ', async () => {
    const onClose = vi.fn();
    const panel = open({ first: '2026/04', typed: '稼働後', onClose });
    expect(panel.getByLabelText('文字で入力')).toHaveValue('稼働後');
    await userEvent.click(panel.getByRole('button', { name: 'クリア' }));
    expect(saves).toEqual(['']);
    await userEvent.keyboard('{Escape}');
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
