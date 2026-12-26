'use client';

/** 外部連携ページの Google の欄。招待用アカウントの登録、自分のアカウントの接続、読めるかの確認。 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { AlertCircle, CheckCircle2, HardDrive, Loader2, Upload } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { checkGoogleUrl, serviceAccountApi, type GoogleCheck, type ServiceAccountState } from '@/lib/google-share';
import { driveApi } from '@/lib/knowledge';
import { useReadOnly } from '@/components/read-only-context';
import { ShareAddress } from './GoogleShareGuide';

const KEY_STEPS = [
  'Google Cloud（console.cloud.google.com）を開き、使うプロジェクトを選びます。無ければ新しく作ります。',
  '「APIとサービス」の「ライブラリ」で、Google Drive API・Google Docs API・Google Sheets API を有効にします。',
  '「IAMと管理」の「サービスアカウント」で、アカウントを1つ作ります。役割は付けなくて構いません。',
  '作ったアカウントの「鍵」で「新しい鍵を作成」を押し、JSON を選ぶと、鍵ファイルが保存されます。',
  'そのファイルを下に入れます。鍵は暗号化して保存し、画面には二度と出しません。',
];

export function GoogleConnection({ projectId }: { projectId: string }) {
  const [state, setState] = useState<(ServiceAccountState & { organizationId: string }) | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setState(await serviceAccountApi.getForProject(projectId));
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : '読み込めませんでした');
    }
  }, [projectId]);
  useEffect(() => {
    void load();
  }, [load]);

  return (
    <section id="google" aria-label="Google の連携" className="scroll-mt-4 rounded-lg border border-gray-200 bg-white">
      <header className="border-b border-gray-200 px-5 py-3">
        <h2 className="flex items-center gap-2 text-sm font-semibold text-gray-900">
          <HardDrive className="h-4 w-4 text-gray-600" aria-hidden="true" />
          Google
        </h2>
        <p className="mt-1 text-sm text-gray-600">
          ドキュメント・スプレッドシート・スライドと、ドライブに置いた PDF・Word・Excel・PowerPoint・画像を読み込めます。
        </p>
      </header>
      <div className="divide-y divide-gray-200">
        {error ? (
          <p role="alert" className="px-5 py-4 text-sm text-red-700">
            {error}
          </p>
        ) : !state ? (
          <div className="flex justify-center py-8">
            <Loader2 className="h-5 w-5 animate-spin text-blue-600" />
          </div>
        ) : (
          <ServiceAccountSection state={state} onChanged={load} />
        )}
        <PersonalAccountSection projectId={projectId} />
        <CheckSection projectId={projectId} />
      </div>
    </section>
  );
}

function ServiceAccountSection({
  state,
  onChanged,
}: {
  state: ServiceAccountState & { organizationId: string };
  onChanged: () => Promise<void>;
}) {
  const { account, canManage, organizationId } = state;
  const [registering, setRegistering] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const run = async (action: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    try {
      await action();
      await onChanged();
      setRegistering(false);
      setRemoving(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : '保存できませんでした');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-3 px-5 py-4 text-sm text-gray-700">
      <h3 className="font-medium text-gray-900">招待用アカウント（会社で1つ）</h3>
      {account ? (
        <>
          <p>Googleのファイルかフォルダの「共有」で、このアドレスを「閲覧者」に追加すると、Brain Pro が読めるようになります。</p>
          <ShareAddress email={account.email} />
        </>
      ) : (
        <p>
          招待用アカウントは、まだ登録されていません。
          {canManage
            ? '登録すると、招待するアドレスがここに出ます。'
            : '登録は会社の管理者ができます。管理者に依頼してください。'}
        </p>
      )}

      {canManage && !registering && !removing && (
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant={account ? 'outline' : 'default'} onClick={() => setRegistering(true)}>
            {account ? '別のアカウントに変える' : '招待用アカウントを登録'}
          </Button>
          {account?.source === 'ORGANIZATION' && (
            <Button size="sm" variant="ghost" className="text-red-700" onClick={() => setRemoving(true)}>
              登録を外す
            </Button>
          )}
        </div>
      )}

      {registering && (
        <div className="space-y-3 rounded-md border border-gray-200 bg-gray-50 p-4">
          <ol className="list-decimal space-y-1 pl-5 text-sm text-gray-700">
            {KEY_STEPS.map((step) => (
              <li key={step}>{step}</li>
            ))}
          </ol>
          <div className="flex flex-wrap items-center gap-2">
            <input
              ref={fileRef}
              id="google-key-file"
              type="file"
              accept=".json,application/json"
              aria-label="鍵ファイル（JSON）"
              className="sr-only"
              disabled={busy}
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = '';
                if (file) void run(async () => serviceAccountApi.save(organizationId, await readText(file)));
              }}
            />
            <Button size="sm" disabled={busy} onClick={() => fileRef.current?.click()}>
              {busy ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <Upload className="mr-1.5 h-4 w-4" />}
              {busy ? '確かめています' : '鍵ファイルを選ぶ'}
            </Button>
            <Button size="sm" variant="ghost" disabled={busy} onClick={() => setRegistering(false)}>
              やめる
            </Button>
          </div>
        </div>
      )}

      {removing && (
        <div className="flex flex-wrap items-center gap-2 rounded-md border border-red-200 bg-red-50 p-3">
          <span className="mr-auto">外すと、このアドレスに共有されたファイルを新しく読み込めなくなります。</span>
          <Button size="sm" variant="ghost" disabled={busy} onClick={() => setRemoving(false)}>
            やめる
          </Button>
          <Button size="sm" variant="destructive" disabled={busy} onClick={() => void run(() => serviceAccountApi.remove(organizationId))}>
            外す
          </Button>
        </div>
      )}

      {error && (
        <p role="alert" className="text-red-700">
          {error}
        </p>
      )}
    </div>
  );
}

/** File.text() が無い環境（テスト）でも読めるように FileReader を使う。 */
const readText = (file: File) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error('ファイルを読めませんでした'));
    reader.readAsText(file);
  });

/** 自分の Google アカウントの接続。サーバー側の設定が無い環境では出さない。 */
function PersonalAccountSection({ projectId }: { projectId: string }) {
  const { canEdit } = useReadOnly();
  const [drive, setDrive] = useState<{ connected: boolean; email: string | null; authUrl: string } | null>(null);
  const [waiting, setWaiting] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await driveApi.getAuthUrl(projectId);
      setDrive({ connected: !!res.connected, email: res.email ?? null, authUrl: res.authUrl });
      return !!res.connected;
    } catch {
      setDrive(null);
      return false;
    }
  }, [projectId]);
  useEffect(() => {
    void load();
  }, [load]);

  // 認証の窓で許可されるまで、つながったかを確かめる（最長およそ2分）
  useEffect(() => {
    if (!waiting) return;
    let tries = 0;
    const timer = setInterval(async () => {
      tries += 1;
      if ((await load()) || tries > 45) setWaiting(false);
    }, 2500);
    return () => clearInterval(timer);
  }, [waiting, load]);

  if (!drive) return null;
  return (
    <div className="space-y-3 px-5 py-4 text-sm text-gray-700">
      <h3 className="font-medium text-gray-900">自分のアカウントをつなぐ（このプロジェクト）</h3>
      {drive.connected ? (
        <p className="flex flex-wrap items-center gap-1.5">
          <CheckCircle2 className="h-4 w-4 text-emerald-600" aria-hidden="true" />
          {drive.email ?? 'Googleアカウント'} とつながっています。このアカウントで開けるファイルは、招待しなくても読めます。
        </p>
      ) : (
        <p>つなぐと、そのアカウントで開けるファイルを、招待しなくても読めます。</p>
      )}
      {canEdit && (
        <Button
          size="sm"
          variant="outline"
          disabled={waiting}
          onClick={() => {
            window.open(drive.authUrl, 'drive-oauth', 'width=520,height=680');
            setWaiting(true);
          }}
        >
          {waiting && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />}
          {waiting ? '許可を待っています' : drive.connected ? '別のアカウントでつなぎ直す' : 'Googleアカウントをつなぐ'}
        </Button>
      )}
    </div>
  );
}

function CheckSection({ projectId }: { projectId: string }) {
  const [url, setUrl] = useState('');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<GoogleCheck | null>(null);

  const check = async () => {
    setBusy(true);
    setResult(null);
    try {
      setResult(await checkGoogleUrl(projectId, url.trim()));
    } catch (err) {
      setResult({ ok: false, reason: 'ERROR', message: err instanceof Error ? err.message : '確かめられませんでした' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <form
      className="space-y-2 px-5 py-4 text-sm text-gray-700"
      onSubmit={(e) => {
        e.preventDefault();
        if (url.trim() && !busy) void check();
      }}
    >
      <Label htmlFor="google-check-url" className="font-medium text-gray-900">
        GoogleのファイルかフォルダのURL
      </Label>
      <div className="flex flex-wrap gap-2">
        <Input
          id="google-check-url"
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          placeholder="https://docs.google.com/… または https://drive.google.com/…"
          className="min-w-0 flex-1 basis-72 bg-white"
        />
        <Button type="submit" variant="outline" disabled={busy || !url.trim()}>
          {busy && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />}
          読めるか確かめる
        </Button>
      </div>
      {result && (
        <p role="status" className={result.ok ? 'text-emerald-700' : 'text-red-700'}>
          {result.ok ? (
            <CheckCircle2 className="mr-1 inline h-4 w-4" aria-hidden="true" />
          ) : (
            <AlertCircle className="mr-1 inline h-4 w-4" aria-hidden="true" />
          )}
          {result.ok
            ? `「${result.name}」を読めます（${result.via === 'SERVICE_ACCOUNT' ? '招待用アカウント' : 'つないだアカウント'}）。`
            : result.message}
        </p>
      )}
    </form>
  );
}
