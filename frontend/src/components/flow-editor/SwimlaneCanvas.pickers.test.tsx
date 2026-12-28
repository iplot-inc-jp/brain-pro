import type { ComponentProps } from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { openPicker, pick } from '@/components/ui/pick-field.fixture';
import { SwimlaneCanvas } from './SwimlaneCanvas';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }), useParams: () => ({}) }));
vi.mock('@/lib/diagram-elements', async (original) => ({
  ...((await original()) as object),
  diagramElementApi: { list: vi.fn().mockResolvedValue([]) },
}));

const node = (id: string, x: number) => ({ id, label: `工程${id}`, type: 'PROCESS', roleId: 'r1', positionX: x, positionY: 34, order: 0 });
const draw = (props: object) =>
  render(
    <SwimlaneCanvas
      {...({
        projectId: 'p1',
        roles: [{ id: 'r1', name: '営業', color: '#000', type: 'HUMAN' }, { id: 'r2', name: '倉庫', color: '#111', type: 'HUMAN' }],
        informationTypes: [{ id: 'i1', name: '注文書', category: 'DOCUMENT' }, { id: 'i2', name: '在庫数', category: 'INFORMATION' }],
        flowData: { id: 'f1', name: '受注', nodes: [node('a', 70), node('b', 280), node('c', 490)], edges: [{ id: 'e1', sourceNodeId: 'a', targetNodeId: 'b' }], breadcrumbs: [], laneHeights: {} },
        ...props,
      } as unknown as ComponentProps<typeof SwimlaneCanvas>)}
    />,
  );
const openNode = () => fireEvent.click(document.querySelector('[data-id="a"]')!);

beforeEach(() => {
  localStorage.clear();
  // jsdom には大きさが無く、そのままだと矢印が描かれない
  vi.stubGlobal('ResizeObserver', class {
    constructor(private seen: (entries: { target: Element }[]) => void) {}
    observe(target: Element) { this.seen([{ target }]); }
    unobserve() {}
    disconnect() {}
  });
  vi.stubGlobal('DOMMatrixReadOnly', class { m22 = 1; });
  vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(150);
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(60);
});

describe('業務フローの右の欄で、モーダルから選ぶ', () => {
  it('工程のロールは、選ぶとすぐ保存する', async () => {
    const onUpdateNode = vi.fn();
    draw({ onUpdateNode });
    openNode();
    await pick('ロール', /倉庫/);
    expect(onUpdateNode).toHaveBeenCalledTimes(1);
    expect(onUpdateNode).toHaveBeenCalledWith('a', expect.objectContaining({ roleId: 'r2' }));
  });

  it('INPUT は選んだ順に並べ、「決定」ですぐ保存する', async () => {
    const onSaveNodeInformationLinks = vi.fn();
    draw({ onUpdateNode: vi.fn(), onSaveNodeInformationLinks });
    openNode();
    fireEvent.click(screen.getByRole('button', { name: 'INPUT（受け取る情報）を選択' }));
    fireEvent.click(screen.getByRole('option', { name: /在庫数/ }));
    fireEvent.click(screen.getByRole('option', { name: /注文書/ }));
    fireEvent.click(screen.getByRole('button', { name: '決定（2件）' }));
    expect(onSaveNodeInformationLinks.mock.calls).toEqual([['a', [
      { informationTypeId: 'i2', direction: 'INPUT', order: 0 },
      { informationTypeId: 'i1', direction: 'INPUT', order: 1 },
    ]]]);
  });

  it('矢印の接続先を替えられる。反対側の工程は選べない。運ぶ情報はすぐ保存する', async () => {
    const onReconnectEdge = vi.fn();
    const onUpdateEdge = vi.fn();
    draw({ onReconnectEdge, onUpdateEdge });
    await waitFor(() => expect(document.querySelector('.react-flow__edge')).toBeTruthy());
    fireEvent.click(document.querySelector('.react-flow__edge')!);
    expect(openPicker('接続先').getByRole('option', { name: /工程a/ })).toBeDisabled();
    fireEvent.click(screen.getByRole('option', { name: /工程c/ }));
    expect(onReconnectEdge).toHaveBeenCalledWith('e1', expect.objectContaining({ sourceNodeId: 'a', targetNodeId: 'c' }));
    await pick('受け渡す情報', /注文書/);
    expect(onUpdateEdge.mock.calls).toEqual([['e1', { informationTypeId: 'i1' }]]);
  });
});
