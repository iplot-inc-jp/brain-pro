/**
 * Google ドキュメントを、使っている人自身の Google ドライブに作る（Drive API を画面から直接呼ぶ）。
 * 許可は drive.file だけ。Brain Pro から作ったファイルにしか触れず、ほかのファイルは見えない。
 * アクセストークンはその場で使い切り、サーバーにも端末にも残さない。
 */
import type { MeetingOccurrence } from '@/lib/meeting-occurrences';
import { boldParts, noteBlocks, noteSections } from '@/lib/meeting-notes';

export const GOOGLE_CREATE_SCOPE = 'https://www.googleapis.com/auth/drive.file';

const DRIVE = 'https://www.googleapis.com/drive/v3';
const UPLOAD = 'https://www.googleapis.com/upload/drive/v3/files';
/** 会社のドメインではないので、「同じ会社の人」に広げてはいけない宛先。 */
const PERSONAL_DOMAINS = ['gmail.com', 'googlemail.com'];

const escapeHtml = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const inline = (s: string) => boldParts(escapeHtml(s)).map((part, i) => (i % 2 ? `<b>${part}</b>` : part)).join('');

const noteHtml = (note: string) =>
  noteBlocks(note)
    .map((b) => {
      if (b.type === 'list') return `<ul>${b.items.map((i) => `<li>${inline(i)}</li>`).join('')}</ul>`;
      return b.type === 'heading' ? `<h3>${inline(b.text)}</h3>` : `<p>${inline(b.text)}</p>`;
    })
    .join('');

/** 会議の記録を、Google ドキュメントに読み込ませる文書にする。 */
export function meetingDocHtml(
  meeting: Pick<MeetingOccurrence, 'title' | 'heldAt' | 'attendees' | 'agenda' | 'minutes' | 'decisions' | 'nextActions'>,
): string {
  const facts = [
    meeting.heldAt && `開催日: ${new Date(meeting.heldAt).toLocaleDateString('ja-JP')}`,
    meeting.attendees?.trim() && `出席者: ${meeting.attendees.trim()}`,
  ].filter((f): f is string => !!f);
  return [
    `<h1>${escapeHtml(meeting.title || '（無題）')}</h1>`,
    ...facts.map((f) => `<p>${escapeHtml(f)}</p>`),
    ...noteSections(meeting).map((s) => `<h2>${s.title}</h2>${noteHtml(s.note)}`),
  ].join('');
}

async function failure(res: Response): Promise<Error> {
  const error = (await res.json().catch(() => null))?.error;
  const reason: string = error?.errors?.[0]?.reason ?? error?.status ?? '';
  if (res.status === 401) return new Error('Googleの許可の期限が切れました。もう一度「Googleで作る」を押してください');
  if (/accessNotConfigured|SERVICE_DISABLED/.test(reason)) {
    return new Error('Google側で「Google Drive API」が有効になっていません。Googleログインの設定をした人が、Google Cloudで有効にすると使えます');
  }
  if (/storageQuota/i.test(reason)) return new Error('Googleドライブの空きが足りないため、作れませんでした');
  return new Error(`Googleで作れませんでした（${res.status}${reason ? ` ${reason}` : ''}）`);
}

export async function createGoogleDoc(token: string, title: string, html: string): Promise<{ id: string; url: string }> {
  const boundary = `brainpro-${crypto.randomUUID()}`;
  const metadata = JSON.stringify({ name: title, mimeType: 'application/vnd.google-apps.document' });
  const res = await fetch(`${UPLOAD}?uploadType=multipart&fields=id,webViewLink`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': `multipart/related; boundary=${boundary}` },
    body: [
      `--${boundary}`,
      'Content-Type: application/json; charset=UTF-8\r\n',
      metadata,
      `--${boundary}`,
      `Content-Type: text/html; charset=UTF-8\r\n`,
      html,
      `--${boundary}--`,
    ].join('\r\n'),
  });
  if (!res.ok) throw await failure(res);
  const file = (await res.json()) as { id: string; webViewLink?: string };
  return { id: file.id, url: (file.webViewLink ?? `https://docs.google.com/document/d/${file.id}/edit`).split('?')[0] };
}

/**
 * 作った人と同じ会社（Google Workspace のドメイン）の人が、リンクから編集できるようにする。
 * 広げたドメインを返す。個人の Gmail には「同じ会社」が無いので、何もせず null。
 */
export async function shareWithCompany(token: string, fileId: string): Promise<string | null> {
  const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
  const about = await fetch(`${DRIVE}/about?fields=user(emailAddress)`, { headers });
  if (!about.ok) throw await failure(about);
  const domain = ((await about.json()) as { user?: { emailAddress?: string } }).user?.emailAddress?.split('@')[1]?.toLowerCase();
  if (!domain || PERSONAL_DOMAINS.includes(domain)) return null;
  const res = await fetch(`${DRIVE}/files/${encodeURIComponent(fileId)}/permissions`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ type: 'domain', role: 'writer', domain, allowFileDiscovery: false }),
  });
  if (!res.ok) throw await failure(res);
  return domain;
}
