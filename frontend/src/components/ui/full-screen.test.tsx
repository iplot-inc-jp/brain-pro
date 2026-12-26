import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useFullScreen } from './full-screen';

function Host({ onChange }: { onChange?: () => void }) {
  const fullScreen = useFullScreen(onChange);
  return (
    <div data-testid="area" className={fullScreen.on ? 'fixed' : 'relative'}>
      <button onClick={fullScreen.toggle}>全画面</button>
      <input aria-label="検索" />
    </div>
  );
}
const area = () => screen.getByTestId('area').className;

afterEach(() => vi.useRealTimers());

describe('全画面のボタン', () => {
  it('押すと広がり、Esc で戻る。大きさが変わったあとに図を合わせ直す', () => {
    vi.useFakeTimers();
    const onChange = vi.fn();
    render(<Host onChange={onChange} />);
    act(() => void vi.runAllTimers());
    expect(onChange).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: '全画面' }));
    expect(area()).toBe('fixed');
    act(() => void vi.runAllTimers());
    expect(onChange).toHaveBeenCalledTimes(1);
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(area()).toBe('relative');
    act(() => void vi.runAllTimers());
    expect(onChange).toHaveBeenCalledTimes(2);
  });

  it('入力中の Esc や、別の操作の取り消しに使った Esc では戻らない', () => {
    render(<Host />);
    fireEvent.click(screen.getByRole('button', { name: '全画面' }));
    fireEvent.keyDown(screen.getByLabelText('検索'), { key: 'Escape' });
    expect(area()).toBe('fixed');
    const cancel = (e: KeyboardEvent) => e.preventDefault();
    document.addEventListener('keydown', cancel);
    fireEvent.keyDown(document.body, { key: 'Escape' });
    document.removeEventListener('keydown', cancel);
    expect(area()).toBe('fixed');
    fireEvent.click(screen.getByRole('button', { name: '全画面' }));
    expect(area()).toBe('relative');
  });
});
