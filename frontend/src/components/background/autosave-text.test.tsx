import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { ReadOnlyProvider } from '@/components/read-only-context';
import { AutosaveText } from './autosave-text';

const box = () => screen.getByRole('textbox', { name: '背景' }) as HTMLTextAreaElement;

describe('AutosaveText', () => {
  it('入力欄から離れたときに、変わっていれば前後の空白を除いて保存する', async () => {
    const onSave = vi.fn();
    render(<AutosaveText label="背景" value="元" onSave={onSave} />);
    await userEvent.click(box());
    await userEvent.tab();
    expect(onSave).not.toHaveBeenCalled();
    await userEvent.type(box(), 'の文 ');
    await userEvent.tab();
    expect(onSave).toHaveBeenCalledTimes(1);
    expect(onSave).toHaveBeenCalledWith('元の文');
  });

  it('開いて離れただけでは、前後に空白や改行のある昔の文章を書き換えない', async () => {
    const onSave = vi.fn();
    render(<AutosaveText label="背景" value={'\n昔の文章\n\n'} onSave={onSave} />);
    await userEvent.click(box());
    await userEvent.tab();
    expect(onSave).not.toHaveBeenCalled();
    expect(box().value).toBe('\n昔の文章\n\n');
  });

  it('入力の途中で別の保存結果が届いても、打っている文章を消さない', async () => {
    const { rerender } = render(<AutosaveText label="背景" value="" onSave={vi.fn()} />);
    await userEvent.type(box(), '書きかけ');
    rerender(<AutosaveText label="背景" value="他の人の文章" onSave={vi.fn()} />);
    expect(box().value).toBe('書きかけ');
  });

  it('打っていないときは、届いた値に変わる', () => {
    const { rerender } = render(<AutosaveText label="背景" value="前" onSave={vi.fn()} />);
    rerender(<AutosaveText label="背景" value="後" onSave={vi.fn()} />);
    expect(box().value).toBe('後');
  });

  it('必須の欄を空にして離れたら、元の値に戻す', async () => {
    const onSave = vi.fn();
    render(<AutosaveText label="背景" value="田中" required onSave={onSave} />);
    await userEvent.clear(box());
    await userEvent.tab();
    expect(onSave).not.toHaveBeenCalled();
    expect(box().value).toBe('田中');
  });

  it('長くて切れる文章は「全文を表示」で広げられる。入力中に出ても書く位置は失われない', async () => {
    const height = vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockReturnValue(0);
    render(<AutosaveText label="背景" value="短い" onSave={vi.fn()} />);
    expect(screen.queryByRole('button')).toBeNull();
    await userEvent.click(box());
    height.mockReturnValue(1000);
    await userEvent.type(box(), 'あ');
    const more = screen.getByRole('button', { name: '全文を表示' });
    expect(box()).toHaveFocus();
    await userEvent.click(more);
    expect(screen.getByRole('button', { name: '折りたたむ' })).toBeInTheDocument();
    height.mockRestore();
  });

  it('閲覧だけの権限では、例の代わりに未記入と出す', () => {
    render(
      <ReadOnlyProvider value={{ canEdit: false, level: 'VIEW', loading: false }}>
        <AutosaveText label="背景" value="" placeholder="例：人手不足" onSave={vi.fn()} />
      </ReadOnlyProvider>,
    );
    expect(box().placeholder).toBe('（未記入）');
  });
});
