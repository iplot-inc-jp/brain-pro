'use client'

import Link from 'next/link'
import { useEffect, useRef, type ReactNode } from 'react'
import { Building2, Inbox, Key, SlidersHorizontal, Users } from 'lucide-react'
import { PageHeader } from '@/components/ui/page-header'
import { useProject } from '@/contexts/ProjectContext'
import { cn } from '@/lib/utils'

const TABS = [
  { key: 'ai', label: 'AI設定', path: '', icon: Key },
  { key: 'prompts', label: 'AIモデルとプロンプト', path: '/ai-settings', icon: SlidersHorizontal },
  { key: 'crm', label: 'CRM受信箱', path: '/crm-inbox', icon: Inbox },
  { key: 'status', label: 'ステータス', path: '?tab=status', icon: Building2 },
  { key: 'members', label: 'メンバー', path: '?tab=members', icon: Users },
] as const

export type CompanyTab = (typeof TABS)[number]['key']

/** 会社の画面の題名とタブ。中身が別のページでも、同じ題名と並びのまま切り替わる。 */
export function CompanyHeader({
  orgId,
  current,
  company,
  help,
  actions,
}: {
  orgId: string
  current: CompanyTab
  /** 自分が入っていない会社（すべての管理者が開いたとき）の名前。 */
  company?: { name: string; slug?: string } | null
  help?: string
  actions?: ReactNode
}) {
  const { organizations } = useProject()
  const shown = company ?? organizations.find((org) => org.id === orgId)
  const active = useRef<HTMLAnchorElement>(null)

  // スマホではタブが横にはみ出すので、開いているタブを見える所へ寄せる
  useEffect(() => {
    active.current?.scrollIntoView?.({ block: 'nearest', inline: 'center' })
  }, [current])

  return (
    <div className="space-y-4">
      <PageHeader
        title={shown?.name ?? '会社の設定'}
        description={shown?.slug}
        help={help}
        // 会社管理（/dashboard/companies）は、すべての管理者しか開けない
        backHref="/dashboard/organizations"
        backLabel="会社一覧へ"
        actions={actions}
      />
      <nav
        aria-label="会社の設定"
        className="flex w-fit max-w-full overflow-x-auto rounded-md border border-gray-200 bg-gray-100 p-1"
      >
        {TABS.map(({ key, label, path, icon: Icon }) => (
          <Link
            key={key}
            ref={key === current ? active : undefined}
            href={`/dashboard/companies/${orgId}${path}`}
            aria-current={key === current ? 'page' : undefined}
            className={cn(
              'inline-flex shrink-0 items-center gap-2 whitespace-nowrap rounded-sm px-3 py-1.5 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring',
              key === current ? 'bg-white text-gray-900 shadow-sm' : 'text-gray-600 hover:text-gray-900',
            )}
          >
            <Icon className="h-4 w-4" aria-hidden="true" />
            {label}
          </Link>
        ))}
      </nav>
    </div>
  )
}
