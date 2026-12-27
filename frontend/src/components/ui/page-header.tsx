'use client'

import { useLayoutEffect, useRef, type ReactNode } from 'react'
import Link from 'next/link'
import { ChevronLeft, Lock } from 'lucide-react'
import { useReadOnly } from '@/components/read-only-context'
import { PageTextChoice } from '@/components/ui/cell-text'
import { setBarSlot } from '@/components/ui/page-bar-tools'
import { cn } from '@/lib/utils'
import { HeaderMenuProvider, HeaderMenus, HeaderSlot } from './header-menu'

export interface PageBarProps {
  title: ReactNode
  /** 何をする画面か（1文）。題名の右に小さく出す。入りきらないときは「使い方」で読める */
  description?: ReactNode
  help?: string
  /** 題名の右に置く切り替え（タブ） */
  tabs?: ReactNode
  /** 検索・絞り込みなど。同じ行に入りきらないときだけ、下の行に回る */
  toolbar?: ReactNode
  /** 主な操作。共有・エクスポートなどは「…」へ自動でまとまる */
  actions?: ReactNode
  backHref?: string
  backLabel?: string
  className?: string
}

/** 帯の左端。戻る矢印・題名・閲覧専用の札。 */
export function BarTitle({ title, backHref, backLabel = '戻る', className }: Pick<PageBarProps, 'title' | 'backHref' | 'backLabel' | 'className'>) {
  const { canEdit, loading } = useReadOnly()
  return (
    <div className="flex min-w-0 max-w-full items-center gap-1">
      {backHref && (
        <Link href={backHref} aria-label={backLabel} title={backLabel} className="shrink-0 rounded p-1 text-gray-500 hover:bg-gray-100 hover:text-gray-900">
          <ChevronLeft className="h-5 w-5" aria-hidden="true" />
        </Link>
      )}
      <h1 className={cn('flex min-w-0 items-center gap-1.5 truncate font-bold text-gray-900', className)}>{title}</h1>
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
  )
}

/**
 * 1行に入りきるかを測り、入らなければ data-two-rows を付ける（検索と絞り込みが下の行に回る）。
 * 折り返しに任せると「追加」や「使い方」だけの行ができて、帯が3行になることがある。
 */
function useTwoRows() {
  const bar = useRef<HTMLElement>(null)
  useLayoutEffect(() => {
    const el = bar.current
    if (!el) return
    const measure = () => {
      el.removeAttribute('data-two-rows')
      // 右端は、右上に固定した小物の分を空けてある。そこへ入り込んだら入りきっていない
      const limit = el.getBoundingClientRect().right - (parseFloat(getComputedStyle(el).paddingRight) || 0)
      if (el.lastElementChild!.getBoundingClientRect().right > limit + 1) el.setAttribute('data-two-rows', '')
      const text = el.querySelector('[data-bar-text]')
      text?.toggleAttribute('data-tight', text.clientWidth < 90)
    }
    measure()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    // 検索の字や件数で中身の幅が変わったときも測り直す
    Array.from(el.children).forEach((child) => observer.observe(child))
    return () => observer.disconnect()
  }, [])
  return bar
}

/**
 * 全ページ共通のヘッダー。題名・説明・検索や絞り込み・操作を、画面の上に残る細い1本の帯に並べる。
 * 帯に出すのは主な操作だけ。説明（help）・操作方法・マニュアルは「使い方」へ、
 * 共有・エクスポート / インポート・HeaderMenuAction は「…」へ自動でまとまる。
 *
 * ページのまわりの余白は app/(dashboard)/layout.tsx が data-page-bar を見て詰める。
 */
export function PageHeader({ title, description, help, tabs, toolbar, actions, backHref, backLabel }: PageBarProps) {
  const bar = useTwoRows()
  return (
    <HeaderMenuProvider>
      <header
        ref={bar}
        role="banner"
        data-page-bar
        // 右端は、右上に固定した小物（PageStrip）の分を空けておく
        className="group/bar z-30 -mx-4 -mt-4 flex min-h-12 flex-wrap items-center lg:flex-nowrap lg:data-[two-rows]:flex-wrap gap-x-3 gap-y-1 border-b border-gray-200 bg-white px-3 py-1.5 lg:sticky lg:top-0 lg:-mx-6 lg:pr-[calc(var(--page-strip-w,0rem)+1rem)] print:static"
      >
        <div className="min-w-[8.5rem] flex-1 lg:min-w-0 lg:max-w-[24rem] lg:flex-none lg:shrink-0">
          <BarTitle title={title} backHref={backHref} backLabel={backLabel} className="text-base" />
        </div>
        {/* スマホでは、題名と操作を1行目に、切り替えと検索をその下に置く */}
        {tabs && <div className="order-1 w-full min-w-0 lg:order-none lg:w-auto lg:shrink-0">{tabs}</div>}
        {description && (
          <p data-bar-text title={typeof description === 'string' ? description : undefined} className="hidden min-w-0 flex-[1_1_0%] truncate text-xs text-gray-500 data-[tight]:invisible lg:block">
            {description}
          </p>
        )}
        <div className="order-last flex w-full min-w-0 items-center gap-1.5 max-lg:overflow-x-auto max-lg:[&>*]:shrink-0 max-lg:[&>*]:flex-nowrap max-lg:[&>div>*]:shrink-0 lg:flex-wrap has-[>div:only-child:empty]:hidden lg:order-none lg:w-auto lg:shrink-0 lg:flex-nowrap lg:group-data-[two-rows]/bar:order-last lg:group-data-[two-rows]/bar:w-full lg:group-data-[two-rows]/bar:shrink lg:group-data-[two-rows]/bar:flex-wrap">
          {toolbar}
          <div ref={setBarSlot} className="contents" />
        </div>
        <div className="page-bar-actions ml-auto flex max-w-full shrink-0 flex-wrap items-center justify-end gap-1.5 lg:flex-nowrap">
          <PageTextChoice />
          <HeaderSlot>{actions}</HeaderSlot>
          <HeaderMenus help={help ?? (typeof description === 'string' ? description : undefined)} compact />
        </div>
      </header>
    </HeaderMenuProvider>
  )
}
