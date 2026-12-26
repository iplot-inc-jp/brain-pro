// 確認事項・ご意見と決定の記録に共通の項目（出どころ・確かさ・番号）と、API の呼び出し。

import { localDateString } from '@/lib/local-date';

const API_URL = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:5021';

export type Confidence = 'CONFIRMED' | 'HYPOTHESIS' | 'UNCONFIRMED';

export const CONFIDENCE_LABELS: Record<Confidence, string> = {
  CONFIRMED: '確認済み',
  HYPOTHESIS: '仮説',
  UNCONFIRMED: '要確認',
};

/** 出どころ（資料名・日付・箇所）。 */
export interface RecordSource {
  title?: string;
  date?: string;
  place?: string;
}

export interface MeetingRef {
  id: string;
  title: string;
  heldAt: string | null;
}

/** 出どころを 1 行の文字にする（例: 質問表 2026-04-01 3行目）。 */
export function sourceText(source: RecordSource | null | undefined): string {
  return [source?.title, source?.date, source?.place].filter(Boolean).join(' ');
}

/** 「REQ-1、REQ-2」のような文字を番号の配列にする。 */
export function parseCodes(text: string): string[] {
  return Array.from(new Set(text.split(/[,、，;\s]+/).filter(Boolean)));
}

/** 2026-04-20 → 2026/4/20。時刻のある値は手元の時計での日付にする。未設定は空。 */
export function shortDate(value: string | null | undefined): string {
  const at = value && /T(?!00:00:00(\.0+)?Z$)/.test(value) ? new Date(value) : null;
  const day = at && !Number.isNaN(at.getTime()) ? localDateString(at) : value;
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(day ?? '');
  return m ? `${m[1]}/${Number(m[2])}/${Number(m[3])}` : '';
}

export async function requestJson<T>(method: string, path: string, body?: unknown): Promise<T> {
  const token = typeof window !== 'undefined' ? localStorage.getItem('accessToken') : null;
  const res = await fetch(`${API_URL}/api${path}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const text = await res.text();
  if (!res.ok) {
    let message: unknown;
    try {
      message = JSON.parse(text).message;
    } catch {
      // 本文が JSON でないとき（通信の途中で切れたなど）は決まった文を出す
    }
    const detail = Array.isArray(message) ? message.join('、') : message;
    throw new Error(typeof detail === 'string' && detail ? detail : `うまくいきませんでした（${res.status}）`);
  }
  return (text ? JSON.parse(text) : undefined) as T;
}
