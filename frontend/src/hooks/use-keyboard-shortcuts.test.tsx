import { fireEvent, renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { useKeyboardShortcuts } from './use-keyboard-shortcuts';

describe('useKeyboardShortcuts', () => {
  it('「?」は、キーボードの種類が違っても shift+/ として受け取る', () => {
    const help = vi.fn();
    renderHook(() => useKeyboardShortcuts([{ combo: 'shift+/', handler: help }]));
    // 実際のキーボードは、Shift を押すと key に '?' を入れてくる
    fireEvent.keyDown(document.body, { key: '?', shiftKey: true });
    expect(help).toHaveBeenCalledTimes(1);
    fireEvent.keyDown(document.body, { key: '/' });
    expect(help).toHaveBeenCalledTimes(1);
  });

  it('入力中は、文字のショートカットを効かせない', () => {
    const help = vi.fn();
    renderHook(() => useKeyboardShortcuts([{ combo: 'shift+/', handler: help }]));
    const input = document.body.appendChild(document.createElement('input'));
    fireEvent.keyDown(input, { key: '?', shiftKey: true });
    input.remove();
    expect(help).not.toHaveBeenCalled();
  });
});
