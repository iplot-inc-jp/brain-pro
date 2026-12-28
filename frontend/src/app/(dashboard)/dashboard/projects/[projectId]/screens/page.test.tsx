import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { screenApi } from '@/lib/screens';
import ScreensPage from './page';

vi.mock('next/navigation', () => ({ useParams: () => ({ projectId: 'p1' }), useRouter: () => ({ push: vi.fn() }) }));
vi.mock('@/lib/screens', async (original) => ({ ...((await original()) as object), screenApi: { list: vi.fn() } }));

const spec = (code: string, images: string[]) => ({
  id: code, projectId: 'p1', code, name: `画面${code}`, path: `/${code}`, roleNames: [], openQuestions: [], status: 'DRAFT', confidence: null,
  images: images.map((id) => ({ id, url: `https://blob/${id}.png`, caption: id === 'b' ? '空のとき' : null, filename: `${id}.png` })),
});

it('一覧の画像を押すと、その場で全画面で開き、次の画面の画像へ送れる', async () => {
  vi.mocked(screenApi.list).mockResolvedValue([spec('S-01', ['a', 'b']), spec('S-02', ['c'])] as never);
  render(<ScreensPage />);
  fireEvent.click(await screen.findByRole('button', { name: '画面S-01 の画像を全画面で表示' }));
  expect(screen.getByRole('dialog')).toHaveAccessibleName('S-01 画面S-01');
  fireEvent.keyDown(window, { key: 'ArrowRight' });
  expect(screen.getByRole('dialog')).toHaveAccessibleName('S-01 画面S-01（空のとき）');
  fireEvent.keyDown(window, { key: 'ArrowRight' });
  expect(screen.getByRole('dialog')).toHaveAccessibleName('S-02 画面S-02');
  expect(screen.getByRole('dialog')).toHaveTextContent('/S-02');
});
