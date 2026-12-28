const put = jest.fn();
const get = jest.fn();
const head = jest.fn();
class BlobNotFoundError extends Error {}

jest.mock('@vercel/blob', () => ({ put, get, head, BlobNotFoundError }));

import { BlobStorageService } from './blob-storage.service';
import { cleanRange, fitRange } from './file-range';

const MB = 1024 * 1024;
const KEYS = ['BLOB_READ_WRITE_TOKEN', 'PRIVATE_BLOB_READ_WRITE_TOKEN'] as const;

/** ふつうのファイル（添付・画面の画像・取り込みの原本）の置き場所。 */
describe('BlobStorageService: ふつうのファイル', () => {
  const before = KEYS.map((key) => process.env[key]);
  const service = new BlobStorageService();
  const body = (text: string) => new Response(text).body;

  beforeEach(() => {
    jest.resetAllMocks();
    process.env.BLOB_READ_WRITE_TOKEN = 'public-token';
    process.env.PRIVATE_BLOB_READ_WRITE_TOKEN = 'private-token';
  });
  afterAll(() => {
    KEYS.forEach((key, i) => {
      if (before[i] === undefined) delete process.env[key];
      else process.env[key] = before[i];
    });
  });

  it('非公開の保管庫があれば、そちらへ保存する', async () => {
    put.mockResolvedValue({ pathname: 'screens/p1/a-x1.png', url: 'https://s.private.blob.vercel-storage.com/screens/p1/a-x1.png' });
    expect(await service.save('screens/p1/a.png', Buffer.from('x'), 'image/png')).toEqual({ url: 'private-file:screens/p1/a-x1.png' });
    expect(put).toHaveBeenCalledWith('screens/p1/a.png', expect.anything(), expect.objectContaining({
      access: 'private', token: 'private-token', addRandomSuffix: true,
    }));
    expect(service.directUpload()).toEqual({ access: 'private', token: 'private-token' });
  });

  it('非公開の保管庫が無ければ、これまでどおり', async () => {
    delete process.env.PRIVATE_BLOB_READ_WRITE_TOKEN;
    put.mockResolvedValue({ pathname: 'a', url: 'https://s.public.blob.vercel-storage.com/a' });
    expect(await service.save('a', Buffer.from('x'))).toEqual({ url: 'https://s.public.blob.vercel-storage.com/a' });
    expect(service.directUpload()).toEqual({ access: 'public', token: 'public-token' });
    delete process.env.BLOB_READ_WRITE_TOKEN;
    expect(service.directUpload()).toBeNull();
  });

  it('保存したものを、読み出しと受け渡しの両方で開ける', async () => {
    get.mockImplementation(async () => ({ stream: body('中身'), headers: new Headers({ 'content-length': '6', 'content-type': 'text/plain' }) }));
    expect((await service.read('private-file:ingestion/p1/見積 #1?.txt')).toString()).toBe('中身');
    // 記号の入った名前でも、別の場所を指さない
    expect(get.mock.calls[0][0]).toBe(`ingestion/p1/${encodeURIComponent('見積 #1?.txt')}`);
    expect(get.mock.calls[0][1]).toMatchObject({ access: 'private', token: 'private-token' });
    expect(await service.open('private-file:a')).toMatchObject({ status: 200, size: 6, contentRange: null });
  });

  it('無いもの・範囲の外・開いてはいけない場所', async () => {
    get.mockResolvedValue(null);
    expect(await service.open('private-file:none')).toBeNull();
    get.mockRejectedValue(new Error('Failed to fetch blob: 416 Range Not Satisfiable'));
    expect(await service.open('private-file:a', 'bytes=9-9')).toBe('bad-range');
    get.mockClear();
    for (const ref of ['private-blob:external-materials/p1/a.pdf', 'https://evil.example.com/a', 'http://169.254.169.254/', 'file:///etc/passwd', '/etc/passwd', 'drive:x']) {
      expect([ref, await service.open(ref)]).toEqual([ref, null]);
    }
    expect(get).not.toHaveBeenCalled();
  });

  describe('直接アップロードしたファイルの確認', () => {
    const at = (path: string, access = 'private', store = 's') => `https://${store}.${access}.blob.vercel-storage.com/${path}`;
    beforeEach(() => {
      head.mockImplementation(async (pathname: string, { token }: { token: string }) => {
        if (!pathname.includes('a.pdf')) throw new BlobNotFoundError();
        return { pathname, size: 7, url: at(encodeURI(pathname), token === 'private-token' ? 'private' : 'public') };
      });
    });

    it('このサービスの保管庫の、このプロジェクトの場所にあるものだけを認める', async () => {
      expect(await service.findUpload('p1', at('attachments/p1/a.pdf'))).toEqual({ url: 'private-file:attachments/p1/a.pdf', size: 7 });
      expect(await service.findUpload('p1', at(encodeURI('attachments/p1/資料a.pdf')))).toEqual({ url: 'private-file:attachments/p1/資料a.pdf', size: 7 });
      expect(await service.findUpload('p1', at('attachments/p1/a.pdf', 'public'))).toEqual({ url: at('attachments/p1/a.pdf', 'public'), size: 7 });
    });

    it.each([
      ['ほかのプロジェクト', at('attachments/p2/a.pdf')],
      ['上の階層へ戻る', at('attachments/p1/%2e%2e/p2/a.pdf')],
      ['上の階層へ戻る（区切りも隠す）', at('attachments/p1/..%2Fp2%2Fa.pdf')],
      ['取り込みの場所', at('ingestion/p1/a.pdf')],
      ['フォルダだけ', at('attachments/p1/')],
      ['別の保管庫', at('attachments/p1/a.pdf', 'private', 'other')],
      ['よそのサイト', 'https://evil.example.com/attachments/p1/a.pdf'],
      ['似せたドメイン', 'https://s.private.blob.vercel-storage.com.evil.example/attachments/p1/a.pdf'],
      ['暗号化なし', at('attachments/p1/a.pdf').replace('https', 'http')],
      ['まだ無いファイル', at('attachments/p1/none')],
      ['URL でない', 'attachments/p1/a.pdf'],
    ])('%s は認めない', async (_name, url) => {
      expect(await service.findUpload('p1', url)).toBeNull();
    });
  });
});

describe('Range', () => {
  it.each([
    [undefined, undefined],
    ['bytes=0-1', 'bytes=0-1'],
    ['bytes=100-', `bytes=100-${100 + 4 * MB - 1}`],
    [`bytes=0-${9 * MB}`, `bytes=0-${4 * MB - 1}`],
    ['bytes=-500', 'bytes=-500'],
    ['bytes=5-2', undefined],
    ['bytes=0-1,5-6', undefined],
    ['bytes=-', undefined],
    ['items=0-1', undefined],
  ])('%s → %s', (header, expected) => {
    expect(cleanRange(header)).toBe(expected);
  });

  it('大きさに合わせる', () => {
    expect(fitRange('bytes=2-100', 10)).toEqual({ start: 2, end: 9 });
    expect(fitRange('bytes=-3', 10)).toEqual({ start: 7, end: 9 });
    expect(fitRange('bytes=10-12', 10)).toBe('bad-range');
    expect(fitRange(undefined, 10)).toBeNull();
  });
});
