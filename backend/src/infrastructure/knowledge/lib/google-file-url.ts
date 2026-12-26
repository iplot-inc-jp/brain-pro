export type GoogleFileKind = 'document' | 'spreadsheet' | 'presentation' | 'folder' | 'file';

export interface GoogleFileUrl {
  id: string;
  /** unknown = URL だけではファイルかフォルダか分からない（open?id= の形） */
  type: 'file' | 'folder' | 'unknown';
}

const HOSTS = new Set(['docs.google.com', 'drive.google.com', 'sheets.google.com', 'slides.google.com']);
// 「ウェブに公開」の /d/e/2PACX-… や folders/root を拾わないよう、短いものは ID とみなさない。
const ID = '([A-Za-z0-9_-]{10,})';

/** Google のファイル・フォルダの URL から ID を取り出す。Google の URL でなければ null。 */
export function parseGoogleFileUrl(value: string): GoogleFileUrl | null {
  let url: URL;
  try {
    url = new URL(value.trim());
  } catch {
    return null;
  }
  if (!/^https?:$/.test(url.protocol) || !HOSTS.has(url.hostname)) return null;

  const folder = new RegExp(`/folders/${ID}(?:/|$)`).exec(url.pathname);
  if (folder) return { id: folder[1], type: 'folder' };
  const file = new RegExp(`/d/${ID}(?:/|$)`).exec(url.pathname);
  if (file) return { id: file[1], type: 'file' };
  const id = new RegExp(`^${ID}$`).exec(url.searchParams.get('id') ?? '');
  if (!id) return null;
  return { id: id[1], type: url.pathname.endsWith('/folderview') ? 'folder' : 'unknown' };
}

export function googleFileKind(mimeType: string): GoogleFileKind {
  const native = /^application\/vnd\.google-apps\.(document|spreadsheet|presentation|folder)$/.exec(mimeType);
  return native ? (native[1] as GoogleFileKind) : 'file';
}
