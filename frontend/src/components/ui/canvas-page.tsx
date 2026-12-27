'use client'

/**
 * 図のページの枠。余白も枠線も付けず、画面いっぱいを図に使う。
 * 題名・タブ・図のツールバー・操作は、上の1本の帯に並べる。
 *
 * ページのまわりの余白は app/(dashboard)/layout.tsx が data-canvas-page を見て消す。
 */

import { PageHistoryControls } from '@/components/history/page-history'
import * as React from 'react'
import Link from 'next/link'
import { createPortal } from 'react-dom'
import { ChevronLeft, Lock, type LucideIcon } from 'lucide-react'
import { useReadOnly } from '@/components/read-only-context'
import { cn } from '@/lib/utils'
import { HeaderMenuProvider, HeaderMenus, HeaderSlot } from './header-menu'

const ToolbarSlotContext = React.createContext<HTMLElement | null>(null)

export function CanvasPage({
  title,
  help,
  actions,
  tabs,
  backHref,
  backLabel = '戻る',
  notice,
  hideToolbar = false,
  children,
}: {
  title: React.ReactNode
  help?: string
  /** 主な操作。共有・エクスポートなどは「…」へ自動でまとまる。 */
  actions?: React.ReactNode
  /** 題名の右に置く切り替え。 */
  tabs?: React.ReactNode
  backHref?: string
  backLabel?: string
  /** 帯の下に出すお知らせ（エラーなど、いま伝える必要があるものだけ）。 */
  notice?: React.ReactNode
  /** 図を隠してほかの表を見せているとき true。図のツールバーも隠す。 */
  hideToolbar?: boolean
  children: React.ReactNode
}) {
  const { canEdit, loading } = useReadOnly()
  const [toolbarSlot, setToolbarSlot] = React.useState<HTMLElement | null>(null)

  return (
    <HeaderMenuProvider>
      <ToolbarSlotContext.Provider value={toolbarSlot}>
        <div
          data-canvas-page
          className="flex h-[calc(100dvh-3.5rem-var(--safe-top,0px))] flex-col overflow-hidden bg-white lg:h-dvh print:block print:h-auto print:overflow-visible"
        >
          {/* 右端は、右上に固定した小物（PageStrip）の分を空けておく */}
          <header
            role="banner"
            className="z-30 flex min-h-12 shrink-0 flex-wrap items-center gap-x-2 gap-y-1 xl:flex-nowrap border-b border-gray-200 bg-white px-2 py-1.5 lg:pr-[calc(var(--page-strip-w,4rem)+1rem)]"
          >
            <div className="flex min-w-0 max-w-full items-center gap-1">
              {backHref && (
                <Link
                  href={backHref}
                  aria-label={backLabel}
                  title={backLabel}
                  className="shrink-0 rounded p-1 text-gray-500 hover:bg-gray-100 hover:text-gray-900"
                >
                  <ChevronLeft className="h-5 w-5" aria-hidden="true" />
                </Link>
              )}
              <h1 className="flex min-w-0 items-center gap-1.5 truncate text-sm font-bold text-gray-900">{title}</h1>
              {!loading && !canEdit && (
                <span
                  title="このプロジェクトの編集権限がありません。管理者に編集権限を依頼してください"
                  className="inline-flex shrink-0 items-center gap-1 rounded bg-amber-50 px-1.5 py-0.5 text-xs text-amber-800"
                >
                  <Lock className="h-3 w-3" aria-hidden="true" />
                  閲覧専用
                </span>
              )}
            </div>
            {tabs}
            <div
              ref={setToolbarSlot}
              className={cn('order-last w-full min-w-0 flex-wrap items-center gap-0.5 empty:hidden lg:order-none lg:w-auto xl:shrink-0', hideToolbar ? 'hidden' : 'flex')}
            />
            <div className="ml-auto flex shrink-0 flex-wrap items-center justify-end gap-1">
              <HeaderSlot>{actions}</HeaderSlot>
              <HeaderMenus help={help} compact />
            </div>
          </header>
          {notice}
          <div className="relative min-h-0 flex-1 print:static">{children}</div>
        </div>
      </ToolbarSlotContext.Provider>
    </HeaderMenuProvider>
  )
}

/**
 * 図のツールバー。CanvasPage の中では上の帯に、それ以外（共有ページ・全画面など）ではその場に出す。
 * inline: 全画面のように帯が隠れているとき true にする。
 */
export function CanvasToolbar({
  children,
  inline = false,
  className,
}: {
  children: React.ReactNode
  inline?: boolean
  className?: string
}) {
  const slot = React.useContext(ToolbarSlotContext)
  if (slot && !inline) return createPortal(children, slot)
  return (
    <div
      data-canvas-toolbar
      className={cn(
        'z-30 flex shrink-0 flex-wrap items-center gap-1.5 border-b border-gray-200 bg-white px-3 py-2',
        className,
      )}
    >
      {/* 全画面では右上の「戻す・操作履歴」が隠れるので、ここに出す */}
      {inline && <PageHistoryControls />}
      {children}
    </div>
  )
}

/** CanvasPage の中なら true（題名を図の側でもう一度出さない、などの判断に使う）。 */
export function useInCanvasPage(): boolean {
  return React.useContext(ToolbarSlotContext) !== null
}

export const SEGMENTED = 'inline-flex shrink-0 rounded-md bg-gray-100 p-0.5'
export const segmentClass = (active: boolean) =>
  cn(
    'inline-flex items-center gap-1 whitespace-nowrap rounded px-1.5 py-1 text-xs sm:px-2 font-medium transition-colors',
    active ? 'bg-white text-gray-900 shadow-sm' : 'text-gray-600 hover:text-gray-900',
  )

/** 図のツールバーのボタン。幅が足りない画面では絵だけになる（名前は title と読み上げに残る）。 */
export const ToolButton = React.forwardRef<
  HTMLButtonElement,
  React.ButtonHTMLAttributes<HTMLButtonElement> & {
    icon: LucideIcon
    label: string
    active?: boolean
    /** auto: 広い画面でだけ名前も出す / always: スマホ以外では名前も出す / never: 絵だけ */
    showLabel?: 'auto' | 'always' | 'never'
  }
>(({ icon: Icon, label, active, showLabel = 'auto', className, title, ...props }, ref) => (
  <button
    ref={ref}
    type="button"
    aria-label={label}
    aria-pressed={active}
    title={title ?? label}
    className={cn(
      'inline-flex h-8 shrink-0 items-center gap-1 whitespace-nowrap rounded-md px-2 text-xs font-medium text-gray-700 transition-colors hover:bg-gray-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-400 disabled:pointer-events-none disabled:opacity-40 data-[state=open]:bg-gray-100',
      active && 'bg-blue-50 text-blue-700 hover:bg-blue-100',
      className,
    )}
    {...props}
  >
    <Icon className="h-4 w-4" aria-hidden="true" />
    {showLabel !== 'never' && (
      <span className={showLabel === 'always' ? 'hidden sm:inline' : 'hidden 2xl:inline'}>{label}</span>
    )}
  </button>
))
ToolButton.displayName = 'ToolButton'

export function ToolSeparator() {
  return <span aria-hidden="true" className="mx-0.5 h-5 w-px shrink-0 bg-gray-200" />
}
