import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const API = 'http://localhost:5021';
const FILE = '/api/attachments/a1/file';
const MIN = 60_000;

/** 券の置き場は画面全体で1つなので、テストごとに読み込み直す */
let ui: typeof import('./protected-file');
let lib: typeof import('@/lib/file-url');
let issued: number;
let answer: () => Promise<Response>;

beforeEach(async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  vi.resetModules();
  issued = 0;
  answer = async () => Response.json({ ticket: `t${++issued}`, expiresIn: 900 });
  vi.stubGlobal('fetch', vi.fn(() => answer()));
  localStorage.setItem('accessToken', 'login-1');
  ui = await import('./protected-file');
  lib = await import('@/lib/file-url');
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  localStorage.clear();
});

const src = (name: string) => screen.getByAltText(name).getAttribute('src');
const ready = (name = 'a') => waitFor(() => expect(src(name)).toBeTruthy());

describe('ログインした人だけが開けるファイル', () => {
  it('券が届くまでは読み込まず、届いたら券を付けて出す。何枚あっても取りに行くのは1回', async () => {
    render(<><ui.FileImage src={FILE} alt="a" /><ui.FileImage src={`${API}/api/screen-images/i1/file`} alt="b" /></>);
    expect(src('a')).toBeNull(); // 券なしで読みに行くと、壊れた画像になる
    await ready();
    expect(src('a')).toBe(`${API}${FILE}?t=t1`);
    expect(src('b')).toBe(`${API}/api/screen-images/i1/file?t=t1`);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(fetch).toHaveBeenCalledWith(`${API}/api/auth/file-ticket`, { method: 'POST', headers: { Authorization: 'Bearer login-1' } });
  });

  it('よその画像には券を付けず、券も取りに行かない', () => {
    const urls = ['https://example.com/api/x/file', 'data:image/png;base64,AA', '//evil.example.com/api/x/file', `${API}.evil.example.com/api/x/file`];
    render(<>{urls.map((url) => <ui.FileImage key={url} src={url} alt={url} />)}</>);
    urls.forEach((url) => expect(src(url)).toBe(url));
    expect(fetch).not.toHaveBeenCalled();
  });

  it('開いている間に券を取り直す。リンクは新しい券になり、画像は読み込み直さない', async () => {
    render(<><ui.FileImage src={FILE} alt="a" /><ui.FileLink href={`${FILE}?download=1`}>保存</ui.FileLink></>);
    await ready();
    await act(() => vi.advanceTimersByTimeAsync(11 * MIN));
    expect(issued).toBe(2);
    expect(screen.getByRole('link')).toHaveAttribute('href', `${API}${FILE}?download=1&t=t2`);
    expect(src('a')).toBe(`${API}${FILE}?t=t1`);
  });

  it('画像が開けなかったら、新しい券で1度だけ読み直す。消えたファイルで繰り返さない', async () => {
    render(<ui.FileImage src={FILE} alt="a" />);
    await ready();
    fireEvent.error(screen.getByAltText('a')); // 取ったばかりの券なら、券のせいではない
    expect(issued).toBe(1);
    await act(() => vi.advanceTimersByTimeAsync(5 * MIN));
    fireEvent.error(screen.getByAltText('a'));
    await waitFor(() => expect(src('a')).toBe(`${API}${FILE}?t=t2`));
    fireEvent.error(screen.getByAltText('a'));
    await act(() => vi.advanceTimersByTimeAsync(1000));
    expect(issued).toBe(2);
  });

  it('券を取れなくても、止まったままにしない。取れたら出す', async () => {
    const good = answer;
    answer = async () => new Response('', { status: 500 });
    render(<ui.FileImage src={FILE} alt="a" />);
    await ready();
    expect(src('a')).toBe(`${API}${FILE}`);
    fireEvent.error(screen.getByAltText('a'));
    answer = good;
    await act(() => vi.advanceTimersByTimeAsync(31_000));
    expect(src('a')).toBe(`${API}${FILE}?t=t1`);
  });

  it('別の人でログインし直したら、前の人の券は使わない', async () => {
    const first = render(<ui.FileImage src={FILE} alt="a" />);
    await ready();
    first.unmount();
    localStorage.setItem('accessToken', 'login-2');
    render(<ui.FileImage src={FILE} alt="a" />);
    expect(src('a')).toBeNull();
    await ready();
    expect(src('a')).toBe(`${API}${FILE}?t=t2`);
  });

  it('スリープから戻ってすぐ押しても、新しい券で開く', async () => {
    const assign = vi.fn();
    const tab = { opener: {}, location: { assign } };
    vi.stubGlobal('open', vi.fn(() => tab));
    render(<ui.FileLink href={FILE} target="_blank">開く</ui.FileLink>);
    await waitFor(() => expect(screen.getByRole('link')).toHaveAttribute('href', `${API}${FILE}?t=t1`));
    vi.setSystemTime(Date.now() + 60 * MIN); // 眠っている間は、取り直しの時計も止まる
    expect(fireEvent.click(screen.getByRole('link'))).toBe(false);
    await waitFor(() => expect(assign).toHaveBeenCalledWith(`${API}${FILE}?t=t2`));
    expect(tab.opener).toBeNull();
  });

  it('動画は、券が切れても同じ所から続ける', async () => {
    const { container } = render(<ui.FileVideo src={FILE} />);
    const video = container.querySelector('video')!;
    await waitFor(() => expect(video.getAttribute('src')).toBe(`${API}${FILE}?t=t1`));
    await act(() => vi.advanceTimersByTimeAsync(5 * MIN));
    video.currentTime = 754;
    fireEvent.error(video);
    await waitFor(() => expect(video.getAttribute('src')).toBe(`${API}${FILE}?t=t2`));
    video.currentTime = 0;
    fireEvent.loadedMetadata(video);
    expect(video.currentTime).toBe(754);
  });

  it('図を画像に書き出す前に、切れた券を替える', async () => {
    const { container } = render(<><ui.FileImage src={FILE} alt="a" /><img src="https://example.com/x.png" alt="b" /></>);
    await ready();
    vi.setSystemTime(Date.now() + 20 * MIN);
    await act(() => lib.refreshImages(container));
    expect(src('a')).toBe(`${API}${FILE}?t=t2`);
    expect(src('b')).toBe('https://example.com/x.png');
  });

  it('中身の読み込みでは、このサービスのファイルにだけログインの情報を付ける', async () => {
    await lib.fetchFile(FILE);
    await lib.fetchFile('https://example.com/a.xlsx');
    expect(vi.mocked(fetch).mock.calls).toEqual([
      [`${API}${FILE}`, { headers: { Authorization: 'Bearer login-1' } }],
      ['https://example.com/a.xlsx'],
    ]);
  });

  it('原本のリンクにできる URL だけを通す', () => {
    expect([FILE, 'https://example.com/a', 'javascript:alert(1)', 'drive:abc', '/dashboard', null].map(lib.openableFileUrl)).toEqual([
      FILE, 'https://example.com/a', null, null, null, null,
    ]);
  });
});
