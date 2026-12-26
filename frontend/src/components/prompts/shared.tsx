import type { PromptUsage, promptApi } from '@/lib/prompt-settings'
import { cn } from '@/lib/utils'

export type PromptApi = ReturnType<typeof promptApi>

export const messageOf = (error: unknown) => (error instanceof Error ? error.message : 'うまくいきませんでした')

export const formatDate = (value: string) =>
  new Date(value).toLocaleString('ja-JP', { year: 'numeric', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })

/** 概算費用。1セントに満たないものは「$0.01未満」。 */
export const formatCost = ({ costUsd }: PromptUsage) =>
  costUsd > 0 && costUsd < 0.01 ? '$0.01未満' : `$${costUsd.toFixed(2)}`

/** いまの設定がどこから来ているか。 */
export function SourceBadge({ customized, companyVersion, company }: {
  customized: boolean
  /** 会社の標準の版。決めていなければ null */
  companyVersion: number | null
  /** 会社の標準そのものを見ているとき */
  company: boolean
}) {
  const label = company
    ? customized ? '会社で変更' : 'はじめの設定'
    : customized ? 'このプロジェクト独自' : companyVersion ? '会社の標準' : 'はじめの設定'
  return (
    <span className={cn(
      'inline-block whitespace-nowrap rounded px-1.5 py-0.5 text-xs',
      customized ? 'bg-blue-50 font-medium text-blue-800' : 'bg-gray-100 text-gray-700',
    )}>
      {label}
    </span>
  )
}

export function ErrorLine({ children }: { children: React.ReactNode }) {
  return <p role="alert" className="rounded-md border border-red-200 bg-red-50 px-4 py-2.5 text-sm text-red-800">{children}</p>
}
