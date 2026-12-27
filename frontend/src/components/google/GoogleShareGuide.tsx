'use client';

// 会議の画面に置く案内: Google のファイルを読み込めるように、どのアカウントを招待すればよいか。
import * as Popover from '@radix-ui/react-popover';
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { Check, Copy, HardDrive } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { listGoogleShareAccounts, recommendShareAccount, type GoogleShareAccount } from '@/lib/google-share';
import { cn } from '@/lib/utils';

/** 招待するアドレスと、コピーのボタン。 */
export function ShareAddress({ email }: { email: string }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    await navigator.clipboard.writeText(email);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };
  return (
    <span className="inline-flex min-w-0 max-w-full flex-wrap items-center gap-1.5">
      <code className="min-w-0 select-all break-all rounded border border-gray-200 bg-white px-1.5 py-0.5 text-xs text-gray-900">
        {email}
      </code>
      <Button type="button" size="sm" variant="outline" className="h-7 bg-white px-2 text-xs" onClick={() => void copy()}>
        {copied ? <Check className="mr-1 h-3.5 w-3.5" /> : <Copy className="mr-1 h-3.5 w-3.5" />}
        {copied ? 'コピーしました' : 'アドレスをコピー'}
      </Button>
    </span>
  );
}

export function GoogleShareGuide({ projectId, className }: { projectId: string; className?: string }) {
  const [accounts, setAccounts] = useState<GoogleShareAccount[] | null>(null);

  useEffect(() => {
    let active = true;
    listGoogleShareAccounts(projectId).then(
      (list) => active && setAccounts(list),
      () => active && setAccounts(null),
    );
    return () => {
      active = false;
    };
  }, [projectId]);

  if (!accounts) return null;
  const account = recommendShareAccount(accounts);
  const settings = `/dashboard/projects/${projectId}/integrations#google`;

  return (
    <section
      aria-label="Google のファイルを読み込むための招待"
      className={cn(
        'flex flex-wrap items-center gap-x-2 gap-y-1.5 rounded-md border border-gray-200 bg-gray-50 px-3 py-2 text-xs text-gray-700',
        className,
      )}
    >
      <HardDrive className="h-4 w-4 shrink-0 text-gray-500" aria-hidden="true" />
      {account ? (
        <>
          <span>Googleのファイルは、「共有」で次のアドレスを閲覧者に追加すると読み込めます。</span>
          <ShareAddress email={account.email} />
          <Link href={settings} className="text-blue-700 hover:underline">
            Google連携の設定
          </Link>
        </>
      ) : (
        <>
          <span>Googleのファイルを読み込むには、招待用のアカウントが必要です。</span>
          <Link href={settings} className="font-medium text-blue-700 hover:underline">
            Google連携を設定する
          </Link>
        </>
      )}
    </section>
  );
}

/** ページの上の帯に置くボタン。押すと、招待するアドレスの案内が出る。 */
export function GoogleShareButton({ projectId }: { projectId: string }) {
  return (
    <Popover.Root>
      <Popover.Trigger asChild>
        <Button type="button" size="sm" variant="ghost" className="h-8 px-2 text-xs text-gray-600" title="Google のファイルを読み込むための、招待するアドレス">
          <HardDrive className="h-4 w-4" aria-hidden="true" />
          <span className="ml-1">Google共有</span>
        </Button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content align="end" sideOffset={6} collisionPadding={8} className="z-50 w-[min(28rem,calc(100vw-1rem))] rounded-lg border border-gray-200 bg-white p-2 shadow-xl">
          <GoogleShareGuide projectId={projectId} className="border-0" />
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
