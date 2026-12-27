'use client'

import Link from 'next/link'
import { useEffect, useRef, type ReactNode } from 'react'
import { PageHeader } from '@/components/ui/page-header'
import { SEGMENTED, segmentClass } from '@/components/ui/segmented'
import { useProject } from '@/contexts/ProjectContext'
import { cn } from '@/lib/utils'

const TABS = [
  { key: 'ai', label: 'AI設定', path: '' },
  { key: 'prompts', label: 'AIモデルとプロンプト', path: '/ai-settings' },
  { key: 'crm', label: 'CRM受信箱', path: '/crm-inbox' },
  { key: 'status', label: 'ステータス', path: '?tab=status' },
  { key: 'members', label: 'メンバー', path: '?tab=members' },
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
    <PageHeader
      title={shown?.name ?? '会社の設定'}
      description={shown?.slug}
      help={help}
      // 会社管理（/dashboard/companies）は、すべての管理者しか開けない
      backHref="/dashboard/organizations"
      backLabel="会社一覧へ"
      actions={actions}
      tabs={
        <nav aria-label="会社の設定" className={cn(SEGMENTED, 'max-w-full overflow-x-auto')}>
          {TABS.map(({ key, label, path }) => (
            <Link
              key={key}
              ref={key === current ? active : undefined}
              href={`/dashboard/companies/${orgId}${path}`}
              aria-current={key === current ? 'page' : undefined}
              className={cn(segmentClass(key === current), 'inline-flex items-center whitespace-nowrap')}
            >
              {label}
            </Link>
          ))}
        </nav>
      }
    />
  )
}
