import { PageScreenshotController } from './page-screenshot.controller';

const rows = (value: unknown) => ({ findMany: jest.fn().mockResolvedValue(value) });

describe('PageScreenshotController.list', () => {
  it('画像と一緒に、同じ URL の画面一覧の画像と、その URL を使う工程も返す', async () => {
    const prisma = {
      pageScreenshot: rows([
        {
          id: 'a', projectId: 'p1', source: 'UPLOAD', slug: '/orders', caption: '一覧', blobUrl: 'https://blob/a.png',
          linkUrl: null, mimeType: 'image/png', filePath: null, order: 0, importedAt: new Date('2026-01-05T00:00:00Z'),
        },
      ]),
      githubConnection: { findFirst: jest.fn().mockResolvedValue({ repoFullName: 'o/r', branch: 'main' }) },
      screen: rows([
        { id: 'sc1', code: 'S-01', name: '注文一覧', path: 'orders', images: [{ id: 'i1', blobUrl: '/uploads/i1.png', caption: null, filename: 'i1.png' }] },
        { id: 'sc2', code: 'S-02', name: '注文の登録', path: '/orders/new と /orders/copy', images: [] },
        { id: 'sc3', code: 'S-03', name: 'まだ URL がない', path: ' ', images: [] },
      ]),
      flowNodeScreen: rows([
        { slug: '/orders', node: { id: 'n1', label: '注文を見る', flow: { id: 'f1', name: '受注' } } },
      ]),
    };
    const list = await new PageScreenshotController(prisma as never, {} as never, {} as never).list('p1');

    expect(list).toMatchObject({ connected: true, repoFullName: 'o/r', items: [{ id: 'a', slug: '/orders' }] });
    expect(list.screens).toEqual([
      { id: 'sc1', code: 'S-01', name: '注文一覧', slug: '/orders', images: [{ id: 'i1', url: '/api/screen-images/i1/file', title: 'S-01 注文一覧' }] },
      { id: 'sc2', code: 'S-02', name: '注文の登録', slug: '/orders/new', images: [] },
      { id: 'sc2', code: 'S-02', name: '注文の登録', slug: '/orders/copy', images: [] },
    ]);
    expect(list.usedIn).toEqual([{ slug: '/orders', nodeId: 'n1', nodeLabel: '注文を見る', flowId: 'f1', flowName: '受注' }]);
    expect(prisma.flowNodeScreen.findMany.mock.calls[0][0].where).toEqual({ node: { flow: { projectId: 'p1' } } });
  });
});
