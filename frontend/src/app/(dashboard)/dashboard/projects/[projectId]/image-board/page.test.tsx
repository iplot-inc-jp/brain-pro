import { useEffect } from 'react';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ReadOnlyProvider } from '@/components/read-only-context';
import ImageBoardPage from './page';

vi.mock('next/navigation', () => ({ useParams: () => ({ projectId: 'p1' }) }));

// 描く面は jsdom で動かないため、開き直された回数だけを見る
const drawing = vi.hoisted(() => ({ mounts: 0 }));
vi.mock('next/dynamic', () => ({
  default: () =>
    function Board({ boardId }: { boardId: string }) {
      useEffect(() => {
        drawing.mounts += 1;
      }, []);
      return <div data-testid="board">{boardId}</div>;
    },
}));

const board = (id: string, title: string) => ({ id, projectId: 'p1', kind: 'ASIS', subProjectId: 's1', title, order: 0, updatedAt: '' });
let boards: ReturnType<typeof board>[];
let bodies: Record<string, unknown>;
beforeEach(() => {
  drawing.mounts = 0;
  bodies = {};
  boards = [board('b1', '受注の流れ'), board('b2', '出荷の流れ')];
  vi.stubGlobal('innerWidth', 1280);
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      const path = String(url).replace(/^.*\/api\//, '');
      if (init?.body) bodies[`${init.method} ${path}`] = JSON.parse(String(init.body));
      const id = path.match(/image-boards\/(.+)$/)?.[1];
      const body = id
        ? { ...boards.find((b) => b.id === id), scene: null }
        : path.endsWith('/image-boards')
          ? boards
          : [{ id: 's1', name: '販売', order: 0, parentId: null }];
      return new Response(JSON.stringify(body));
    }),
  );
});
afterEach(() => vi.unstubAllGlobals());

const show = (canEdit = true) =>
  render(
    <ReadOnlyProvider value={{ canEdit, level: canEdit ? 'EDIT' : 'VIEW', loading: false }}>
      <ImageBoardPage />
    </ReadOnlyProvider>,
  );
const bar = () => within(screen.getByRole('banner'));

describe('業務イメージボード', () => {
  it('ボードの名前は上の帯で変えられる', async () => {
    show();
    await screen.findByTestId('board');
    const name = bar().getByLabelText('ボード名');
    expect(name).toHaveValue('受注の流れ');
    await userEvent.clear(name);
    await userEvent.type(name, '見積の流れ');
    await userEvent.tab();
    await waitFor(() => expect(bodies['PATCH image-boards/b1']).toEqual({ title: '見積の流れ' }));
  });

  it('一覧を畳んで描く面を広げられる。全画面にしても、描いた内容は開き直さない', async () => {
    show();
    await screen.findByTestId('board');
    expect(screen.getByRole('navigation', { name: 'ボード一覧' })).toBeInTheDocument();
    await userEvent.click(bar().getByRole('button', { name: 'ボード一覧' }));
    expect(screen.queryByRole('navigation', { name: 'ボード一覧' })).toBeNull();
    await userEvent.click(bar().getByRole('button', { name: '全画面' }));
    await userEvent.click(screen.getByRole('button', { name: '全画面を終了' }));
    await userEvent.click(bar().getByRole('button', { name: 'ボード一覧' }));
    expect(screen.getByRole('navigation', { name: 'ボード一覧' })).toBeInTheDocument();
    expect(drawing.mounts).toBe(1);
  });

  it('スマホでは一覧を閉じて始め、ボードを選ぶとまた閉じる', async () => {
    vi.stubGlobal('innerWidth', 390);
    show();
    await screen.findByTestId('board');
    expect(screen.queryByRole('navigation', { name: 'ボード一覧' })).toBeNull();
    await userEvent.click(bar().getByRole('button', { name: 'ボード一覧' }));
    await userEvent.click(screen.getByRole('button', { name: '出荷の流れ' }));
    await waitFor(() => expect(screen.getByTestId('board')).toHaveTextContent('b2'));
    expect(screen.queryByRole('navigation', { name: 'ボード一覧' })).toBeNull();
  });

  it('ボードがまだ無いときは、一覧を開いたままにする', async () => {
    boards = [];
    vi.stubGlobal('innerWidth', 390);
    show();
    expect(await screen.findByRole('button', { name: '販売 にボードを作成' })).toBeInTheDocument();
    expect(bar().queryByRole('button', { name: 'ボード一覧' })).toBeNull();
  });

  it('編集できない人には、作成・削除・移動を出さない', async () => {
    show(false);
    await screen.findByTestId('board');
    expect(bar().getByLabelText('ボード名')).toBeDisabled();
    expect(screen.queryByRole('button', { name: /にボードを作成/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /を削除/ })).toBeNull();
    expect(screen.queryByRole('combobox')).toBeNull();
  });
});
