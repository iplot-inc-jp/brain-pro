'use client';

import { useCallback } from 'react';
import { useToast } from '@/components/ui/use-toast';
import { responseMessage } from '@/lib/response-message';

const API_URL = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:5021';

/**
 * 書き込み（作成・更新・削除）の API 呼び出し。失敗したら理由をトーストで知らせて null を返す。
 * 呼び出し側は null のとき入力欄やダイアログを閉じずに残し、直して送り直せるようにする。
 */
export function useNotifyingRequest() {
  const { toast } = useToast();
  return useCallback(
    async (
      failure: string,
      path: string,
      method: 'POST' | 'PUT' | 'PATCH' | 'DELETE',
      body?: unknown,
    ): Promise<Response | null> => {
      let reason = '再度お試しください。';
      try {
        const token = localStorage.getItem('accessToken');
        const res = await fetch(`${API_URL}/api/${path}`, {
          method,
          headers: {
            'Content-Type': 'application/json',
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
          },
          body: body === undefined ? undefined : JSON.stringify(body),
        });
        if (res.ok) return res;
        reason = await responseMessage(res, reason);
      } catch (err) {
        console.error(`${failure}:`, err);
      }
      toast({ variant: 'destructive', title: failure, description: reason });
      return null;
    },
    [toast],
  );
}
