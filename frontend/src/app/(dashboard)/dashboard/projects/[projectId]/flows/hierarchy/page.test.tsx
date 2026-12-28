import { fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import FlowHierarchyPage from './page';

const { nav } = vi.hoisted(() => ({ nav: { push: vi.fn() } }));
vi.mock('next/navigation', () => ({ useParams: () => ({ projectId: 'p1' }), useRouter: () => nav }));

const flow = (id: string, name: string, parentId: string | null = null) => ({
  id, name, kind: 'ASIS', confidence: 'CONFIRMED', depth: parentId ? 1 : 0, parentId,
  folderId: null, subProjectId: null, nodeCount: 3, originNodeId: null, originNodeLabel: parentId ? '見積' : null,
});
let items: ReturnType<typeof flow>[];
beforeEach(() => {
  nav.push.mockClear();
  items = [flow('f1', '受注'), flow('f2', '見積づくり', 'f1')];
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(items))));
});
afterEach(() => vi.unstubAllGlobals());

describe('フロー階層マップ', () => {
  it('カードを押すと業務フローを開く。全画面のボタンは図の右下にある', async () => {
    render(<FlowHierarchyPage />);
    fireEvent.click(await screen.findByText('見積づくり'));
    expect(nav.push).toHaveBeenCalledWith('/dashboard/projects/p1/flows/f2');
    const bar = within(screen.getByRole('banner'));
    expect(bar.getByRole('link', { name: '業務フロー一覧に戻る' })).toBeInTheDocument();
    await userEvent.click(within(screen.getByRole('group', { name: '図の表示倍率' })).getByRole('button', { name: '全画面' }));
    expect(screen.getByRole('button', { name: '全画面を終了' }).closest('.fixed')).not.toBeNull();
  });

  it('親子が無くても、図の下に説明の帯を出さない。作り方は使い方にある', async () => {
    items = [flow('f1', '受注')];
    render(<FlowHierarchyPage />);
    await screen.findByText('受注');
    expect(screen.queryByText(/まだ親子/)).toBeNull();
    fireEvent.keyDown(document.body, { key: '/', shiftKey: true });
    expect(within(await screen.findByRole('dialog')).getByText(/詳細フロー作成/)).toBeInTheDocument();
  });

  it('業務フローが1つも無いときは、一覧へ案内する', async () => {
    items = [];
    render(<FlowHierarchyPage />);
    await userEvent.click(await screen.findByRole('button', { name: '業務フロー一覧へ' }));
    expect(nav.push).toHaveBeenCalledWith('/dashboard/projects/p1/flows');
  });
});
