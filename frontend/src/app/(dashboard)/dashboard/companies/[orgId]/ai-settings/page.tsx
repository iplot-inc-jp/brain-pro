'use client'

import { useParams } from 'next/navigation'
import { CompanyHeader } from '@/components/company/company-header'
import { AiSettings } from '@/components/prompts/ai-settings'

/** AI の会社の標準（会社の管理者だけ。権限はサーバーが見る）。 */
export default function CompanyAiSettingsPage() {
  const { orgId } = useParams<{ orgId: string }>()
  return (
    <div className="space-y-5">
      <CompanyHeader orgId={orgId} current="prompts" />
      <p className="text-sm text-gray-600">
        ここで決めたモデルと指示が、会社のすべてのプロジェクトで使われます。プロジェクトで独自に変えたものは、そのまま残ります。
      </p>
      <AiSettings owner={{ organizationId: orgId }} canEdit />
    </div>
  )
}
