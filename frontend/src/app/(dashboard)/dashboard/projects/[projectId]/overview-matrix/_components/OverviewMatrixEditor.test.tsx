import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ReadOnlyProvider } from '@/components/read-only-context';
import { flushPendingSaves } from '@/lib/operation-history';
import type { OverviewMatrixSnapshot } from '@/lib/overview-matrix';
import { OverviewMatrixEditor } from './OverviewMatrixEditor';

const axis = (axisIndex: number, name: string, labels: string[]) => ({
  id: `x${axisIndex}`,
  axisIndex,
  name,
  side: 'COL' as const,
  items: labels.map((label, order) => ({ id: `${axisIndex}-${order}`, label, order })),
});
const snapshot = (rows = ['新規', '図面変更'], cols = ['設計', '見積']) =>
  ({
    matrix: {
      id: 'm1',
      projectId: 'p1',
      name: '変更種別 × 必要な作業',
      purpose: null,
      cellMode: 'SYMBOL',
      tagOptions: [
        { key: '●', label: '必須', color: '#16a34a' },
        { key: '○', label: '必要なとき', color: '#d97706' },
      ],
    },
    axes: [axis(0, '変更種別', rows), axis(1, '必要な作業', cols)],
    cells: [{ rowItemId: '0-0', colItemId: '1-0', layerItemId: null, value: '●', note: null, isApplicable: true, reason: null }],
  }) as unknown as OverviewMatrixSnapshot;

let sent: { name: string; axes: { items: { label: string }[] }[]; cells: unknown[] } | null;
beforeEach(() => {
  sent = null;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (_url: string, init?: RequestInit) => {
      sent = JSON.parse(String(init?.body));
      return new Response(JSON.stringify(snapshot()));
    }),
  );
});
afterEach(() => vi.unstubAllGlobals());

const show = (data = snapshot(), canEdit = true) =>
  render(
    <ReadOnlyProvider value={{ canEdit, level: canEdit ? 'EDIT' : 'VIEW', loading: false }}>
      <OverviewMatrixEditor matrixId="m1" snapshot={data} backHref="/list" />
    </ReadOnlyProvider>,
  );

describe('俯瞰マトリクスの編集画面', () => {
  it('ふだんは表だけを見せ、行・列・凡例の設定は出さない', () => {
    show();
    expect(screen.getByRole('heading', { name: '変更種別 × 必要な作業' })).toBeInTheDocument();
    expect(within(screen.getByRole('table')).getByText('図面変更')).toBeInTheDocument();
    expect(screen.queryByDisplayValue('図面変更')).toBeNull();
    expect(screen.queryByDisplayValue('必須')).toBeNull();
    // 記号の意味は、設定を開かなくても分かる
    expect(screen.getByRole('list', { name: '記号の意味' })).toHaveTextContent('必須');
  });

  it('「編集」を押すと、行・列・3つ目の軸・マスの入れ方・名前がまとめて出る', async () => {
    show();
    await userEvent.click(screen.getByRole('button', { name: '編集' }));
    const panel = screen.getByRole('region', { name: '表の設定' });
    for (const name of [/^行/, /^列/, /^3つ目の軸/, /^マスの入れ方/, /^名前と目的/]) {
      expect(within(panel).getByRole('button', { name, expanded: true })).toBeInTheDocument();
    }
    expect(within(panel).getByDisplayValue('図面変更')).toBeInTheDocument();
    expect(within(panel).getByDisplayValue('見積')).toBeInTheDocument();
    expect(within(panel).getByDisplayValue('必須')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: '編集' }));
    expect(screen.queryByRole('region', { name: '表の設定' })).toBeNull();
  });

  it('行をまとめて貼り付けると、表に並び、ボタンを押さなくても保存される', async () => {
    show();
    await userEvent.click(screen.getByRole('button', { name: '編集' }));
    await userEvent.click(screen.getByLabelText('行を追加'));
    await userEvent.paste('仕様変更\n廃番');
    const table = screen.getByRole('table');
    expect(within(table).getByText('仕様変更')).toBeInTheDocument();
    expect(within(table).getByText('廃番')).toBeInTheDocument();
    await waitFor(() => expect(sent?.axes[0].items.map((i) => i.label)).toEqual(['新規', '図面変更', '仕様変更', '廃番']), { timeout: 2000 });
    expect(sent?.cells).toHaveLength(8);
    expect(await screen.findByText('保存しました')).toBeInTheDocument();
    // 返ってきた内容で、画面を上書きしない（保存のあいだに打った分が消えるため）
    expect(within(table).getByText('廃番')).toBeInTheDocument();
  });

  it('操作を戻す前と画面を離れるときは、待たずに保存する', async () => {
    const { unmount } = show();
    await userEvent.click(screen.getByRole('button', { name: '編集' }));
    await userEvent.type(screen.getByDisplayValue('図面変更'), '2');
    act(() => flushPendingSaves());
    expect(sent?.axes[0].items[1].label).toBe('図面変更2');
    sent = null;
    unmount();
    expect(sent).toBeNull();
  });

  it('保存できなかったら、そう出して、もう一度送れる', async () => {
    vi.mocked(fetch).mockResolvedValueOnce(new Response('{}', { status: 500 }));
    show();
    await userEvent.click(screen.getByRole('button', { name: '編集' }));
    await userEvent.type(screen.getByDisplayValue('図面変更'), '2');
    act(() => flushPendingSaves());
    expect(await screen.findByRole('alert')).toHaveTextContent('保存できませんでした');
    await userEvent.click(screen.getByRole('button', { name: 'もう一度保存' }));
    expect(await screen.findByText('保存しました')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('行も列もまだ無い表では、はじめから設定を開いておく', () => {
    show(snapshot([], []));
    expect(screen.getByRole('region', { name: '表の設定' })).toBeInTheDocument();
  });

  it('編集できない人には、「編集」と「保存」を出さない', () => {
    show(snapshot(), false);
    expect(screen.getByRole('table')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '編集' })).toBeNull();
    expect(screen.queryByRole('button', { name: /保存/ })).toBeNull();
  });
});
