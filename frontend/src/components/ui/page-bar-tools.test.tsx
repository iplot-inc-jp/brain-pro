import { useState } from 'react';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { ReadOnlyProvider } from '@/components/read-only-context';
import { AddPopover, BarFilter, BarScope, BarSearch, BarTabs, BarTools } from './page-bar-tools';
import { PageHeader } from './page-header';

const ITEMS = [{ value: 'ALL', label: 'すべて', count: 3 }, { value: 'A', label: '制約', count: 2 }];

describe('上の帯に置く道具', () => {
  it('検索は、打つたびに値を渡し、×で消せる', async () => {
    const seen: string[] = [];
    function Page() {
      const [value, setValue] = useState('');
      return <BarSearch label="用語を探す" value={value} onChange={(next) => { seen.push(next); setValue(next); }} />;
    }
    render(<Page />);
    await userEvent.type(screen.getByRole('searchbox', { name: '用語を探す' }), 'AB');
    await userEvent.click(screen.getByRole('button', { name: '検索の文字を消す' }));
    expect(seen).toEqual(['A', 'AB', '']);
  });

  it('切り替えは件数つきで並び、いま選んでいるものが分かる', async () => {
    const onChange = vi.fn();
    render(<BarTabs label="種別" value="ALL" onChange={onChange} items={ITEMS} />);
    const tabs = within(screen.getByRole('tablist', { name: '種別' }));
    expect(tabs.getByRole('tab', { name: /すべて ?3/ })).toHaveAttribute('aria-selected', 'true');
    await userEvent.click(tabs.getByRole('tab', { name: /制約 ?2/ }));
    expect(onChange).toHaveBeenCalledWith('A');
  });

  it('選ぶものが多い絞り込みは、1つの欄にする', async () => {
    const onChange = vi.fn();
    render(<BarFilter label="カテゴリ" value="ALL" onChange={onChange} items={ITEMS} />);
    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'カテゴリで絞り込む' }), '制約（2）');
    expect(onChange).toHaveBeenCalledWith('A');
  });

  it('ページの中の部品からも、帯に道具を置ける。見えていないタブの分は出さない。帯が無ければその場に出す', () => {
    const board = (name: string, active: boolean) => (
      <BarScope active={active}><section aria-label={name}><BarTools><button>{name}を追加</button></BarTools></section></BarScope>
    );
    const { rerender } = render(<><PageHeader title="関係者" />{board('人', true)}{board('会議', false)}</>);
    expect(within(screen.getByRole('banner')).getByRole('button', { name: '人を追加' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '会議を追加' })).toBeNull();
    rerender(<>{board('人', true)}</>);
    expect(within(screen.getByRole('region', { name: '人' })).getByRole('button', { name: '人を追加' })).toBeInTheDocument();
  });

  it('追加の欄は、ボタンを押したときだけ開き、足し終えたら閉じる。見るだけの人には出さない', async () => {
    const page = (canEdit: boolean) => (
      <ReadOnlyProvider value={{ canEdit, level: canEdit ? 'EDIT' : 'VIEW', loading: false }}>
        <AddPopover label="領域を追加">{(close) => <><input aria-label="領域名" /><button onClick={close}>足す</button></>}</AddPopover>
      </ReadOnlyProvider>
    );
    const { rerender } = render(page(true));
    expect(screen.queryByLabelText('領域名')).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: '領域を追加' }));
    expect(await screen.findByLabelText('領域名')).toHaveFocus();
    await userEvent.click(screen.getByRole('button', { name: '足す' }));
    await waitFor(() => expect(screen.queryByLabelText('領域名')).toBeNull());
    rerender(page(false));
    expect(screen.queryByRole('button', { name: '領域を追加' })).toBeNull();
  });
});
