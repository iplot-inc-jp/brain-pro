'use client'

import { useParams } from 'next/navigation'
import { AiSettings } from '@/components/prompts/ai-settings'
import { PageHeader } from '@/components/ui/page-header'

/** AI の会社の標準（会社の管理者だけ。権限はサーバーが見る）。 */
export default function CompanyAiSettingsPage() {
  const { orgId } = useParams<{ orgId: string }>()
  return (
    <div className="space-y-5">
      <PageHeader
        title="AIモデルとプロンプト（会社の標準）"
        description="ここで決めたモデルと指示が、会社のすべてのプロジェクトで使われます。プロジェクトで独自に変えたものは、そのまま残ります。"
        backHref={`/dashboard/companies/${orgId}`}
        backLabel="会社の設定へ"
      />
      <AiSettings owner={{ organizationId: orgId }} canEdit />
    </div>
  )
}
