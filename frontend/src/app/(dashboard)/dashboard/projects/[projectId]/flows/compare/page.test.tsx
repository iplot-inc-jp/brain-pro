import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FlowData } from '@/components/flow-editor/flow-types';
import { openPicker, pick, pickField } from '@/components/ui/pick-field.fixture';
import FlowComparePage from './page';

const { nav } = vi.hoisted(() => ({ nav: { replace: vi.fn(), query: '' } }));
vi.mock('next/navigation', () => ({
  useParams: () => ({ projectId: 'p1' }),
  usePathname: () => '/compare',
  useRouter: () => ({ replace: nav.replace }),
  useSearchParams: () => new URLSearchParams(nav.query),
}));
// jsdom では図を描けないため、どの図を渡したかだけを見る
vi.mock('@/components/flow-editor/SwimlaneCanvas', () => ({
  SwimlaneCanvas: ({ flowData }: { flowData: FlowData }) => <div data-testid="canvas">{flowData.id}</div>,
}));

const list = [
  { id: 'a1', name: '受注（現状）', kind: 'ASIS' },
  { id: 'a2', name: '出荷（現状）', kind: 'ASIS' },
  { id: 't1', name: '受注（導入後）', kind: 'TOBE', asisFlowId: 'a1' },
  { id: 't2', name: '出荷（導入後）', kind: 'TOBE', asisFlowId: 'a2' },
];
beforeEach(() => {
  nav.replace.mockClear();
  nav.query = 'asis=a1&tobe=t1';
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      const path = url.replace(/^.*\/api\//, '');
      const flow = list.find((f) => path === `business-flows/${f.id}`);
      const body = path.endsWith('/all') ? list : flow ? { ...flow, nodes: [], edges: [] } : [];
      return new Response(JSON.stringify(body));
    }),
  );
});
afterEach(() => vi.unstubAllGlobals());

describe('ASIS と TOBE の比較', () => {
  it('両方を選んだあとも、上の帯で比べる業務フローを替えられる', async () => {
    render(<FlowComparePage />);
    await waitFor(() => expect(screen.getAllByTestId('canvas').map((c) => c.textContent)).toEqual(['a1', 't1']));
    const bar = screen.getByRole('banner');
    expect(pickField('TOBEフロー', bar)).toHaveTextContent('受注（導入後）');
    await pick('ASISフロー', '出荷（現状）', bar);
    expect(nav.replace).toHaveBeenCalledWith('/compare?asis=a2&tobe=t2');
  });

  it('選んでいない側には、選ぶよう案内する', async () => {
    nav.query = '';
    render(<FlowComparePage />);
    expect(await screen.findByText('上の「TOBE」から業務フローを選択してください')).toBeInTheDocument();
  });

  it('全画面にしても業務フローを替えられ、Esc で戻る', async () => {
    render(<FlowComparePage />);
    const bar = within(screen.getByRole('banner'));
    await userEvent.click(bar.getByRole('button', { name: '全画面' }));
    const fields = { name: /^(ASIS|TOBE)フロー：/ };
    expect(bar.queryByRole('button', fields)).toBeNull();
    expect(screen.getAllByRole('button', fields)).toHaveLength(2);
    // 選ぶ画面を Esc で閉じても、全画面のまま
    fireEvent.keyDown(openPicker('ASISフロー').getByRole('combobox'), { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(bar.queryByRole('button', fields)).toBeNull();
    fireEvent.keyDown(document.body, { key: 'Escape' });
    expect(bar.getAllByRole('button', fields)).toHaveLength(2);
  });
});
