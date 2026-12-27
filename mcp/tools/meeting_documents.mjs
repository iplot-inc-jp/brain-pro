/**
 * 会議（Meeting）と会議別ドキュメント（MeetingDocument）。
 *
 * IPROくん（AIアシスタント）がこの領域に Google 関係のもの
 * （Googleドキュメント / スプレッドシート / スライド / Drive ファイルのリンク）を
 * 「会議別ドキュメント」として保存できるようにするツール群。
 *
 * ドキュメント種別:
 *   - INTERNAL   : アプリ内のリアルタイム共同編集本文（Liveblocks）。本文はAPIでは保存しない。
 *   - GOOGLE_DOC : 外部 Google ドキュメント等の URL（googleDocUrl）。← Google関係の保存はこちら。
 *   - FILE       : アップロードしたファイル（attachmentId）。PDF・PowerPoint・Excel などはこちら。
 */

import { z } from 'zod';
import { wrap } from '../lib/api.mjs';

export function registerTools(server, call) {
  // ---- 会議（Meeting） ----
  server.tool(
    'meeting_list',
    '会議（ミーティング）一覧を取得する。会議別ドキュメントを保存する先（meetingId）を知るために使う。',
    {
      projectId: z.string().describe('プロジェクトID'),
    },
    wrap(({ projectId }) => call('GET', `/projects/${projectId}/meetings`)),
  );

  server.tool(
    'meeting_create',
    '会議（ミーティング）を作成する。会議別ドキュメントの保存先が無いときに先に作る。',
    {
      projectId: z.string().describe('プロジェクトID'),
      name: z.string().describe('会議名（例: 発注DX週次定例）'),
      purpose: z.string().optional().describe('目的'),
      frequency: z.string().optional().describe('頻度（例: 週次 / 月次）'),
      goal: z.string().optional().describe('ゴール/アウトプット'),
      note: z.string().optional().describe('メモ'),
      dayTime: z.string().optional().describe('曜日・時間（例: 毎週火曜 10:00）'),
      durationMinutes: z.number().optional().describe('所要時間（分）'),
      format: z.string().optional().describe('開催形式（例: オンライン / 対面）'),
      locationUrl: z.string().optional().describe('会議のURL・場所'),
      requiredAttendees: z.string().optional().describe('必須の出席者'),
      optionalAttendees: z.string().optional().describe('任意の出席者'),
      agendaTemplate: z.string().optional().describe('アジェンダのひな形'),
      preMaterials: z.string().optional().describe('事前に配る資料'),
      minutesOwner: z.string().optional().describe('議事録の担当'),
      decisionMaker: z.string().optional().describe('決める人'),
      ownerStakeholderId: z.string().optional().describe('会議の責任者（ステークホルダーID）'),
      status: z.string().optional().describe('状態'),
      order: z.number().optional().describe('並び順'),
    },
    wrap(({ projectId, ...body }) => call('POST', `/projects/${projectId}/meetings`, { body })),
  );

  // ---- 実会議（議事録） ----
  server.tool(
    'meeting_occurrence_list',
    '開催した会議（議事録）を新しい順に取得する。会議・キーワード・開催日で絞り込める。' +
      '話したことの全文（文字起こし）は含まない。hasTranscript が true の会議は、record_get（type=meeting_occurrence）で transcript に全文が入る。',
    {
      projectId: z.string().describe('プロジェクトID'),
      meetingId: z.string().optional().describe('会議IDで絞り込む'),
      q: z.string().optional().describe('キーワード（題名・議事録・全文・決定事項・次の行動・出席者・アジェンダを探す）'),
      from: z.string().optional().describe('開催日の開始（YYYY-MM-DD。日本時間）'),
      to: z.string().optional().describe('開催日の終了（YYYY-MM-DD。日本時間、この日を含む）'),
    },
    wrap(({ projectId, ...query }) => call('GET', `/projects/${projectId}/meeting-occurrences`, { query })),
  );

  server.tool(
    'meeting_occurrence_create',
    '開催した会議の議事録を1件登録する。定例の回なら meetingId を付ける。単発の会議なら省略する。' +
      '1件の取得・更新・削除は record_get / record_update / record_delete（type=meeting_occurrence）。' +
      'あとから全文を入れるときは、record_update の patch に { transcript } を渡す。',
    {
      projectId: z.string().describe('プロジェクトID'),
      title: z.string().describe('題名（例: 第3回 週次定例）'),
      meetingId: z.string().optional().describe('会議ID（meeting_list で取得）'),
      heldAt: z.string().optional().describe('開催日時（ISO 8601。例: 2026-09-08T10:00:00+09:00）'),
      attendees: z.string().optional().describe('出席者'),
      agenda: z.string().optional().describe('アジェンダ'),
      minutes: z.string().optional().describe('議事録の本文（要約）'),
      transcript: z.string().optional().describe('話したことの全文（文字起こし）。行の頭の [mm:ss] と「話者: 」は、画面で時刻と話者として見せる'),
      decisions: z.string().optional().describe('決定事項'),
      nextActions: z.string().optional().describe('次の行動'),
      source: z.string().optional().describe('議事録の出どころ（例: 録画ツール名）'),
      sourceRef: z.string().optional().describe('出どころでのIDやURL'),
    },
    wrap(({ projectId, ...body }) => call('POST', `/projects/${projectId}/meeting-occurrences`, { body })),
  );

  // ---- 会議別ドキュメント（MeetingDocument） ----
  server.tool(
    'meeting_document_list',
    '会議別ドキュメント一覧を取得する。meetingId を指定するとその会議の分のみ。',
    {
      projectId: z.string().describe('プロジェクトID'),
      meetingId: z.string().optional().describe('会議IDで絞り込む（任意）'),
    },
    wrap(({ projectId, meetingId }) =>
      call('GET', `/projects/${projectId}/meeting-documents`, {
        query: meetingId ? { meetingId } : undefined,
      }),
    ),
  );

  server.tool(
    'meeting_document_create',
    [
      '会議別ドキュメントを作成する。',
      'Google関係のもの（Googleドキュメント/スプレッドシート/スライド/Driveファイルのリンク）を保存するときは',
      "kind='GOOGLE_DOC' とし googleDocUrl に共有URL（https://docs.google.com/... もしくは https://drive.google.com/...）を渡す。",
      '中身を読むには、google_share_accounts_get が返すアカウントのどれか1つを、ファイルの共有設定で閲覧者に招待しておく。',
      "PDF・PowerPoint・Word・Excel・画像などのファイルは kind='FILE' とし、先に file_upload（target=PROJECT）で登録して、",
      '戻り値の id を attachmentId に渡す（ファイルの名前が題名になる。title で変えられる）。',
      "アプリ内で編集する本文を作るときは kind='INTERNAL'（本文は別途アプリ上で編集）。",
      '定例の何回目の資料かを残すときは occurrenceId に開催した会議のIDを渡す（どの種類でも使える）。',
    ].join(' '),
    {
      projectId: z.string().describe('プロジェクトID'),
      meetingId: z.string().describe('保存先の会議ID（meeting_list で取得）'),
      kind: z
        .enum(['INTERNAL', 'GOOGLE_DOC', 'FILE'])
        .optional()
        .describe('種別（既定 INTERNAL）。Googleリンク保存は GOOGLE_DOC、ファイルは FILE'),
      title: z.string().optional().describe('ドキュメントのタイトル'),
      googleDocUrl: z
        .string()
        .optional()
        .describe('GOOGLE_DOC のとき: Googleドキュメント/シート/スライド/Drive の共有URL'),
      attachmentId: z
        .string()
        .optional()
        .describe('FILE のとき: 登録済みファイルのID（file_upload target=PROJECT の戻り値の id。同じプロジェクトのもの）'),
      occurrenceId: z
        .string()
        .optional()
        .describe('どの開催回の資料か（meeting_occurrence_list で取得。meetingId と同じ会議の回だけ）'),
    },
    wrap(({ projectId, ...body }) =>
      call('POST', `/projects/${projectId}/meeting-documents`, { body }),
    ),
  );

  server.tool(
    'meeting_document_update',
    '既存の会議別ドキュメントを更新する（タイトル / GoogleURL / 所属会議 / 開催回 / 並び順）。別の会議へ移すと、開催回との紐づけは外れる。',
    {
      id: z.string().describe('会議別ドキュメントID'),
      title: z.string().optional().describe('タイトル'),
      googleDocUrl: z
        .string()
        .nullable()
        .optional()
        .describe('Google URL（null で解除）。GOOGLE_DOC のリンク差し替えに使う'),
      meetingId: z.string().optional().describe('別の会議へ移動する場合の会議ID'),
      occurrenceId: z
        .string()
        .nullable()
        .optional()
        .describe('どの開催回の資料か（同じ会議の回だけ。null で外す）'),
      order: z.number().optional().describe('並び順'),
    },
    wrap(({ id, ...body }) => call('PATCH', `/meeting-documents/${id}`, { body })),
  );

  server.tool(
    'meeting_document_delete',
    '会議別ドキュメントを削除する。FILE のときは、ほかで使っていなければファイルも消える（元に戻せない）。',
    {
      id: z.string().describe('会議別ドキュメントID'),
    },
    wrap(({ id }) => call('DELETE', `/meeting-documents/${id}`)),
  );

  server.tool(
    'meeting_document_get',
    '会議別ドキュメントを1件取得する。GOOGLE_DOC は、取得済みの本文が fetchedContent に入る。' +
      '空なら meeting_document_fetch で読み込む。FILE は file にファイル名と attachmentId が入る（中身は file_text_get、保存は file_download）。',
    {
      id: z.string().describe('会議別ドキュメントID'),
    },
    wrap(({ id }) => call('GET', `/meeting-documents/${id}`)),
  );

  server.tool(
    'meeting_document_fetch',
    'GOOGLE_DOC（Googleドキュメント / スプレッドシート / スライド）の中身を Google から読み込んで保存する。' +
      'プロジェクトに接続した Google アカウント、または招待したサービスアカウントで読む。' +
      '権限が無くて読めないときは、google_share_accounts_get が返すアカウントを閲覧者に招待してもらう。',
    {
      id: z.string().describe('会議別ドキュメントID（kind=GOOGLE_DOC）'),
      target: z
        .enum(['BODY', 'TABS'])
        .optional()
        .describe('BODY=本文（既定） / TABS=ドキュメントのタブ・スプレッドシートのシートの一覧だけ更新'),
    },
    wrap(({ id, target }) =>
      target === 'TABS'
        ? call('POST', `/meeting-documents/${id}/google-tabs`)
        : call('POST', `/meeting-documents/${id}/fetch`),
    ),
  );

  server.tool(
    'google_share_accounts_get',
    'Google のドキュメント・スプレッドシート・スライドを読めるように、共有設定で閲覧者に招待するアカウントを取得する。' +
      'どれか1つを招待すればよい。SERVICE_ACCOUNT=会社が登録したサービスアカウント（無ければシステム共通のもの） / ' +
      'CONNECTED_ACCOUNT=このプロジェクトに接続した Google アカウント。' +
      '空なら、どちらも無い（会社の管理者が、画面でサービスアカウントを登録する）。',
    {
      projectId: z.string().describe('プロジェクトID'),
    },
    wrap(({ projectId }) => call('GET', `/projects/${projectId}/google-share-accounts`)),
  );

  server.tool(
    'google_url_check',
    'Google のファイルかフォルダの URL を読めるか確かめる（外部へ通信する。何も保存しない）。' +
      '読めなければ reason と、次にすることを返す: BAD_URL=Google の URL ではない / NO_ACCOUNT=読むアカウントが無い / ' +
      'NOT_SHARED=共有されていない / API_DISABLED=Google Cloud で API が無効 / ERROR=そのほか。',
    {
      projectId: z.string().describe('プロジェクトID'),
      url: z.string().describe('Google のファイルかフォルダの URL'),
    },
    wrap(({ projectId, url }) => call('POST', `/projects/${projectId}/google-check`, { body: { url } })),
  );
}
