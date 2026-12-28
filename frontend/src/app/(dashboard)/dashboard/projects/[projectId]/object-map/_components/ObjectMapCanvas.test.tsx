import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DiagramElementDto } from '@/lib/diagram-elements';
import type { DataObjectAnnotationDto, DataObjectDto } from '@/lib/data-objects';
import { ObjectMapCanvas, type ObjectMapCanvasProps } from './ObjectMapCanvas';

vi.mock('@/components/ui/use-toast', () => ({ toast: vi.fn(), useToast: () => ({ toast: vi.fn() }) }));
vi.mock('@/components/prompts/ai-model-select', () => ({ AiModelSelect: () => null }));

const image = {
  id: 'img',
  type: 'IMAGE',
  attachmentId: 'a1',
  positionX: 0,
  positionY: 0,
  width: 200,
  height: 150,
} as DiagramElementDto;
const scope = (id: string, visible: boolean) =>
  ({ id, kind: 'SCOPE', text: '', positionX: 0, positionY: 0, visible }) as DataObjectAnnotationDto;
const object = {
  id: 'o1',
  name: '注文',
  color: '#000000',
  positionX: 100,
  positionY: 100,
  tables: [],
  dfdNodes: [],
} as unknown as DataObjectDto;

const callbacks = {
  onSelectObject: vi.fn(),
  onObjectMoved: vi.fn(),
  onObjectMovedSilent: vi.fn(),
  onCreateRelation: vi.fn(),
  onUpdateRelation: vi.fn(),
  onDeleteRelation: vi.fn(),
  onAddObject: vi.fn(),
  onImportFromDfd: vi.fn(),
  onAddAnnotation: vi.fn(),
  onAnnotationMoved: vi.fn(),
  onUpdateAnnotationText: vi.fn(),
  onDeleteAnnotation: vi.fn(),
  onAddScope: vi.fn(),
  onScopeGeometryChanged: vi.fn(),
  onUpdateScope: vi.fn(),
  onDeleteScope: vi.fn(),
  onImportMermaid: vi.fn(),
  onDeleteImage: vi.fn(),
};
const setup = (props: Partial<ObjectMapCanvasProps> = {}) =>
  render(
    <ObjectMapCanvas
      objects={[]}
      relations={[]}
      annotations={[]}
      subProjects={[]}
      selectedObjectId={null}
      importing={false}
      {...callbacks}
      {...props}
    />,
  );

describe('ObjectMapCanvas', () => {
  beforeEach(() => vi.clearAllMocks());
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('選択した画像を、確認してから削除する', () => {
    const { container } = setup({ imageElements: [image] });
    expect(screen.queryByLabelText('画像を削除')).toBeNull();
    fireEvent.click(container.querySelector('image')!.parentElement!);
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    fireEvent.click(screen.getByLabelText('画像を削除'));
    expect(callbacks.onDeleteImage).not.toHaveBeenCalled();
    confirm.mockReturnValue(true);
    fireEvent.click(screen.getByLabelText('画像を削除'));
    expect(callbacks.onDeleteImage).toHaveBeenCalledWith('img');
  });

  it('個別に隠した囲みを、まとめて表示に戻せる', () => {
    setup({ annotations: [scope('s1', false), scope('s2', true), scope('s3', false)] });
    fireEvent.click(screen.getByRole('button', { name: '非表示の囲みを再表示（2）' }));
    expect(callbacks.onUpdateScope.mock.calls).toEqual([
      ['s1', { visible: true }],
      ['s3', { visible: true }],
    ]);
  });

  it('隠した囲みが無いとき、閲覧専用のときは「戻す」ボタンを出さない', () => {
    setup({ annotations: [scope('s2', true)] });
    expect(screen.queryByText(/非表示の囲みを再表示/)).toBeNull();
    cleanup();
    setup({ annotations: [scope('s1', false)], readOnly: true });
    expect(screen.queryByText(/非表示の囲みを再表示/)).toBeNull();
  });

  it('囲みを非表示にしている間の移動は、領域へ編入しない保存にする', () => {
    setup({ objects: [object] });
    const drag = () => {
      act(() => {
        fireEvent.pointerDown(screen.getByText('注文'), { button: 0, clientX: 0, clientY: 0 });
      });
      act(() => {
        fireEvent.pointerMove(window, { clientX: 50, clientY: 50 });
        fireEvent.pointerUp(window, { clientX: 50, clientY: 50 });
      });
    };
    drag();
    expect(callbacks.onObjectMoved).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: '囲みを非表示' }));
    drag();
    expect(callbacks.onObjectMoved).toHaveBeenCalledTimes(1);
    expect(callbacks.onObjectMovedSilent).toHaveBeenCalledTimes(1);
  });
});
