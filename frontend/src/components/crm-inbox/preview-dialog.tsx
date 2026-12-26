'use client'

/** 届いた中身の確認。外から来た文章なので、文字のまま出す（HTML としても Markdown としても扱わない）。 */

import { useEffect, useState } from 'react'
import { ExternalLink, Loader2, Paperclip } from 'lucide-react'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import type { PickOption } from '@/components/ui/pick-field'
import { crmInboxApi, shortDate, threadTitle, type CrmInboxRow, type CrmMinutes, type CrmThreadPreview } from '@/lib/crm-inbox'
import { ProjectPicker } from './sort-tree'

const MINUTES_SECTIONS = [
  ['決まったこと', 'decisions'],
  ['次にやること', 'nextActions'],
  ['議事録', 'minutes'],
] as const

function Minutes({ meeting }: { meeting: CrmMinutes }) {
  const facts = [
    meeting.startedAt && shortDate(meeting.startedAt),
    meeting.seriesName,
    meeting.attendees?.length ? `出席：${meeting.attendees.join('、')}` : null,
  ].filter(Boolean)
  return (
    <div className="space-y-4 text-sm">
      {facts.length > 0 && <p className="text-gray-600">{facts.join(' ／ ')}</p>}
      {MINUTES_SECTIONS.map(([label, field]) => meeting[field] && (
        <section key={field}>
          <h3 className="font-semibold text-gray-900">{label}</h3>
          <p className="mt-1 whitespace-pre-wrap break-words leading-6 text-gray-800">{meeting[field]}</p>
        </section>
      ))}
      {meeting.url && (
        <a href={meeting.url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-blue-700 hover:underline">
          <ExternalLink className="h-4 w-4" aria-hidden="true" />
          CRM で開く
        </a>
      )}
    </div>
  )
}

export function PreviewDialog({
  orgId, row, projects, busy, onAssign, onClose,
}: {
  orgId: string
  row: CrmInboxRow | null
  projects: PickOption[]
  busy: boolean
  onAssign: (row: CrmInboxRow, projectId: string | null) => void
  onClose: () => void
}) {
  const [preview, setPreview] = useState<CrmThreadPreview | null>(null)
  const [error, setError] = useState<string | null>(null)
  const id = row?.id

  useEffect(() => {
    if (!id) return
    let live = true
    setPreview(null)
    setError(null)
    crmInboxApi.preview(orgId, id).then(
      (loaded) => live && setPreview(loaded),
      (err) => live && setError(err instanceof Error ? err.message : '読み込めませんでした'),
    )
    return () => {
      live = false
    }
  }, [orgId, id])

  const about = preview && [
    preview.company.name,
    ...preview.deals.map((deal) => `案件：${deal.name} #${deal.externalId}`),
    ...preview.dealNames.map((name) => `案件：${name}`),
  ].join(' ／ ')
  return (
    <Dialog open={row !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent size="lg">
        <DialogHeader>
          <DialogTitle className="break-words leading-snug">{row && threadTitle(row)}</DialogTitle>
          <DialogDescription>{about ?? '読み込んでいます'}</DialogDescription>
        </DialogHeader>
        {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
        {!preview && !error && <Loader2 className="mx-auto my-8 h-6 w-6 animate-spin text-blue-600" aria-label="読み込み中" />}
        {preview && row && (
          <>
            {preview.state !== 'IGNORED' && (
              <div className="flex max-w-md items-center gap-2 text-sm">
                <span className="shrink-0 text-gray-600">届け先</span>
                <ProjectPicker label="届け先" row={preview} customerProject={preview.company.project} projects={projects} disabled={busy} onPick={(projectId) => onAssign(row, projectId)} />
              </div>
            )}
            {preview.meeting && <Minutes meeting={preview.meeting} />}
            {preview.messages && (
              <>
                {preview.count > preview.messages.length && <p className="text-xs text-gray-500">新しい{preview.messages.length}件を出しています（全{preview.count}件）。</p>}
                <ul className="divide-y divide-gray-100 border-y border-gray-100">
                  {preview.messages.map((message) => (
                    <li key={message.id} className="py-2 text-sm">
                      <p className="text-xs text-gray-500">
                        <span className="font-medium text-gray-800">{message.author ?? '名前なし'}</span>
                        <span className="ml-2">{shortDate(message.sentAt)}</span>
                      </p>
                      <p className="mt-0.5 whitespace-pre-wrap break-words leading-6 text-gray-800">{message.text ?? '（本文なし）'}</p>
                      {message.media.length > 0 && (
                        <p className="flex items-center gap-1 text-xs text-gray-500">
                          <Paperclip className="h-3.5 w-3.5" aria-hidden="true" />
                          {message.media.map((file) => file.name ?? 'ファイル').join('、')}
                        </p>
                      )}
                    </li>
                  ))}
                </ul>
              </>
            )}
          </>
        )}
      </DialogContent>
    </Dialog>
  )
}
