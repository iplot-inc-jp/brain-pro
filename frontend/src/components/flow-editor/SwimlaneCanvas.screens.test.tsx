import type { ComponentProps } from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { toPng } from 'html-to-image';
import { Toaster } from '@/components/ui/toaster';
import { SwimlaneCanvas } from './SwimlaneCanvas';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }), useParams: () => ({}) }));
vi.mock('html-to-image', () => ({ toPng: vi.fn() }));
vi.mock('@/lib/diagram-elements', async (original) => ({
  ...((await original()) as object),
  diagramElementApi: { list: vi.fn().mockResolvedValue([]) },
}));

const image = (id: string, title: string) => ({ id, url: `https://blob/${id}.png`, title, source: 'SHOT' });
const link = (slug: string, images: unknown[]) => ({
  id: slug, slug, label: null, order: 0, imageUrl: null, figmaUrl: null, hasScreenshot: images.length > 0, images,
});
const node = (id: string, x: number, screens: unknown[] = []) => ({
  id, label: `工程${id}`, type: 'PROCESS', roleId: 'r1', positionX: x, positionY: 34, order: 0, screens,
});
const draw = (nodes: unknown[], props: object = {}) => {
  const all = {
        projectId: 'p1',
        roles: [{ id: 'r1', name: '営業', color: '#000', type: 'HUMAN' }],
        flowData: { id: 'f1', name: '受注', nodes, edges: [], breadcrumbs: [{ id: 'f1', name: '受注' }], laneHeights: {} },
        ...props,
  } as unknown as ComponentProps<typeof SwimlaneCanvas>;
  return render(<SwimlaneCanvas {...all} />);
};
const withImages = [
  node('a', 70, [link('/orders', [image('i1', '注文一覧'), image('i2', '空のとき')])]),
  node('b', 280, [link('/orders', [image('i1', '注文一覧')]), link('/orders/new', [image('i3', '注文の登録')])]),
  node('c', 490, [link('/no-image', [])]),
];
const toggle = () => screen.getByRole('button', { name: /画面を表示/ });
const leftOf = (id: string) =>
  Number(/translate\(([-\d.]+)px/.exec(document.querySelector<HTMLElement>(`[data-id="${id}"]`)!.style.transform)![1]);

beforeEach(() => {
  localStorage.clear();
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
});

describe('業務フローの「画面を表示」', () => {
  it('ふだんは画像を並べず、押すと工程の横に出す。設定はどのフローでも残る', async () => {
    const { unmount } = draw(withImages);
    expect(screen.queryByTestId('node-with-shots')).toBeNull();
    fireEvent.click(toggle());
    await waitFor(() => expect(screen.getAllByTestId('node-with-shots')).toHaveLength(2));
    expect(toggle()).toHaveAttribute('aria-pressed', 'true');
    // 後ろの工程は、画像の分だけ右へ動く
    expect(leftOf('b')).toBeGreaterThan(70 + 156 + 168);
    expect(leftOf('c')).toBeGreaterThan(leftOf('b') + 156 + 168);
    // 並べている間は、場所を動かせないことを伝える
    expect(screen.getByText(/位置とサイズを変更できません/)).toBeInTheDocument();
    expect(document.querySelector('[data-id="a"]')!.className).not.toContain('draggable');
    unmount();
    draw(withImages, { flowData: { id: 'f2', name: '別', nodes: withImages, edges: [], breadcrumbs: [], laneHeights: {} } });
    await waitFor(() => expect(screen.getAllByTestId('node-with-shots')).toHaveLength(2));
  });

  it('画像を押すと全画面で開き、続けて別の工程の画面へ送れる。同じ画像は1回だけ', async () => {
    draw(withImages);
    fireEvent.click(toggle());
    fireEvent.click((await screen.findAllByRole('button', { name: /全画面で表示/ }))[1]);
    const viewer = screen.getByRole('dialog');
    expect(viewer).toHaveAccessibleName('注文一覧');
    expect(viewer).toHaveTextContent('1 / 3');
    fireEvent.keyDown(window, { key: 'ArrowRight' });
    fireEvent.keyDown(window, { key: 'ArrowRight' });
    expect(screen.getByRole('dialog')).toHaveAccessibleName('注文の登録');
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('画像が1枚も無ければ、登録する場所を案内する。工程は今までどおり動かせる', async () => {
    draw([node('c', 70, [link('/no-image', [])])]);
    fireEvent.click(toggle());
    expect(await screen.findByText(/画面の画像がまだありません/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'ページ別スクリーンショット' })).toHaveAttribute(
      'href',
      '/dashboard/projects/p1/page-screenshots',
    );
    expect(document.querySelector('[data-id="c"]')!.className).toContain('draggable');
  });

  it('見るだけの図（比較・共有）には出さない', () => {
    localStorage.setItem('flow-show-screens', '1');
    draw(withImages, { embedded: true });
    expect(screen.queryByTestId('node-with-shots')).toBeNull();
  });

  it('PNG 出力は、読めない画像があっても代わりの絵で続け、だめだったときは知らせる', async () => {
    vi.mocked(toPng).mockRejectedValue(new Event('error'));
    render(<Toaster />);
    draw(withImages);
    fireEvent.click(screen.getByRole('button', { name: /画像で保存/ }));
    await waitFor(() => expect(toPng).toHaveBeenCalled());
    expect(vi.mocked(toPng).mock.calls[0][1]?.imagePlaceholder).toMatch(/^data:image\/svg/);
    expect((await screen.findAllByText('画像を出力できませんでした')).length).toBeGreaterThan(0);
  });
});
