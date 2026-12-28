import { loadPageImages } from './page-images';
import { screenSlugs } from './screen-slug';

const shot = (id: string, slug: string, patch = {}) => ({
  id, slug, caption: id, source: 'UPLOAD', blobUrl: `https://blob/${id}.png`, linkUrl: null, ...patch,
});
const image = (id: string, patch = {}) => ({
  id, blobUrl: `https://blob/${id}.png`, caption: null, filename: `${id}.png`, ...patch,
});

function prismaWith(shots: unknown[], screens: unknown[]) {
  return {
    pageScreenshot: { findMany: jest.fn().mockResolvedValue(shots) },
    screen: { findMany: jest.fn().mockResolvedValue(screens) },
  } as never;
}

describe('loadPageImages（URL ごとの画面の画像）', () => {
  it('同じ URL の、ページ別の画像と画面一覧の画像を全部まとめる', async () => {
    const pages = await loadPageImages(
      prismaWith(
        [shot('a', '/orders/[id]'), shot('b', '/orders/[id]', { caption: '' }), shot('c', '/login')],
        [
          { code: 'S-11', name: '注文の詳細', path: 'orders/[id]/', images: [image('i1')] },
          { code: 'S-12', name: '注文の履歴', path: '/orders/[id]', images: [image('i2', { caption: '空のとき' })] },
          { code: 'S-90', name: '別の画面', path: '/other', images: [image('i9')] },
        ],
      ),
      'p1',
      ['/orders/[id]'],
    );
    expect(pages.imagesOf('/orders/[id]')).toEqual([
      { id: 'a', url: '/api/page-screenshots/a/file', title: 'a', source: 'SHOT' },
      { id: 'b', url: '/api/page-screenshots/b/file', title: '/orders/[id]', source: 'SHOT' },
      { id: 'i1', url: '/api/screen-images/i1/file', title: 'S-11 注文の詳細', source: 'SCREEN' },
      { id: 'i2', url: '/api/screen-images/i2/file', title: 'S-12 注文の履歴（空のとき）', source: 'SCREEN' },
    ]);
    expect(pages.imagesOf('/none')).toEqual([]);
  });

  it('工程に付けた画面名の頭が画面 ID なら、その画面の画像を先頭にする', async () => {
    const pages = await loadPageImages(
      prismaWith(
        [shot('a', '/x')],
        [
          { code: 'S-1', name: '一覧', path: '/x', images: [image('i1')] },
          { code: 'S-12', name: '詳細', path: '/x', images: [image('i2')] },
        ],
      ),
      'p1',
      ['/x'],
    );
    expect(pages.imagesOf('/x', 'S-12 詳細・進行').map((i) => i.id)).toEqual(['i2', 'a', 'i1']);
    expect(pages.imagesOf('/x', 's-1').map((i) => i.id)).toEqual(['i1', 'a', 'i2']);
    expect(pages.imagesOf('/x', '注文').map((i) => i.id)).toEqual(['a', 'i1', 'i2']);
  });

  it('Figma は画像にしない。画像の URL を貼ったものは使う', async () => {
    const pages = await loadPageImages(
      prismaWith(
        [
          shot('f', '/x', { source: 'FIGMA', blobUrl: null, linkUrl: 'https://figma.com/x' }),
          shot('u', '/x', { source: 'IMAGE_URL', blobUrl: null, linkUrl: 'https://img/u.png' }),
        ],
        [],
      ),
      'p1',
      ['/x'],
    );
    expect(pages.imagesOf('/x').map((i) => i.url)).toEqual(['https://img/u.png']);
    expect(pages.shotOf('/x')).toMatchObject({ id: 'f', source: 'FIGMA' });
  });

  it('サーバーのディスクに置いた画面一覧の画像も、同じ受け渡し口で読む', async () => {
    const pages = await loadPageImages(
      prismaWith([], [{ code: 'S-1', name: '一覧', path: '/x', images: [image('i1', { blobUrl: '/uploads/i1.png' })] }]),
      'p1',
      ['/x'],
    );
    expect(pages.imagesOf('/x')).toEqual([{ id: 'i1', url: '/api/screen-images/i1/file', title: 'S-1 一覧', source: 'SCREEN' }]);
  });

  it('1つの画面に URL を2つ書いてあれば、どちらの URL でも画像が出る', async () => {
    const pages = await loadPageImages(
      prismaWith([], [{ code: 'S-50', name: '現場', path: '/floor と /floor/[id]', images: [image('i1')] }]),
      'p1',
      ['/floor/[id]'],
    );
    for (const slug of ['/floor', '/floor/[id]']) expect(pages.imagesOf(slug).map((i) => i.id)).toEqual(['i1']);
  });

  it('つながった画面が無ければ読みに行かない', async () => {
    const prisma = prismaWith([], []);
    await loadPageImages(prisma, 'p1', []);
    expect((prisma as unknown as { screen: { findMany: jest.Mock } }).screen.findMany).not.toHaveBeenCalled();
  });
});

describe('screenSlugs（画面一覧の URL 欄を、URL ごとに分ける）', () => {
  it.each([
    ['/floor と /floor/[id]', ['/floor', '/floor/[id]']],
    ['/a、/b/\n/c, /a', ['/a', '/b', '/c']],
    ['orders/', ['/orders']],
    ['/商品と在庫/一覧', ['/商品と在庫/一覧']],
    ['/a/b?x=1,2', ['/a/b?x=1,2']],
    [' ', []],
    [null, []],
  ])('%j', (path, slugs) => expect(screenSlugs(path)).toEqual(slugs));
});
