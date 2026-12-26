'use client'

import Link from 'next/link'
import { useEffect, useState } from 'react'
import { Building2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { projectsApi } from '@/lib/api'

/** 会社の標準を決める画面へ（会社の管理者だけが使える）。 */
export function CompanyStandardLink({ projectId }: { projectId: string }) {
  const [orgId, setOrgId] = useState<string | null>(null)
  useEffect(() => {
    projectsApi.get(projectId).then((project) => setOrgId(project?.organizationId ?? null), () => setOrgId(null))
  }, [projectId])
  return orgId && (
    <Button variant="outline" size="sm" asChild>
      <Link href={`/dashboard/companies/${orgId}/ai-settings`}>
        <Building2 className="mr-1.5 h-4 w-4" aria-hidden="true" />会社の標準
      </Link>
    </Button>
  )
}
