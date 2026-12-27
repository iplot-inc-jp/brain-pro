import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPendingSaves } from '@/lib/operation-history';
import { useWholeSave } from './use-whole-save';

beforeEach(() => void vi.useFakeTimers());
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('useWholeSave', () => {
  it('続けて変えたら、止まってから1回だけ、最後の内容で送る', async () => {
    const save = vi.fn(async (_text: string) => undefined);
    const { result, rerender } = renderHook(({ text }) => useWholeSave(() => save(text)), { initialProps: { text: 'a' } });
    act(() => result.current.changed());
    rerender({ text: 'b' });
    act(() => result.current.changed());
    expect(result.current.status).toBe('saving');
    await act(() => vi.advanceTimersByTimeAsync(800));
    expect(save.mock.calls).toEqual([['b']]);
    expect(result.current.status).toBe('saved');
  });

  it('送っている間に変わったら、終わってからもう一度送る（同時には送らない）', async () => {
    const done: (() => void)[] = [];
    const save = vi.fn(() => new Promise<void>((resolve) => done.push(resolve)));
    const { result } = renderHook(() => useWholeSave(save));
    act(() => result.current.changed());
    await act(() => vi.advanceTimersByTimeAsync(800));
    act(() => result.current.changed());
    await act(() => vi.advanceTimersByTimeAsync(800));
    expect(save).toHaveBeenCalledTimes(1);
    await act(async () => done[0]());
    expect(save).toHaveBeenCalledTimes(2);
    expect(result.current.status).toBe('saving');
    await act(async () => done[1]());
    expect(result.current.status).toBe('saved');
  });

  it('操作を戻す前と、画面を離れるときは、すぐ送る。変えていなければ送らない', () => {
    const save = vi.fn(async () => undefined);
    const { result, unmount } = renderHook(() => useWholeSave(save));
    flushPendingSaves();
    expect(save).not.toHaveBeenCalled();
    act(() => result.current.changed());
    act(() => flushPendingSaves());
    expect(save).toHaveBeenCalledTimes(1);
    unmount();
    expect(save).toHaveBeenCalledTimes(1);
  });

  it('失敗したら残しておき、もう一度送れる', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const save = vi.fn(async () => undefined).mockRejectedValueOnce(new Error('切れた'));
    const { result } = renderHook(() => useWholeSave(save));
    act(() => result.current.changed());
    await act(() => vi.advanceTimersByTimeAsync(800));
    expect(result.current.status).toBe('error');
    await act(() => result.current.retry());
    expect(save).toHaveBeenCalledTimes(2);
    expect(result.current.status).toBe('saved');
  });
});
