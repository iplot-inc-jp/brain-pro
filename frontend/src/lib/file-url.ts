/**
 * ファイル（添付・画面の画像・取り込んだ原本）を開くための URL。
 *
 * ファイルは、ログインしていて、そのプロジェクトを見られる人だけが開ける。画像やリンクにはログインの情報を
 * 付けられないので、短い間だけ使える券（?t=）を URL に付ける。画面では components/ui/protected-file.tsx の部品を使う。
 */
const API_URL = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:5021';

/** 添付の場所。券は付いていないので、画像やリンクには protected-file の部品を通して渡す。 */
export const attachmentFileUrl = (attachmentId: string): string => `${API_URL}/api/attachments/${attachmentId}/file`;

export const screenImageFileUrl = (imageId: string): string => `${API_URL}/api/screen-images/${imageId}/file`;

/** このサービスのファイルなら、API の URL（絶対）にして返す。よその URL や data: なら null。 */
function ownFile(url: string): URL | null {
  const absolute = url.startsWith('/') && !url.startsWith('//') ? `${API_URL}${url}` : url;
  if (!absolute.startsWith(`${API_URL}/api/`)) return null;
  try {
    const parsed = new URL(absolute);
    return parsed.pathname.endsWith('/file') ? parsed : null;
  } catch {
    return null;
  }
}

/** 開ける URL かどうか。原本へのリンクを出すかの判断に使う（javascript: などを弾く）。 */
export const openableFileUrl = (url: string | null | undefined): string | null =>
  url && (ownFile(url) || /^https?:\/\//i.test(url)) ? url : null;

export const needsTicket = (url: string | null | undefined): boolean => !!url && !!ownFile(url);

/** 券を付けた URL。よその URL はそのまま。 */
export function withTicket(url: string, ticket: string | null): string {
  const file = ownFile(url);
  if (!file) return url;
  if (ticket) file.searchParams.set('t', ticket);
  return file.href;
}

const login = () => (typeof window === 'undefined' ? null : localStorage.getItem('accessToken'));

/** 中身を読み込む（Office の表示など）。このサービスのファイルにだけ、ログインの情報を付ける。 */
export function fetchFile(url: string): Promise<Response> {
  const file = ownFile(url);
  const token = login();
  return file && token ? fetch(file.href, { headers: { Authorization: `Bearer ${token}` } }) : fetch(url);
}

// ---------------------------------------------------------------------------
// 券。画面全体で1枚を使い回し、使っている部品がある間は、期限が切れる前に取り直す
// ---------------------------------------------------------------------------

const RETRY_MS = 30_000;
/** 開いている間に切れないよう、これより残りが短い券は使わない */
const MARGIN_MS = 60_000;

/** ticket が null なら、取れなかった（券なしの URL を出し、あとで取り直す） */
type Held = { login: string; ticket: string | null; at: number; renewAt: number; expiresAt: number };

let held: Held | null = null;
let pending: Promise<void> | null = null;
let timer: ReturnType<typeof setTimeout> | undefined;
const listeners = new Set<() => void>();

/** 今使える券。undefined はまだ分からない（取っている途中）、null は券なしで開くしかない。 */
export function currentTicket(): string | null | undefined {
  const token = login();
  if (!token) return null;
  if (!held || held.login !== token) return undefined;
  if (held.ticket && Date.now() > held.expiresAt - MARGIN_MS) return undefined;
  return held.ticket;
}

function schedule() {
  clearTimeout(timer);
  if (listeners.size > 0 && held) timer = setTimeout(() => void renewTicket(), Math.max(1000, held.renewAt - Date.now()));
}

/** 券を取り直す。同時に何度呼ばれても、送るのは1回。 */
export function renewTicket(): Promise<void> {
  const token = login();
  if (!token) return Promise.resolve();
  pending ??= (async () => {
    const at = Date.now();
    try {
      const res = await fetch(`${API_URL}/api/auth/file-ticket`, { method: 'POST', headers: { Authorization: `Bearer ${token}` } });
      if (!res.ok) throw new Error(String(res.status));
      const { ticket, expiresIn } = (await res.json()) as { ticket: string; expiresIn: number };
      const life = expiresIn * 1000;
      held = { login: token, ticket, at, renewAt: at + (life * 2) / 3, expiresAt: at + life };
    } catch {
      // まだ使える券があれば残す
      const kept = held?.login === token && at < held.expiresAt ? held : null;
      held = { login: token, ticket: null, at, expiresAt: 0, ...kept, renewAt: at + RETRY_MS };
    } finally {
      pending = null;
      schedule();
      listeners.forEach((notify) => notify());
    }
  })();
  return pending;
}

/** 使える券が無いか、取り直す時期なら取り直す。 */
export function ensureTicket(): Promise<void> {
  const due = currentTicket() === undefined || (held?.login === login() && Date.now() >= held!.renewAt);
  return due ? renewTicket() : Promise.resolve();
}

/** 開けなかったときに呼ぶ。取ったばかりの券なら、券のせいではないので何もしない。 */
export function ticketRejected(): void {
  if (!held || Date.now() - held.at > MARGIN_MS) void renewTicket();
}

// スリープや別のタブから戻ったとき、時計どおりに動かなかった分を取り直す
const onReturn = () => {
  if (document.visibilityState === 'visible') void ensureTicket();
};

export function subscribeTicket(notify: () => void): () => void {
  if (listeners.size === 0) {
    document.addEventListener('visibilitychange', onReturn);
    window.addEventListener('focus', onReturn);
  }
  listeners.add(notify);
  schedule();
  void ensureTicket();
  return () => {
    listeners.delete(notify);
    if (listeners.size > 0) return;
    clearTimeout(timer);
    document.removeEventListener('visibilitychange', onReturn);
    window.removeEventListener('focus', onReturn);
  };
}

/** 図を画像に書き出す前に呼ぶ。長く開いていた図の画像は券が切れているので、新しい券に替える。 */
export async function refreshImages(root: HTMLElement): Promise<void> {
  await ensureTicket();
  const ticket = currentTicket() ?? null;
  root.querySelectorAll('img').forEach((img) => {
    const fresh = withTicket(img.src, ticket);
    if (needsTicket(img.src) && img.src !== fresh) img.src = fresh;
  });
}
