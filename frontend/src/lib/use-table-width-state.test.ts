import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { resetTableWidths } from './table-widths';
import { useTableWidthState } from './use-table-width-state';

describe('useTableWidthState', () => {
  beforeEach(() => {
    localStorage.clear();
    resetTableWidths();
  });

  it('幅を変えてすぐに読み込み直しても、変えた幅が残る', () => {
    const { result } = renderHook(() => useTableWidthState('tasks'));
    act(() => result.current[1]({ title: 420 }));
    act(() => void window.dispatchEvent(new Event('pagehide')));
    expect(JSON.parse(localStorage.getItem('tableColumns:tasks') ?? 'null')).toEqual({ title: 420 });
  });

  it('変えていないときは、閉じても何も保存しない', () => {
    renderHook(() => useTableWidthState('tasks'));
    act(() => void window.dispatchEvent(new Event('pagehide')));
    expect(localStorage.getItem('tableColumns:tasks')).toBeNull();
  });
});
