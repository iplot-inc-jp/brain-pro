import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPendingSaves } from '@/lib/operation-history';
import { useAutoSave } from './use-auto-save';

function setup(onSave: (value: string) => Promise<void>) {
  return renderHook(({ value }) => useAutoSave({ value, saved: '旧', canSave: true, onSave }), {
    initialProps: { value: '旧' },
  });
}

describe('useAutoSave', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());
  const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

  it('入力が止まってから保存し、保存が終わってから「保存済み」にする', async () => {
    let finish = () => {};
    const onSave = vi.fn(() => new Promise<void>((resolve) => (finish = resolve)));
    const { result, rerender } = setup(onSave);
    expect(result.current.status).toBe('idle');

    rerender({ value: '途中' });
    await wait(500);
    rerender({ value: '新' });
    await wait(800);
    expect(onSave.mock.calls).toEqual([['新']]);
    expect(result.current.status).toBe('saving');

    await act(async () => finish());
    expect(result.current.status).toBe('saved');
  });

  it('失敗したら「保存済み」にせず、やり直せる', async () => {
    const onSave = vi.fn(async (_value: string) => {});
    onSave.mockRejectedValueOnce(new Error('失敗'));
    const { result, rerender } = setup(onSave);
    rerender({ value: '新' });
    await wait(800);
    expect(result.current.status).toBe('error');

    act(() => result.current.retry());
    await wait(800);
    expect(onSave).toHaveBeenCalledTimes(2);
    expect(result.current.status).toBe('saved');
  });

  it('元の値に戻したら保存せず、「保存中」のまま残らない', async () => {
    const onSave = vi.fn(async () => {});
    const { result, rerender } = setup(onSave);
    rerender({ value: '新' });
    rerender({ value: '旧' });
    await wait(800);
    expect(onSave).not.toHaveBeenCalled();
    expect(result.current.status).toBe('idle');
  });

  it('操作を戻す前に、待っている入力をすぐ送る。そのあと画面を閉じても、もう一度は送らない', async () => {
    const onSave = vi.fn(async (_value: string) => {});
    const { rerender, unmount } = setup(onSave);
    rerender({ value: '新' });
    await act(async () => flushPendingSaves());
    expect(onSave.mock.calls).toEqual([['新']]);
    await wait(800);
    unmount();
    expect(onSave).toHaveBeenCalledTimes(1);
  });

  it('保存を待っている間に画面を離れても、入力は失われない', async () => {
    const onSave = vi.fn(async (_value: string) => {});
    const { rerender, unmount } = setup(onSave);
    rerender({ value: '新' });
    unmount();
    expect(onSave.mock.calls).toEqual([['新']]);
  });

  it('保存済みなら、画面を離れるときに送り直さない', async () => {
    const onSave = vi.fn(async (_value: string) => {});
    const { rerender, unmount } = setup(onSave);
    rerender({ value: '新' });
    await wait(800);
    unmount();
    expect(onSave).toHaveBeenCalledTimes(1);
  });
});
