/**
 * DriveService.downloadFile / accessTokenFor が投げる生のエラーメッセージを、
 * ユーザー向けの「具体的な原因＋次の一手」に分類する純粋関数。
 *
 * 取り込みコントローラは従来 catch でこれらを握りつぶし
 * 「Drive 連携と共有設定を確認してください」という汎用文だけを返していたため、
 * ユーザーは未連携なのか共有漏れなのか判別できなかった。ここで分類して具体化する。
 */
export type DriveFetchErrorKind =
  | 'unlinked' // プロジェクトが未連携 / トークン失効 → 連携（再連携）が必要
  | 'unconfigured' // 個人のアカウントをつなぐ設定がサーバーに無い → サービスアカウントの登録が必要
  | 'bad_service_account' // 登録した鍵を Google が受け付けない / 復号できない → 登録し直し
  | 'api_disabled' // Google Cloud 側で API が無効 → 有効化が必要（共有しても直らない）
  | 'forbidden' // ファイルにアクセス不可（未共有 / 不在）→ 共有設定
  | 'unknown'; // それ以外

export interface DriveFetchErrorInfo {
  kind: DriveFetchErrorKind;
  /** ユーザー向けの具体的・実行可能なメッセージ。 */
  userMessage: string;
}

/** Google のファイルを読むアカウントが1つも無いとき。 */
export const NO_GOOGLE_ACCOUNT_MESSAGE =
  'Google のファイルを読み込むアカウントが未登録です。会社の管理者に、Google のサービスアカウントの登録を依頼してください。';

/** @param shareWith Google 側の「共有」で招待するアカウント（分かっているとき） */
export function classifyDriveFetchError(
  rawMessage: string,
  shareWith: string[] = [],
): DriveFetchErrorInfo {
  const m = rawMessage ?? '';

  if (/サービスアカウントの(認証に失敗|鍵を読み出せません)/.test(m)) {
    return {
      kind: 'bad_service_account',
      userMessage:
        '登録済みのサービスアカウントのキーを使用できません（キーが削除・無効化されたか、Google に接続できませんでした）。続く場合は、会社の管理者にキーの再登録を依頼してください。',
    };
  }

  // 未連携 / トークン失効（再連携で解決）。
  if (/接続がありません|access_token/.test(m)) {
    return {
      kind: 'unlinked',
      userMessage:
        'Google のファイルを読み込むアカウントが未登録か、連携の有効期限が切れています。「Google Driveと連携」から再接続するか、会社の管理者にサービスアカウントの登録を依頼してください。',
    };
  }

  // 個人のアカウントをつなぐ設定がサーバーに無い。
  if (/未構成/.test(m)) {
    return { kind: 'unconfigured', userMessage: NO_GOOGLE_ACCOUNT_MESSAGE };
  }

  // GCP プロジェクト側で API が無効。403 だが共有設定の問題ではない。
  if (/SERVICE_DISABLED|accessNotConfigured|has not been used in project/i.test(m)) {
    return {
      kind: 'api_disabled',
      userMessage:
        '読み取り用アカウントの Google Cloud プロジェクトで、必要な API が無効です。管理者に、「API とサービス」で Google Drive API・Google Docs API・Google Sheets API の有効化を依頼してください。',
    };
  }

  if (/rateLimitExceeded/i.test(m)) {
    return {
      kind: 'unknown',
      userMessage: 'Google の利用回数の上限に達しました。しばらく待ってから、再度お試しください。',
    };
  }

  // ファイルにアクセスできない（未共有 / 権限不足 / 不在）。
  if (/（401）|（403）|（404）|not found|forbidden|permission/i.test(m)) {
    return {
      kind: 'forbidden',
      userMessage: shareWith.length
        ? `対象のファイル（フォルダ）にアクセスできませんでした。Google で「共有」を開き、次のアカウントを「閲覧者」として追加してください: ${shareWith.join(' / ')}`
        : '対象ファイルにアクセスできませんでした。連携した Google アカウントに、ファイルが共有されているか（閲覧権限以上）を確認してください。',
    };
  }

  // Google の応答の本文（英語の JSON）は見せず、どの読み取りが何番で失敗したかだけ残す。
  const summary = m.replace(/(（\d{3}）): [\s\S]*$/, '$1');
  return {
    kind: 'unknown',
    userMessage: `Google からの取得に失敗しました（${summary || '不明なエラー'}）。しばらく待ってから、再度お試しください。`,
  };
}
