'use client'

import { usePathname, useRouter, useSearchParams } from 'next/navigation'
import { useMemo } from 'react'
import { promptApi, type PromptOwner } from '@/lib/prompt-settings'
import { AiUsesTable } from './ai-uses-table'
import { PromptEditor } from './prompt-editor'

/**
 * AI を使う機能の一覧と、1つずつの設定（?key= で開く）。
 * プロジェクトの設定と、会社の標準の両方で使う。
 */
export function AiSettings({ owner, canEdit }: { owner: PromptOwner; canEdit: boolean }) {
  const router = useRouter()
  const pathname = usePathname()
  const key = useSearchParams().get('key')
  const projectId = 'projectId' in owner ? owner.projectId : null
  const organizationId = 'organizationId' in owner ? owner.organizationId : null
  const api = useMemo(
    () => promptApi(projectId ? { projectId } : { organizationId: organizationId as string }),
    [projectId, organizationId],
  )

  return key ? (
    <PromptEditor key={key} api={api} promptKey={key} projectId={projectId} canEdit={canEdit} onBack={() => router.push(pathname)} />
  ) : (
    <AiUsesTable api={api} projectId={projectId} canEdit={canEdit} onOpen={(next) => router.push(`${pathname}?key=${next}`)} />
  )
}
