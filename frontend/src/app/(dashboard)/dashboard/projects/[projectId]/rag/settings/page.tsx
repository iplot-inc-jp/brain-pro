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
        description="AI を使用する機能ごとに、モデルと指示を選択します。変更のたびに版が残り、旧版に戻せます。"
        help="ここで変更すると、このプロジェクトだけの設定になります。変更していないものは、会社の標準に従います。"
        actions={<CompanyStandardLink projectId={projectId} />}
      />
      <AiSettings owner={{ projectId }} canEdit={canEdit} />
    </div>
  )
}
