'use client'

/**
 * メンバーが開いた CRM受信箱。受け口や鍵は会社に1つで管理者のものなので出さず、
 * 参画しているプロジェクトごとに、お客様・案件を割り振れるようにする。
 */

import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import { Loader2 } from 'lucide-react'
import { CrmProjectLinks } from '@/components/crm-inbox/project-links'
import { ApiError } from '@/lib/api'
import { crmInboxApi, type NamedProject } from '@/lib/crm-inbox'
import { crmProjectApi, type CrmProjectStatus } from '@/lib/crm-project'

interface Mine {
  project: NamedProject
  status: CrmProjectStatus
}

const messageOf = (error: unknown) => (error instanceof Error ? error.message : 'うまくいきませんでした')
const NOTE = 'rounded-lg border border-gray-200 bg-white p-5 text-sm text-gray-800'

/** 会社のプロジェクトのうち、この人が開けるもの。開けないもの（403）は、あることも出さない。 */
async function readMine(orgId: string): Promise<{ mine: Mine[]; failed: string[] }> {
  const projects = await crmInboxApi.projects(orgId)
  const answers = await Promise.allSettled(projects.map(({ id }) => crmProjectApi.status(id)))
  const mine: Mine[] = []
  const failed: string[] = []
  answers.forEach((answer, i) => {
    const project = projects[i]
    if (answer.status === 'fulfilled') mine.push({ project, status: answer.value })
    else if (!(answer.reason instanceof ApiError && answer.reason.status === 403)) {
      failed.push(`「${project.name}」を読み込めませんでした：${messageOf(answer.reason)}`)
    }
  })
  return { mine, failed }
}

export function MemberView({ orgId }: { orgId: string }) {
  const [mine, setMine] = useState<Mine[] | null>(null)
  const [failed, setFailed] = useState<string[]>([])
  const [latest, setLatest] = useState<string | null>(null)

  const load = useCallback(() => readMine(orgId).then(
    (next) => {
      setMine(next.mine)
      setFailed(next.failed)
    },
    (error) => setFailed([messageOf(error)]),
  ), [orgId])
  useEffect(() => { void load() }, [load])

  const errors = failed.length > 0 && (
    <ul role="alert" className="rounded border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">
      {failed.map((text) => <li key={text}>{text}</li>)}
    </ul>
  )
  if (!mine) return errors || <Loader2 className="mx-auto my-16 h-7 w-7 animate-spin text-blue-600" aria-label="読み込み中" />
  if (mine.length === 0) {
    return errors || <p className={NOTE}>参画しているプロジェクトが、まだありません。会社の管理者に、プロジェクトのメンバーに加えてもらってください。</p>
  }
  if (mine.every(({ status }) => !status.connected)) {
    return <>{errors}<p className={NOTE}>CRM とまだつながっていません。会社の管理者が、この画面でつなぎます（会社に1つだけです）。</p></>
  }

  const open = mine.filter(({ status }) => !status.blocked)
  const reasons = new Map<string, NamedProject[]>()
  mine.forEach(({ project, status }) => {
    if (status.blocked) reasons.set(status.blocked, [...(reasons.get(status.blocked) ?? []), project])
  })
  return (
    <div className="space-y-4">
      {errors}
      {open.length > 0 && (
        <p className="text-sm text-gray-700">
          参画しているプロジェクトに、CRM のお客様・案件を割り振ります。選べるのは、あなたが CRM で見られるものです。
        </p>
      )}
      {open.map(({ project, status }) => (
        <CrmProjectLinks
          key={project.id}
          projectId={project.id}
          listed={{ name: project.name, status, reload: load, latest: latest === project.id, onAct: () => setLatest(project.id) }}
        />
      ))}
      {reasons.size > 0 && (
        <section aria-label="まだ入れられないプロジェクト" className="rounded-lg border border-gray-200 bg-white px-5 py-4 text-sm">
          <h2 className="font-semibold text-gray-900">まだ入れられないプロジェクト</h2>
          {Array.from(reasons).map(([reason, projects]) => (
            <div key={reason} className="mt-3">
              <p className="text-gray-700">{reason}</p>
              <ul className="mt-1 flex flex-wrap gap-x-4 gap-y-1">
                {projects.map(({ id, name }) => (
                  <li key={id}><Link href={`/dashboard/projects/${id}`} className="text-blue-700 hover:underline">{name}</Link></li>
                ))}
              </ul>
            </div>
          ))}
        </section>
      )}
    </div>
  )
}
