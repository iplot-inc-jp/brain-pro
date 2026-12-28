import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactFlowProps } from '@xyflow/react';
import { Children, isValidElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DfdDiagram } from '@/lib/dfd';
import { DfdCanvas, type DfdCanvasProps } from './DfdCanvas';

const { toast, elements, flow } = vi.hoisted(() => ({
  toast: vi.fn(),
  elements: { list: vi.fn(), patch: vi.fn(), remove: vi.fn(), create: vi.fn() },
  flow: { props: {} as Record<string, unknown> },
}));
vi.mock('next/navigation', () => ({ useParams: () => ({ projectId: 'p1' }) }));
vi.mock('@/components/ui/use-toast', () => ({ toast, useToast: () => ({ toast }) }));
vi.mock('@/lib/diagram-elements', () => ({ diagramElementApi: elements }));
// jsdom では図を操作できないため、キャンバスに渡した内容を取り出して直接呼ぶ
vi.mock('@xyflow/react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@xyflow/react')>();
  return {
    ...actual,
    ReactFlow: (props: Record<string, unknown>) => {
      flow.props = props;
      // 図の上に置く部品（Panel と拡大のバー）だけは描く
      return Children.toArray(props.children as ReactNode).filter(
        (child) => isValidElement(child) && (child.type === actual.Panel || (child.type as { name?: string }).name === 'FlowZoomBar'),
      );
    },
  };
});

const canvas = () => flow.props as unknown as Required<ReactFlowProps>;
const image = {
  id: 'img',
  type: 'IMAGE',
  attachmentId: 'a1',
  positionX: 0,
  positionY: 0,
  width: 200,
  height: 150,
};
const node = (id: string, positionX: number) =>
  ({ id, kind: 'FUNCTION', label: id, number: null, positionX, positionY: 0 }) as const;
const diagram: DfdDiagram = {
  id: 'd1',
  projectId: 'p1',
  flowId: null,
  title: null,
  docId: null,
  authorName: null,
  approverName: null,
  updatedAt: '2026-01-01T00:00:00Z',
  nodes: [node('n1', 0), node('n2', 400)],
  flows: [
    { id: 'f1', sourceNodeId: 'n1', targetNodeId: 'n2', dataItem: '', informationTypeId: null, order: 0 },
  ],
  unlinkedDataStoreCount: 0,
};
const dragged = (id: string, type: string, x: number, y: number) =>
  ({ id, type, position: { x, y }, data: {} }) as never;
const imageNode = () => canvas().nodes.find((n) => n.id === 'img');

async function setup(props: Partial<DfdCanvasProps> = {}) {
  render(<DfdCanvas diagram={diagram} {...props} />);
  await waitFor(() => expect(imageNode()).toBeTruthy());
}

describe('DfdCanvas', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    elements.list.mockResolvedValue([image]);
    elements.patch.mockResolvedValue({});
    elements.remove.mockResolvedValue(undefined);
  });
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('空の図では、何から置くかを案内する。閲覧専用では「まだ何もない」とだけ伝える', async () => {
    elements.list.mockResolvedValue([]);
    const empty = { ...diagram, nodes: [], flows: [] };
    const { unmount } = render(<DfdCanvas diagram={empty} onAddNode={vi.fn()} onSavePositions={vi.fn()} />);
    expect(await screen.findByText(/「処理」や「外部実体」を押して配置し/)).toBeInTheDocument();
    unmount();
    render(<DfdCanvas diagram={empty} />);
    expect(await screen.findByText('この図には、まだ何もありません。')).toBeInTheDocument();
    expect(screen.queryByText(/押して配置し/)).toBeNull();
  });

  it('接続側が未保存の矢印は、向かい合う辺につなぐ', async () => {
    await setup();
    expect(canvas().edges[0]).toMatchObject({ sourceHandle: 'right', targetHandle: 'left' });
  });

  it('全画面にすると、画面いっぱいに固定される（位置指定が重ならない）', async () => {
    await setup();
    fireEvent.click(screen.getByRole('button', { name: '全画面' }));
    const root = screen.getByRole('button', { name: '全画面を終了' }).closest('.bg-white.inset-0');
    expect(root?.classList.contains('fixed')).toBe(true);
    expect(root?.classList.contains('relative')).toBe(false);
  });

  it('まとめて動かしたノード・付箋・画像を、すべて保存する', async () => {
    const onSavePositions = vi.fn();
    const onUpdateAnnotation = vi.fn();
    await setup({ onSavePositions, onUpdateAnnotation });
    const moved = [
      dragged('n1', 'function', 10, 20),
      dragged('n2', 'function', 410, 20),
      dragged('memo', 'annotation', 5, 6),
      dragged('img', 'imageElement', 7, 8),
    ];
    const expected = [
      { id: 'n1', positionX: 10, positionY: 20 },
      { id: 'n2', positionX: 410, positionY: 20 },
    ];

    act(() => canvas().onNodeDragStop({} as never, moved[0], moved));
    expect(onSavePositions.mock.calls).toEqual([[expected]]);
    expect(onUpdateAnnotation).toHaveBeenCalledWith('memo', { positionX: 5, positionY: 6 });
    expect(elements.patch).toHaveBeenCalledWith('img', { positionX: 7, positionY: 8 });
    // 再描画されても、動かした画像が元の位置に戻らない
    expect(imageNode()?.position).toEqual({ x: 7, y: 8 });

    act(() => canvas().onSelectionDragStop({} as never, moved.slice(0, 2)));
    expect(onSavePositions.mock.calls[1]).toEqual([expected]);
  });

  it('保存に失敗したら理由を知らせる', async () => {
    await setup({ onSavePositions: () => Promise.reject(new Error('権限がありません')) });
    const moved = dragged('n1', 'function', 1, 1);
    act(() => canvas().onNodeDragStop({} as never, moved, [moved]));
    await waitFor(() => expect(toast).toHaveBeenCalled());
    expect(toast.mock.calls[0][0]).toMatchObject({
      variant: 'destructive',
      description: '権限がありません',
    });
  });

  it('画像は確認してから削除し、失敗したら残す', async () => {
    await setup({ onSavePositions: vi.fn() });
    const remove = () => act(async () => (imageNode()!.data.onDelete as (id: string) => void)('img'));
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    await remove();
    expect(elements.remove).not.toHaveBeenCalled();

    confirm.mockReturnValue(true);
    elements.remove.mockRejectedValueOnce(new Error('削除できません'));
    await remove();
    expect(toast).toHaveBeenCalledTimes(1);
    expect(imageNode()).toBeTruthy();

    await remove();
    expect(imageNode()).toBeUndefined();
  });

  it('閲覧専用では、画像を動かすことも削除することもできない', async () => {
    await setup();
    expect(imageNode()?.draggable).toBe(false);
    expect(imageNode()?.data.onDelete).toBeUndefined();
    expect(imageNode()?.data.onResizeEnd).toBeUndefined();
  });
});
