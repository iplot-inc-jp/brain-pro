import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createGoogleDoc, meetingDocHtml, shareWithCompany } from './google-create';

const meeting = {
  title: '第3回 定例会',
  heldAt: '2026-12-10T01:00:00.000Z',
  attendees: '山田、佐藤',
  agenda: null,
  minutes: '## 話したこと\n・在庫 <b>の</b>見方\n・**締め日**の扱い\n次回に続ける',
  decisions: '・来月から始める',
  nextActions: null,
};

let calls: { url: string; init?: RequestInit }[];
let answer: (url: string) => Response;
beforeEach(() => {
  calls = [];
  answer = () => new Response('{}');
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    calls.push({ url, init });
    return answer(url);
  }));
});
afterEach(() => vi.unstubAllGlobals());

describe('meetingDocHtml', () => {
  it('会議の記録を、見出しと箇条書きのある文書にする。書いていない項目は出さない', () => {
    const html = meetingDocHtml(meeting);
    expect(html).toContain('<h1>第3回 定例会</h1>');
    expect(html).toContain('2026/12/10');
    expect(html).toContain('<h2>議事録</h2><h3>話したこと</h3><ul><li>在庫 &lt;b&gt;の&lt;/b&gt;見方</li><li><b>締め日</b>の扱い</li></ul><p>次回に続ける</p>');
    expect(html).toContain('<h2>決定事項</h2><ul><li>来月から始める</li></ul>');
    expect(html).not.toContain('議題');
    expect(html).not.toContain('ネクストアクション');
  });
});

describe('createGoogleDoc', () => {
  it('中身つきのGoogleドキュメントを作り、開くURLを返す', async () => {
    answer = () => new Response(JSON.stringify({ id: 'abc', webViewLink: 'https://docs.google.com/document/d/abc/edit?usp=drivesdk' }));
    expect(await createGoogleDoc('tok', '議事録', '<h1>題</h1>')).toEqual({ id: 'abc', url: 'https://docs.google.com/document/d/abc/edit' });
    expect(calls[0].url).toMatch(/^https:\/\/www\.googleapis\.com\/upload\/drive\/v3\/files\?uploadType=multipart/);
    const headers = calls[0].init!.headers as Record<string, string>;
    expect(headers.Authorization).toBe('Bearer tok');
    const body = String(calls[0].init!.body);
    expect(body).toContain('{"name":"議事録","mimeType":"application/vnd.google-apps.document"}');
    expect(body).toContain('text/html; charset=UTF-8\r\n\r\n<h1>題</h1>');
  });

  it('断られたときは、次に何をすればよいかを伝える', async () => {
    const google = (status: number, reason: string) => () => new Response(JSON.stringify({ error: { code: status, message: 'x', errors: [{ reason }] } }), { status });
    answer = google(403, 'accessNotConfigured');
    await expect(createGoogleDoc('tok', 'a', '')).rejects.toThrow(/Drive API/);
    answer = google(403, 'storageQuotaExceeded');
    await expect(createGoogleDoc('tok', 'a', '')).rejects.toThrow(/空き/);
    answer = google(401, 'authError');
    await expect(createGoogleDoc('tok', 'a', '')).rejects.toThrow(/もう一度/);
  });
});

describe('shareWithCompany', () => {
  const as = (emailAddress: string) => (url: string) => new Response(JSON.stringify(url.includes('/about') ? { user: { emailAddress } } : {}));
  it('会社のアカウントなら、同じ会社の人が編集できるようにする', async () => {
    answer = as('a@example.co.jp');
    expect(await shareWithCompany('tok', 'abc')).toBe('example.co.jp');
    expect(calls[1].url).toContain('/files/abc/permissions');
    expect(JSON.parse(String(calls[1].init!.body))).toEqual({ type: 'domain', role: 'writer', domain: 'example.co.jp', allowFileDiscovery: false });
  });
  it('個人のGmailなら、何も共有しない', async () => {
    answer = as('a@gmail.com');
    expect(await shareWithCompany('tok', 'abc')).toBeNull();
    expect(calls).toHaveLength(1);
  });
});
