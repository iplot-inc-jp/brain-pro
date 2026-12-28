'use client'

import { useParams } from 'next/navigation'
import { PageHeader } from '@/components/ui/page-header'
import { KnowledgeFolderWorkspace } from '@/components/knowledge-library/knowledge-folder-workspace'

export default function KnowledgeFoldersPage() {
  const { projectId } = useParams<{ projectId: string }>()

  return (
    <div className="space-y-5">
      <PageHeader
        title="ナレッジフォルダ"
        description="資料の保存場所は変えずに、用途ごとの棚へ分類します。1つの資料を複数の棚に登録できます。"
        backHref={`/dashboard/projects/${projectId}`}
        backLabel="プロジェクトへ戻る"
      />
      <KnowledgeFolderWorkspace projectId={projectId} />
    </div>
  )
}
