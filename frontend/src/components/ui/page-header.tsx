import { ReactNode } from 'react';
import Link from 'next/link';
import { ChevronLeft } from 'lucide-react';
import { HeaderMenuProvider, HeaderMenus, HeaderSlot } from './header-menu';

/**
 * 全ページ共通のページヘッダー。題名・説明・戻る矢印と、右側の操作を1行に並べる。
 * 右側に残すのは主な操作だけ。説明（help）・操作方法・マニュアルは「使い方」へ、
 * 共有・エクスポート / インポート・HeaderMenuAction は「…」へ自動でまとまる。
 */
export function PageHeader({
  title,
  description,
  help,
  actions,
  backHref,
  backLabel = '戻る',
}: {
  title: ReactNode;
  description?: ReactNode;
  help?: string;
  actions?: ReactNode;
  backHref?: string;
  backLabel?: string;
}) {
  return (
    <HeaderMenuProvider>
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
        <div className="flex min-w-0 flex-1 basis-60 items-start gap-1">
          {backHref && (
            <Link
              href={backHref}
              aria-label={backLabel}
              title={backLabel}
              className="-ml-1.5 mt-0.5 rounded p-1 text-gray-500 hover:bg-gray-100 hover:text-gray-900"
            >
              <ChevronLeft className="h-5 w-5" aria-hidden="true" />
            </Link>
          )}
          <div className="min-w-0">
            <h1 className="flex items-center gap-2 text-xl font-bold leading-8 text-foreground">{title}</h1>
            {description && <p className="text-sm text-muted-foreground">{description}</p>}
          </div>
        </div>
        <div className="flex max-w-full flex-wrap items-center justify-end gap-1.5">
          <HeaderSlot>{actions}</HeaderSlot>
          <HeaderMenus help={help} />
        </div>
      </div>
    </HeaderMenuProvider>
  );
}
