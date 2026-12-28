import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { EditPanel, LabelGrid } from './edit-panel';

const items = [
  { id: 'a', label: '設計' },
  { id: 'b', label: '見積' },
];
const grid = (over: Partial<Parameters<typeof LabelGrid>[0]> = {}) => {
  const props = { itemName: '行', items, onChange: vi.fn(), onAdd: vi.fn(), onRemove: vi.fn(), onMove: vi.fn(), ...over };
  render(<LabelGrid {...props} />);
  return props;
};

describe('EditPanel', () => {
  it('開くと全部の項目が一度に見え、見出しを押した所だけ畳める', async () => {
    render(
      <EditPanel
        label="表の設定"
        onClose={() => {}}
        sections={[
          { key: 'rows', title: '行', count: 2, content: <p>行の中身</p> },
          { key: 'cols', title: '列', count: 3, content: <p>列の中身</p> },
        ]}
      />,
    );
    expect(screen.getByRole('region', { name: '表の設定' })).toBeInTheDocument();
    expect(screen.getByText('行の中身')).toBeInTheDocument();
    expect(screen.getByText('列の中身')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /^行/ }));
    expect(screen.queryByText('行の中身')).toBeNull();
    expect(screen.getByText('列の中身')).toBeInTheDocument();
  });

  it('まとめて閉じて、まとめて開ける', async () => {
    render(
      <EditPanel label="表の設定" onClose={() => {}} sections={[{ key: 'rows', title: '行', content: <p>行の中身</p> }]} />,
    );
    await userEvent.click(screen.getByRole('button', { name: 'すべて折りたたむ' }));
    expect(screen.queryByText('行の中身')).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'すべて開く' }));
    expect(screen.getByText('行の中身')).toBeInTheDocument();
  });
});

describe('LabelGrid', () => {
  it('入力して Enter を押すたびに1つ足し、続けて入力できる', async () => {
    const props = grid();
    const add = screen.getByLabelText('行を追加');
    await userEvent.type(add, '検図{Enter}');
    expect(props.onAdd).toHaveBeenCalledWith(['検図']);
    expect(add).toHaveValue('');
    expect(add).toHaveFocus();
  });

  it('日本語の変換を確定する Enter では足さない', () => {
    const props = grid();
    const add = screen.getByLabelText('行を追加');
    fireEvent.change(add, { target: { value: 'けんず' } });
    fireEvent.keyDown(add, { key: 'Enter', isComposing: true, keyCode: 229 });
    expect(props.onAdd).not.toHaveBeenCalled();
  });

  it('複数行を貼り付けると、空行を除いてまとめて足す', async () => {
    const props = grid();
    await userEvent.click(screen.getByLabelText('行を追加'));
    await userEvent.paste('検図\n\n 出図 \r\n承認');
    expect(props.onAdd).toHaveBeenCalledWith(['検図', '出図', '承認']);
  });

  it('Enter を押し忘れても、入力欄を離れたときに足す', async () => {
    const props = grid();
    await userEvent.type(screen.getByLabelText('行を追加'), '検図');
    await userEvent.tab();
    expect(props.onAdd).toHaveBeenCalledWith(['検図']);
  });

  it('名前の変更・並べ替え・削除ができる', async () => {
    const props = grid();
    fireEvent.change(screen.getByLabelText('行 1'), { target: { value: '設計変更' } });
    expect(props.onChange).toHaveBeenCalledWith('a', '設計変更');
    expect(screen.getByRole('button', { name: '設計を前へ' })).toBeDisabled();
    await userEvent.click(screen.getByRole('button', { name: '設計を後ろへ' }));
    expect(props.onMove).toHaveBeenCalledWith('a', 1);
    await userEvent.click(screen.getByRole('button', { name: '見積を削除' }));
    expect(props.onRemove).toHaveBeenCalledWith('b');
  });
});
