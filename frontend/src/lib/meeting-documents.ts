// ミーティングドキュメント API クライアント（会議ごとに複数）。
// FILE = アップロードしたファイル / GOOGLE_DOC = Google の URL / INTERNAL = アプリの中で書くメモ。
// INTERNAL の本文は Liveblocks(Yjs) ルーム roomId が真実源（DBには本文を持たない）。
import { officeKind, type OfficeKind } from '@/lib/office/office-kind';
import { uploadProjectFile } from '@/lib/upload';

const API_URL = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:5021';

function headers(): Record<string, string> {
  const h: Record<string, string> = { 'Content-Type': 'application/json' };
  const t = typeof window !== 'undefined' ? localStorage.getItem('accessToken') : null;
  if (t) h['Authorization'] = `Bearer ${t}`;
  return h;
}

async function messageOf(res: Response, fallback: string): Promise<string> {
  const data = await res.json().catch(() => null);
  const message = data?.message;
  return (Array.isArray(message) ? message.join(' / ') : message) || fallback;
}

export type MeetingDocumentKind = 'INTERNAL' | 'GOOGLE_DOC' | 'FILE';

/** FILE のファイル本体。url は、URL を知っていれば誰でも開ける。 */
export interface MeetingDocumentFile {
  attachmentId: string;
  filename: string;
  mimeType: string;
  size: number | null;
  url: string;
}

/**
 * Google 側のタブ1件。id は Docs ならタブID（"t.xxx" → プレビューURLの ?tab=）、
 * Sheets なら gid（数値の文字列 → プレビューURLの gid）。
 * level は Docs のタブ入れ子の深さ（0=トップ。Sheets は常に 0）。
 */
export interface GoogleTabInfo {
  id: string;
  title: string;
  index: number;
  level: number;
}

/** Google 側のタブ構成キャッシュ（Docs のドキュメントタブ / Sheets のシートタブ）。 */
export interface GoogleTabs {
  kind: 'document' | 'spreadsheet' | 'other';
  tabs: GoogleTabInfo[];
}

export interface MeetingDocument {
  id: string;
  projectId: string;
  meetingId: string;
  kind: MeetingDocumentKind;
  title: string;
  googleDocUrl: string | null;
  /** どの開催回（実会議）の資料か。 */
  occurrenceId?: string | null;
  file?: MeetingDocumentFile | null;
  order: number;
  /** Liveblocks ルームID（INTERNAL の共同編集本文はこのルームの Yjs が真実源）。 */
  roomId: string;
  /** GOOGLE_DOC を Drive 連携経由で取り込んだ本文スナップショットのメタ。 */
  hasFetchedContent?: boolean;
  fetchedTitle?: string | null;
  fetchedMime?: string | null;
  fetchedAt?: string | null;
  /** Google 側のタブ構成キャッシュ（GOOGLE_DOC のみ。未取得なら null）。 */
  googleTabs?: GoogleTabs | null;
  googleTabsAt?: string | null;
  /** 単体取得（get）/取り込み（fetchGoogle）時のみ本文を含む。 */
  fetchedContent?: string | null;
  createdAt: string;
  updatedAt: string;
}

export const meetingDocumentApi = {
  /** プロジェクトの全ドキュメント一覧（会議別はフロントでグルーピング）。 */
  async list(projectId: string, meetingId?: string): Promise<MeetingDocument[]> {
    const qs = meetingId ? `?meetingId=${meetingId}` : '';
    const res = await fetch(
      `${API_URL}/api/projects/${projectId}/meeting-documents${qs}`,
      { headers: headers() },
    );
    if (!res.ok) throw new Error('ミーティングドキュメントの取得に失敗しました');
    return res.json();
  },

  /** 新規作成（会議に紐づける）。 */
  async create(
    projectId: string,
    body: {
      meetingId: string;
      kind?: MeetingDocumentKind;
      title?: string;
      googleDocUrl?: string | null;
      attachmentId?: string;
      occurrenceId?: string | null;
    },
  ): Promise<MeetingDocument> {
    const res = await fetch(
      `${API_URL}/api/projects/${projectId}/meeting-documents`,
      { method: 'POST', headers: headers(), body: JSON.stringify(body) },
    );
    if (!res.ok) throw new Error(await messageOf(res, 'ドキュメントの作成に失敗しました'));
    return res.json();
  },

  async get(id: string): Promise<MeetingDocument> {
    const res = await fetch(`${API_URL}/api/meeting-documents/${id}`, {
      headers: headers(),
    });
    if (!res.ok) throw new Error('ドキュメントの取得に失敗しました');
    return res.json();
  },

  /** 更新（title/googleDocUrl/meetingId/order）。 */
  async update(
    id: string,
    patch: {
      title?: string;
      googleDocUrl?: string | null;
      meetingId?: string;
      occurrenceId?: string | null;
      order?: number;
    },
  ): Promise<MeetingDocument> {
    const res = await fetch(`${API_URL}/api/meeting-documents/${id}`, {
      method: 'PATCH',
      headers: headers(),
      body: JSON.stringify(patch),
    });
    if (!res.ok) throw new Error('ドキュメントの保存に失敗しました');
    return res.json();
  },

  async remove(id: string): Promise<void> {
    const res = await fetch(`${API_URL}/api/meeting-documents/${id}`, {
      method: 'DELETE',
      headers: headers(),
    });
    if (!res.ok && res.status !== 204) {
      throw new Error('ドキュメントの削除に失敗しました');
    }
  },

  /**
   * GOOGLE_DOC の本文を Drive 連携経由で取得し DB に保存（fetchedContent）。
   * 要: プロジェクトの Drive 連携 + 対象ファイルの共有設定。
   */
  async fetchGoogle(id: string): Promise<MeetingDocument> {
    const res = await fetch(`${API_URL}/api/meeting-documents/${id}/fetch`, {
      method: 'POST',
      headers: headers(),
    });
    if (!res.ok) {
      const data = await res.json().catch(() => null);
      throw new Error(
        (data && (Array.isArray(data.message) ? data.message.join(' / ') : data.message)) ||
          'Google ドキュメント本文の取込に失敗しました',
      );
    }
    return res.json();
  },

  /** GOOGLE_DOC の中身を、Office の形（docx / xlsx / pptx）で受け取る。画面での表示用で、保存はしない。 */
  async googleFile(id: string): Promise<{ bytes: ArrayBuffer; kind: OfficeKind }> {
    const res = await fetch(`${API_URL}/api/meeting-documents/${id}/google-file`, { headers: headers() });
    if (!res.ok) throw new Error(await messageOf(res, 'Google の資料を読み込めませんでした'));
    const kind = officeKind('', res.headers.get('Content-Type') ?? '');
    if (!kind) throw new Error('この形式は、ここには表示できません。「Google の画面」で確認してください。');
    return { bytes: await res.arrayBuffer(), kind };
  },

  /**
   * GOOGLE_DOC のタブ構成（Docsのタブ / Sheetsのシート）を Google から再取得してキャッシュ。
   * サイドメニューの第3階層（タブ一覧）の元データ。要: プロジェクトの Drive 連携。
   */
  async refreshGoogleTabs(id: string): Promise<MeetingDocument> {
    const res = await fetch(`${API_URL}/api/meeting-documents/${id}/google-tabs`, {
      method: 'POST',
      headers: headers(),
    });
    if (!res.ok) {
      const data = await res.json().catch(() => null);
      throw new Error(
        (data && (Array.isArray(data.message) ? data.message.join(' / ') : data.message)) ||
          'Google タブ構成の取得に失敗しました',
      );
    }
    return res.json();
  },
};

/** 会議体の削除を確認する。会議別ドキュメントは会議体と一緒に消えるので、その件数も伝える。 */
export async function confirmDeleteMeeting(
  projectId: string,
  meeting: { id: string; name: string },
): Promise<boolean> {
  const count = await meetingDocumentApi.list(projectId, meeting.id).then(
    (docs) => docs.length,
    () => null,
  );
  const documents =
    count === null
      ? 'この会議体の会議別ドキュメントもあれば一緒に削除され、元に戻せません。'
      : count > 0
        ? `この会議体の会議別ドキュメント ${count} 件も一緒に削除され、元に戻せません。`
        : '';
  return confirm(
    [`会議体「${meeting.name || '（無題）'}」を削除しますか？`, documents].filter(Boolean).join('\n'),
  );
}

/** 拡張子を除いたファイル名（資料の題名の初期値）。 */
export const fileTitle = (filename: string) => filename.replace(/\.[^./\\]+$/, '') || filename;

export interface UploadOutcome {
  created: MeetingDocument[];
  /** 登録できなかったファイルと理由。 */
  failed: { filename: string; reason: string }[];
}

/** ファイルを順に置き、会議の資料として登録する。途中で失敗しても残りは続ける。 */
export async function uploadMeetingFiles(
  projectId: string,
  target: { meetingId: string; occurrenceId?: string | null },
  files: File[],
  onProgress?: (done: number) => void,
): Promise<UploadOutcome> {
  const outcome: UploadOutcome = { created: [], failed: [] };
  for (let i = 0; i < files.length; i += 1) {
    onProgress?.(i);
    const file = files[i];
    try {
      const attachment = await uploadProjectFile(projectId, file, { folder: '会議の資料' });
      outcome.created.push(
        await meetingDocumentApi.create(projectId, {
          meetingId: target.meetingId,
          ...(target.occurrenceId ? { occurrenceId: target.occurrenceId } : {}),
          kind: 'FILE',
          attachmentId: attachment.id,
          title: fileTitle(file.name),
        }),
      );
    } catch (err) {
      outcome.failed.push({ filename: file.name, reason: err instanceof Error ? err.message : '登録できませんでした' });
    }
  }
  return outcome;
}
