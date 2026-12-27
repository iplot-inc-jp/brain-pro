// @vitest-environment node
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { addTargets, pageTargets, PAGE_HISTORY, seenOperations, watchOperations, whenWritesSettle } from './operation-history';

const API_BASE = 'http://localhost:5021/api';
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const ROOT = join(__dirname, '../app/(dashboard)/dashboard/projects/[projectId]');

describe('ページごとの操作履歴の範囲', () => {
  it('プロジェクトのどのページも、範囲か、履歴が要らない理由を決めてある', () => {
    const pages = readdirSync(ROOT, { recursive: true })
      .map(String)
      .filter((file) => file === 'page.tsx' || file.endsWith('/page.tsx'))
      .map((file) => file.replace(/\/?page\.tsx$/, ''));
    expect(pages.length).toBeGreaterThan(50);
    expect(Object.keys(PAGE_HISTORY).sort()).toEqual(pages.sort());
  });

  it('アドレスから範囲を決める。1件だけの画面は、その1件の操作だけ', () => {
    expect(pageTargets('/dashboard/projects/p1/tasks/gantt', 'p1')).toBe('TASK');
    expect(pageTargets('/dashboard/projects/p1/tasks/t9', 'p1')).toBe('TASK:t9');
    expect(pageTargets('/dashboard/projects/p1/flows/f1', 'p1')).toBe('FLOW:f1');
    expect(pageTargets('/dashboard/projects/p1/flows/compare', 'p1')).toBeNull();
    expect(pageTargets('/dashboard/projects/p1/ai-usage', 'p1')).toBeNull();
  });

  it('その画面で起こした、範囲の外の操作も戻せるように足す', () => {
    expect(addTargets('MEETING_RECORD', ['TASK', 'MEETING_RECORD'])).toBe('MEETING_RECORD,TASK');
    expect(addTargets('FLOW:a', ['FLOW:b', 'FLOW:a'])).toBe('FLOW:a,FLOW:b');
    expect(addTargets('TASK:t1', ['TASK'])).toBe('TASK:t1');
    expect(addTargets('OBJECT_MAP', ['DATA_MODEL'])).toBe('OBJECT_MAP');
    expect(addTargets('DFD_LIST', ['DFD:d1'])).toBe('DFD_LIST,DFD:d1');
    expect(addTargets(null, [])).toBeNull();
    expect(addTargets(null, ['ROLE'])).toBe('ROLE');
  });
});

describe('変更の通信を見張る', () => {
  let answer: Array<(response: Response) => void>;
  let stop: () => void;
  beforeEach(() => {
    answer = [];
    vi.stubGlobal('window', globalThis);
    vi.stubGlobal('fetch', () => new Promise<Response>((resolve) => answer.push(resolve)));
    stop = watchOperations();
  });
  afterEach(() => {
    stop();
    vi.unstubAllGlobals();
  });
  const settled = async () => {
    let done = false;
    void whenWritesSettle(1000).then(() => (done = true));
    await pause(60);
    return () => done;
  };

  it('自分の API への変更が終わるまで待つ。読み取りは待たない', async () => {
    void fetch(`${API_BASE}/projects/p1/tasks`);
    expect((await settled())()).toBe(true);
    const saving = fetch(`${API_BASE}/tasks/t1`, { method: 'PUT' });
    const done = await settled();
    expect(done()).toBe(false);
    answer[1](new Response('{}', { headers: { 'X-Operation': 'TASK' } }));
    await saving;
    await pause(60);
    expect(done()).toBe(true);
    expect(seenOperations()).toEqual(['TASK']);
  });

  it('1回の操作が続けて送る保存は、最後の1つまで待つ', async () => {
    void (async () => {
      await fetch(`${API_BASE}/tasks/t1`, { method: 'PUT' });
      await fetch(`${API_BASE}/tasks/t2`, { method: 'PUT' });
    })();
    const done = await settled();
    answer[0](new Response('{}'));
    await pause(60);
    expect(answer).toHaveLength(2);
    expect(done()).toBe(false);
    answer[1](new Response('{}'));
    await pause(80);
    expect(done()).toBe(true);
  });

  it('待っても終わらなければ、あきらめて先へ進む', async () => {
    void fetch(`${API_BASE}/tasks/t1`, { method: 'DELETE' });
    await expect(whenWritesSettle(10)).resolves.toBeUndefined();
  });
});
