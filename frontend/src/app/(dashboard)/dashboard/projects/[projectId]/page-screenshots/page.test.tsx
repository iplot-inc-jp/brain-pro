import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { pickField } from '@/components/ui/pick-field.fixture';
import { pageScreenshotApi } from '@/lib/page-screenshots';
import PageScreenshotsPage from './page';

vi.mock('next/navigation', () => ({ useParams: () => ({ projectId: 'p1' }), useRouter: () => ({ push: vi.fn() }) }));
vi.mock('@/components/read-only-context', () => ({ useReadOnly: () => ({ canEdit: true, readOnly: false }) }));
vi.mock('@/lib/page-screenshots', async (original) => ({
  ...((await original()) as object),
  pageScreenshotApi: { list: vi.fn(), upload: vi.fn(), createLink: vi.fn(), remove: vi.fn(), importGithub: vi.fn() },
}));

const api = vi.mocked(pageScreenshotApi);
const shot = (id: string, slug: string) => ({
  id, projectId: 'p1', slug, caption: `画像${id}`, source: 'UPLOAD', blobUrl: `https://blob/${id}.png`, linkUrl: null, mimeType: null, filePath: null, order: 0, importedAt: '',
});

beforeEach(() => {
  vi.clearAllMocks();
  api.upload.mockResolvedValue({} as never);
  api.list.mockResolvedValue({
    connected: false,
    repoFullName: null,
    branch: null,
    items: [shot('a', '/orders'), shot('b', '/login')],
    screens: [
      { id: 's1', code: 'S-01', name: '注文一覧', slug: '/orders', images: [{ id: 'i1', url: 'https://blob/i1.png', title: 'S-01 注文一覧' }] },
      { id: 's2', code: 'S-02', name: '在庫', slug: '/stock', images: [] },
    ],
    usedIn: [{ slug: '/orders', nodeId: 'n1', nodeLabel: '注文を見る', flowId: 'f1', flowName: '受注' }],
  } as never);
});
const groupOf = async (slug: string) => within(await screen.findByRole('region', { name: slug }));
const file = (name: string) => new File(['x'], name, { type: 'image/png' });

describe('ページ別スクリーンショット', () => {
  it('同じ URL の画面一覧の画像と、使っている工程を並べて出す', async () => {
    render(<PageScreenshotsPage />);
    const orders = await groupOf('/orders');
    expect(orders.getAllByRole('img').map((i) => i.getAttribute('src'))).toEqual(['https://blob/a.png', 'https://blob/i1.png']);
    expect(orders.getByRole('link', { name: 'S-01 注文一覧' })).toHaveAttribute('href', '/dashboard/projects/p1/screens/s1');
    expect(orders.getByRole('link', { name: '受注：注文を見る' })).toHaveAttribute('href', '/dashboard/projects/p1/flows/f1');
    // 画像の無い画面も、足す場所として出す
    expect((await groupOf('/stock')).getByText('S-02 在庫')).toBeInTheDocument();
  });

  it('画像を押すと全画面で開き、別の URL の画像へも送れる', async () => {
    render(<PageScreenshotsPage />);
    const orders = await groupOf('/orders');
    fireEvent.click(orders.getAllByRole('button', { name: /全画面で見る/ })[0]);
    expect(screen.getByRole('dialog')).toHaveTextContent('2 / 3');
    fireEvent.keyDown(window, { key: 'ArrowRight' });
    expect(screen.getByRole('dialog')).toHaveAccessibleName('S-01 注文一覧');
    fireEvent.keyDown(window, { key: 'ArrowRight' });
    expect(screen.getByRole('dialog')).toHaveTextContent('/login');
  });

  it('URL の「画像を足す」から、複数の画像をまとめて登録する', async () => {
    render(<PageScreenshotsPage />);
    fireEvent.click((await groupOf('/stock')).getByRole('button', { name: '画像を足す' }));
    expect(pickField('画面の URL')).toHaveTextContent('/stock');
    fireEvent.change(document.querySelector('input[type=file]')!, { target: { files: [file('10_絞り込み.png'), file('2_一覧.png')] } });
    fireEvent.change(screen.getByLabelText('2_一覧.png の説明'), { target: { value: '一覧（空）' } });
    fireEvent.click(screen.getByRole('button', { name: '2枚を登録' }));
    await waitFor(() => expect(api.upload).toHaveBeenCalledTimes(2));
    expect(api.upload.mock.calls.map(([, f, slug, caption]) => [f.name, slug, caption])).toEqual([
      ['2_一覧.png', '/stock', '一覧（空）'],
      ['10_絞り込み.png', '/stock', '10_絞り込み'],
    ]);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(api.list).toHaveBeenCalledTimes(2);
  });

  it('途中で失敗した画像だけを残し、もう一度登録できる', async () => {
    api.upload.mockResolvedValueOnce({} as never).mockRejectedValueOnce(new Error('4MB を超えています'));
    render(<PageScreenshotsPage />);
    fireEvent.click((await groupOf('/stock')).getByRole('button', { name: '画像を足す' }));
    fireEvent.change(document.querySelector('input[type=file]')!, { target: { files: [file('1.png'), file('2.png')] } });
    fireEvent.click(screen.getByRole('button', { name: '2枚を登録' }));
    expect(await screen.findByText(/2.png：4MB を超えています/)).toBeInTheDocument();
    expect(screen.queryByLabelText('1.png の説明')).toBeNull();
    expect(screen.getByRole('button', { name: '1枚を登録' })).toBeEnabled();
  });

  it('画面の言葉に slug を出さない', async () => {
    const { container } = render(<PageScreenshotsPage />);
    await groupOf('/orders');
    fireEvent.click(screen.getByRole('button', { name: /GitHub から取り込む方法/ }));
    fireEvent.click(screen.getByRole('button', { name: '画像を登録' }));
    expect(container.textContent).not.toMatch(/slug/i);
    expect(screen.getByRole('dialog').textContent).not.toMatch(/slug/i);
  });
});
