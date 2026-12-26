'use client'

/** 外部連携ページの CRM の欄。つなぐのも割り当てるのも会社の「CRM受信箱」なので、そこへ案内するだけ。 */

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { Inbox } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { projectsApi } from '@/lib/api'

export function CrmInboxLink({ projectId }: { projectId: string }) {
  const [orgId, setOrgId] = useState<string | null>(null)
  useEffect(() => {
    projectsApi.get(projectId).then((project) => setOrgId(project?.organizationId ?? null), () => setOrgId(null))
  }, [projectId])

  return (
    <section aria-label="CRM の連携" className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-gray-200 bg-white px-5 py-3">
      <div>
        <h2 className="flex items-center gap-2 text-sm font-semibold text-gray-900">
          <Inbox className="h-4 w-4 text-gray-600" aria-hidden="true" />
          CRM
        </h2>
        <p className="mt-1 text-sm text-gray-600">
          CRM のチャットと議事録は、会社の「CRM受信箱」に届きます。会社の管理者がこのプロジェクトに割り当てると、チャット履歴と実会議に出ます。
        </p>
      </div>
      {orgId && (
        <Button variant="outline" size="sm" asChild>
          <Link href={`/dashboard/companies/${orgId}/crm-inbox`}>CRM受信箱を開く</Link>
        </Button>
      )}
    </section>
  )
}
