'use client'

import { useParams } from 'next/navigation'
import { AiSettings } from '@/components/prompts/ai-settings'
import { CompanyStandardLink } from '@/components/prompts/company-standard-link'
import { useReadOnly } from '@/components/read-only-context'
import { PageHeader } from '@/components/ui/page-header'

export default function AiSettingsPage() {
  const { projectId } = useParams<{ projectId: string }>()
  const { canEdit } = useReadOnly()
  return (
    <div className="space-y-5">
      <PageHeader
        title="AIモデルとプロンプト"
        description="AI を使う機能ごとに、モデルと指示を選びます。変えるたびに版が残り、前の版に戻せます。"
        help="ここで変えると、このプロジェクトだけの設定になります。変えていないものは、会社の標準に合わせて動きます。"
        actions={<CompanyStandardLink projectId={projectId} />}
      />
      <AiSettings owner={{ projectId }} canEdit={canEdit} />
    </div>
  )
}
