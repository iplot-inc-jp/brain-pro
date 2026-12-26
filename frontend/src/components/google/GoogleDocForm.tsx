'use client';

/** Google ドキュメントを新しく作る。作る先は、押した人自身の Google ドライブ。 */

import { useEffect, useRef, useState } from 'react';
import { GoogleOAuthProvider, hasGrantedAllScopesGoogle, useGoogleLogin } from '@react-oauth/google';
import { Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useToast } from '@/components/ui/use-toast';
import { GOOGLE_CREATE_SCOPE, createGoogleDoc, meetingDocHtml, shareWithCompany } from '@/lib/google-create';
import type { MeetingOccurrence } from '@/lib/meeting-occurrences';
import { noteSections } from '@/lib/meeting-notes';
import { occurrenceLabel } from '@/lib/meeting-tree';

const CLIENT_ID = process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID || '';

const POPUP_ERRORS: Record<string, string> = {
  popup_closed: 'Googleの画面が閉じられたので、作りませんでした。',
  popup_failed_to_open: 'Googleの画面を開けませんでした。ブラウザでポップアップを許可してから、もう一度押してください。',
};

type Props = {
  /** 選んでいる開催回。 */
  occurrence: MeetingOccurrence | null;
  meetingName: string;
  disabled: boolean;
  /** 作ったドキュメントを、会議の資料として登録する。 */
  onCreated: (doc: { title: string; url: string }) => Promise<void>;
};

export function GoogleDocForm(props: Props) {
  const [ready, setReady] = useState(false);
  const [blocked, setBlocked] = useState(false);
  return (
    <GoogleOAuthProvider
      clientId={CLIENT_ID}
      locale="ja"
      onScriptLoadSuccess={() => setReady(true)}
      onScriptLoadError={() => setBlocked(true)}
    >
      <Form {...props} ready={ready} />
      {blocked && (
        <p role="alert" className="text-sm text-red-700">
          Googleに接続できませんでした。通信か、ブラウザの拡張機能を確かめてください。
        </p>
      )}
    </GoogleOAuthProvider>
  );
}

function Form({ occurrence, meetingName, disabled, onCreated, ready }: Props & { ready: boolean }) {
  const hasNotes = !!occurrence && noteSections(occurrence).length > 0;
  const [title, setTitle] = useState(occurrence ? occurrenceLabel(occurrence) : meetingName);
  const [withNotes, setWithNotes] = useState(true);
  const [withCompany, setWithCompany] = useState(false);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Google の画面を開いているあいだに名前を書き換えても、押したときの名前で作る
  const name = useRef('');
  const { toast } = useToast();
  // 会議を選び直したり閉じたりしたあとに許可されても、作らない
  const open = useRef(true);
  useEffect(() => {
    open.current = true;
    return () => {
      open.current = false;
    };
  }, []);

  const stop = (message: string) => {
    setWorking(false);
    setError(message);
  };

  const create = async (token: string) => {
    if (!open.current) return;
    try {
      const doc = await createGoogleDoc(token, name.current, occurrence && hasNotes && withNotes ? meetingDocHtml(occurrence) : '');
      if (withCompany) {
        const problem = await shareWithCompany(token, doc.id).then(
          (domain) => (domain ? null : '個人のGoogleアカウントで作ったため、会社の人には共有していません。Googleの「共有」から相手を追加してください。'),
          (e: Error) => `会社の人への共有はできませんでした。${e.message}`,
        );
        // 登録できるとこの画面は閉じるので、残る場所に出す
        if (problem) toast({ variant: 'destructive', title: 'ドキュメントは作りました', description: problem });
      }
      await onCreated({ title: name.current, url: doc.url });
      setWorking(false);
    } catch (e) {
      stop(e instanceof Error ? e.message : '作れませんでした');
    }
  };

  const askGoogle = useGoogleLogin({
    scope: GOOGLE_CREATE_SCOPE,
    // メールやプロフィールの許可は要らない
    overrideScope: true,
    onSuccess: (token) => {
      if (hasGrantedAllScopesGoogle(token, GOOGLE_CREATE_SCOPE)) void create(token.access_token);
      else stop('ファイルを作る許可にチェックが入っていなかったので、作りませんでした。もう一度押して、チェックを入れてください。');
    },
    onError: () => stop('Googleで許可されなかったので、作りませんでした。'),
    onNonOAuthError: (e) => stop(POPUP_ERRORS[e.type] ?? 'Googleの画面で問題が起きたので、作りませんでした。'),
  });

  return (
    <form
      className="space-y-3"
      onSubmit={(e) => {
        e.preventDefault();
        name.current = title.trim() || '無題のドキュメント';
        setError(null);
        setWorking(true);
        askGoogle();
      }}
    >
      <div className="space-y-1">
        <Label htmlFor="google-doc-title">ドキュメントの名前</Label>
        <Input id="google-doc-title" value={title} onChange={(e) => setTitle(e.target.value)} disabled={working} className="bg-white" />
      </div>
      <div className="space-y-1.5 text-sm text-gray-800">
        {hasNotes && (
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={withNotes} onChange={(e) => setWithNotes(e.target.checked)} disabled={working} className="h-4 w-4" />
            この回の議事録を入れておく
          </label>
        )}
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={withCompany} onChange={(e) => setWithCompany(e.target.checked)} disabled={working} className="h-4 w-4" />
          同じ会社の人が、リンクから編集できるようにする
        </label>
      </div>
      <p className="text-xs text-gray-600">
        あなたのGoogleドライブに作ります。はじめて使うときは、Googleの許可の画面が開きます。触れるのはBrain Proから作ったファイルだけです。
      </p>
      {error && (
        <p role="alert" className="text-sm text-red-700">
          {error}
        </p>
      )}
      <div className="flex justify-end">
        <Button type="submit" disabled={disabled || working || !ready}>
          {working && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />}
          Googleで作る
        </Button>
      </div>
    </form>
  );
}
