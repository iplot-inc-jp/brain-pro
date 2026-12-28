import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderHook } from '@testing-library/react';

const toast = vi.hoisted(() => vi.fn());
vi.mock('@/components/ui/use-toast', () => ({ useToast: () => ({ toast }) }));

import { useNotifyingRequest } from './use-notifying-request';

describe('useNotifyingRequest（失敗を知らせる書き込み）', () => {
  beforeEach(() => {
    toast.mockReset();
    localStorage.setItem('accessToken', 't');
  });
  afterEach(() => vi.unstubAllGlobals());

  const stubFetch = (impl: () => Promise<unknown>) => {
    const fetchMock = vi.fn(impl);
    vi.stubGlobal('fetch', fetchMock);
    return fetchMock;
  };

  it('成功したら応答を返し、何も知らせない', async () => {
    const res = { ok: true };
    const fetchMock = stubFetch(async () => res);
    const { result } = renderHook(() => useNotifyingRequest());
    expect(await result.current('保存できませんでした', 'roles/r1', 'PATCH', { name: '受付' })).toBe(res);
    expect(fetchMock).toHaveBeenCalledWith(
      expect.stringMatching(/\/api\/roles\/r1$/),
      expect.objectContaining({
        method: 'PATCH',
        body: '{"name":"受付"}',
        headers: expect.objectContaining({ Authorization: 'Bearer t' }),
      }),
    );
    expect(toast).not.toHaveBeenCalled();
  });

  it('断られたらサーバの説明を添えて知らせ、null を返す', async () => {
    stubFetch(async () => ({ ok: false, json: async () => ({ message: 'ロール「受付」はすでにあります。' }) }));
    const { result } = renderHook(() => useNotifyingRequest());
    expect(await result.current('ロールを保存できませんでした', 'roles/r1', 'PATCH')).toBeNull();
    expect(toast).toHaveBeenCalledWith({
      variant: 'destructive',
      title: 'ロールを保存できませんでした',
      description: 'ロール「受付」はすでにあります。',
    });
  });

  it('通信できなくても知らせる', async () => {
    stubFetch(async () => {
      throw new Error('offline');
    });
    const { result } = renderHook(() => useNotifyingRequest());
    expect(await result.current('削除できませんでした', 'roles/r1', 'DELETE')).toBeNull();
    expect(toast.mock.calls[0][0].description).toBe('再度お試しください。');
  });
});
