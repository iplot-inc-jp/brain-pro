import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { KnownItem } from '@/lib/known-items';
import { KnownItems } from './known-items';
import { AiSuggestDialog } from '@/components/issue-trees/ai-suggest-dialog';
import { ExcelAiImportDialog } from '@/components/excel-ai-import-dialog';
import { RiskSuggestDialog } from '@/components/risks/risk-suggest-dialog';

vi.mock('@/components/prompts/ai-model-select', () => ({ AiModelSelect: () => null }));

const item = (p: Partial<KnownItem>): KnownItem => ({ model: 'risk', id: 'r1', name: '移行が遅れる', state: 'ACTIVE', status: '対応中', reason: null, ...p });
const ACTIVE = item({ reason: '議事録で再度話題になった' });
const GONE = item({ id: 'r2', name: '担当が辞める', state: 'DELETED', status: '2026-12-20に人が削除' });

let sent: { path: string; body: unknown }[];
let reply: (path: string) => Response | object;
beforeEach(() => {
  sent = [];
  reply = () => ({ restored: { model: 'risk', id: 'r2', label: '「担当が辞める」' } });
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit = {}) => {
    const path = new URL(String(url)).pathname;
    sent.push({ path, body: typeof init.body === 'string' ? JSON.parse(init.body) : undefined });
    const result = reply(path);
    return result instanceof Response ? result : Response.json(result);
  }));
});
afterEach(() => vi.unstubAllGlobals());

describe('KnownItems', () => {
  it('登録済みと削除済みを分け、状態と理由を出す。何も無ければ出さない', () => {
    const { rerender, container } = render(<KnownItems projectId="p1" items={[ACTIVE, GONE]} />);
    const live = within(screen.getByRole('region', { name: '登録済み 1件' }));
    expect(live.getByText('移行が遅れる')).toBeTruthy();
    expect(live.getByText('対応中')).toBeTruthy();
    expect(live.getByText('議事録で再度話題になった')).toBeTruthy();
    expect(live.queryByRole('button')).toBeNull();
    expect(within(screen.getByRole('region', { name: '削除済み 1件' })).getByText('2026-12-20に人が削除')).toBeTruthy();
    rerender(<KnownItems projectId="p1" items={undefined} />);
    expect(container.textContent).toBe('');
  });

  it('削除済みは、その場で復元できる。画面にも知らせる', async () => {
    const onRestored = vi.fn();
    render(<KnownItems projectId="p1" items={[GONE]} onRestored={onRestored} />);
    await userEvent.click(screen.getByRole('button', { name: '「担当が辞める」を復元' }));
    await screen.findByText('復元済み');
    expect(sent).toEqual([{ path: '/api/projects/p1/deleted-items/restore', body: { model: 'risk', id: 'r2' } }]);
    expect(onRestored).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('復元できなければ、サーバーの理由を出し、もう一度押せる', async () => {
    reply = () => Response.json({ message: '同じ名前の項目があるため、復元できません。' }, { status: 409 });
    render(<KnownItems projectId="p1" items={[GONE]} />);
    await userEvent.click(screen.getByRole('button', { name: '「担当が辞める」を復元' }));
    expect((await screen.findByRole('alert')).textContent).toContain('同じ名前の項目があるため');
    expect(screen.getByRole('button', { name: '「担当が辞める」を復元' })).toBeEnabled();
  });
});

describe('AI の画面', () => {
  it('リスクの抽出: 新しい候補が無くても、登録済み・削除済みが分かる。復元すると一覧を読み直す', async () => {
    const onRestored = vi.fn();
    reply = (path) => (path.endsWith('/risks/suggest') ? { suggestions: [], known: [ACTIVE, GONE], sources: [] } : { restored: {} });
    render(<RiskSuggestDialog projectId="p1" onRegistered={vi.fn()} onRestored={onRestored} onClose={vi.fn()} />);
    await userEvent.click(screen.getByRole('button', { name: '抽出' }));
    await screen.findByText('移行が遅れる');
    await userEvent.click(screen.getByRole('button', { name: '「担当が辞める」を復元' }));
    await waitFor(() => expect(onRestored).toHaveBeenCalled());
  });

  it('課題ツリーの候補: 新しい候補と分けて出す', async () => {
    render(
      <AiSuggestDialog
        open onOpenChange={vi.fn()} projectId="p1" parentId="n1" parentLabel="在庫が多い" onAdopt={vi.fn()}
        onFetch={async () => ({ ok: true, keyMissing: false, suggestions: [{ label: '発注が早い', kind: 'CAUSE' }], known: [item({ model: 'issueNode', id: 'n9', name: '安全在庫が多い', status: '登録済' })] })}
      />,
    );
    await screen.findByText('発注が早い');
    expect(within(screen.getByRole('region', { name: '登録済み 1件' })).getByText('安全在庫が多い')).toBeTruthy();
    expect(screen.getByRole('button', { name: '採用（1件）' })).toBeTruthy();
  });

  it('Excel の取込: 作らなかったものを、理由ごとに出す', async () => {
    reply = () => ({ created: 0, rootCount: 0, preview: [], known: [item({ model: 'task', id: 't1', name: '設計', status: '進行中' }), { ...GONE, model: 'task' }] });
    render(<ExcelAiImportDialog open onOpenChange={vi.fn()} projectId="p1" onImported={vi.fn()} />);
    await userEvent.upload(document.querySelector('input[type=file]') as HTMLInputElement, new File(['x'], 'a.xlsx', { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
    await userEvent.click(screen.getByRole('button', { name: 'AIでタスク生成' }));
    await screen.findByRole('region', { name: '登録済み 1件' });
    expect(screen.getByRole('region', { name: '削除済み 1件' })).toBeTruthy();
  });
});
