import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { CellInput } from './cell-input';

it('Enter で書き終わる。変換を決める Enter では終わらない', () => {
  const onBlur = vi.fn();
  render(<CellInput aria-label="目的" defaultValue="見積" onBlur={onBlur} />);
  const cell = screen.getByRole('textbox', { name: '目的' });
  cell.focus();
  fireEvent.keyDown(cell, { key: 'Enter', isComposing: true });
  expect(onBlur).not.toHaveBeenCalled();
  expect(fireEvent.keyDown(cell, { key: 'Enter' })).toBe(false);
  expect(onBlur).toHaveBeenCalledTimes(1);
});

it('改行のある文字を貼っても、1つの値のまま（改行は空白になる）', () => {
  const onChange = vi.fn();
  render(<CellInput aria-label="目的" defaultValue="" onChange={(e) => onChange(e.target.value)} />);
  fireEvent.change(screen.getByRole('textbox', { name: '目的' }), { target: { value: '見積を\n早くする' } });
  expect(onChange).toHaveBeenCalledWith('見積を 早くする');
});
