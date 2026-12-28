import { classifyDriveFetchError } from './drive-error';

describe('classifyDriveFetchError', () => {
  it('接続が無い → unlinked（連携を促す）', () => {
    const r = classifyDriveFetchError(
      'このプロジェクトには Google Drive 接続がありません',
    );
    expect(r.kind).toBe('unlinked');
    expect(r.userMessage).toContain('連携');
  });

  it('access_token 更新失敗 → unlinked（再連携を促す）', () => {
    const r = classifyDriveFetchError(
      'Google access_token の更新に失敗しました（400）: invalid_grant',
    );
    expect(r.kind).toBe('unlinked');
  });

  it('サーバー未構成 → unconfigured', () => {
    const r = classifyDriveFetchError(
      'Google Drive 連携が未構成です（GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET / GOOGLE_OAUTH_REDIRECT_URI を設定してください）',
    );
    expect(r.kind).toBe('unconfigured');
  });

  it('files.get 404 → forbidden（共有設定を促す）', () => {
    const r = classifyDriveFetchError(
      'Drive files.get(meta) に失敗しました（404）: File not found',
    );
    expect(r.kind).toBe('forbidden');
    expect(r.userMessage).toContain('共有');
  });

  it('files.get media 403 → forbidden', () => {
    const r = classifyDriveFetchError(
      'Drive files.get(media) に失敗しました（403）: insufficientPermissions',
    );
    expect(r.kind).toBe('forbidden');
  });

  it('未知のエラー → unknown（原文を残す）', () => {
    const r = classifyDriveFetchError('something unexpected happened');
    expect(r.kind).toBe('unknown');
    expect(r.userMessage).toContain('something unexpected happened');
  });

  it('空文字でも落ちない', () => {
    const r = classifyDriveFetchError('');
    expect(r.kind).toBe('unknown');
  });

  it('共有されていないファイルでは、招待するアカウントを案内に含める', () => {
    const r = classifyDriveFetchError('Drive files.get(meta) に失敗しました（404）', ['reader@example.com']);
    expect(r.kind).toBe('forbidden');
    expect(r.userMessage).toContain('reader@example.com');
    expect(r.userMessage).toContain('閲覧者');
  });

  it('未連携でも招待できるアカウントがあれば、連携ではなく招待を案内する', () => {
    const r = classifyDriveFetchError('Docs documents.get に失敗しました（403）', ['reader@example.com']);
    expect(r.userMessage).toContain('reader@example.com');
  });

  it('Google Cloud 側で API が使えないときは、共有ではなく有効化を案内する', () => {
    const r = classifyDriveFetchError(
      'Drive files.get(meta) に失敗しました（403）: Google Drive API has not been used in project 1 before or it is disabled.',
      ['reader@example.com'],
    );
    expect(r.kind).toBe('api_disabled');
    expect(r.userMessage).toContain('Google Drive API');
    expect(r.userMessage).toContain('有効');
  });

  it('登録した鍵を Google が受け付けないときは、鍵の再登録しを案内する', () => {
    const r = classifyDriveFetchError('サービスアカウントの認証に失敗しました（400）: invalid_grant');
    expect(r.kind).toBe('bad_service_account');
    expect(r.userMessage).toContain('再登録');
  });

  it('アクセス回数の上限は、共有漏れと区別する', () => {
    const r = classifyDriveFetchError('Drive files.get(meta) に失敗しました（403）: userRateLimitExceeded', ['reader@example.com']);
    expect(r.kind).toBe('unknown');
    expect(r.userMessage).toContain('しばらく待って');
  });

  it('読むアカウントが無いときは、サービスアカウントの登録も案内する（環境変数の名前は出さない）', () => {
    for (const raw of [
      'このプロジェクトには Google Drive 接続がありません',
      'Google Drive 連携が未構成です（GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET を設定してください）',
    ]) {
      const { userMessage } = classifyDriveFetchError(raw);
      expect(userMessage).toContain('サービスアカウント');
      expect(userMessage).not.toContain('GOOGLE_');
    }
  });
});
