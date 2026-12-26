'use client'

/** 届いた部屋と会議の表。お客様ごとにまとめ、行ごと・お客様ごとに届け先を選ぶ。 */

import { CalendarDays, MessageSquareText } from 'lucide-react'
import { PickField, type PickOption } from '@/components/ui/pick-field'
import { shortDate, threadTitle, type CrmCompany, type CrmInboxRow } from '@/lib/crm-inbox'
import { platformLabel } from '@/lib/ipro-activity'
import { cn } from '@/lib/utils'

export interface ThreadActions {
  assign: (rows: CrmInboxRow[], projectId: string | null) => void
  ignore: (rows: CrmInboxRow[], ignored: boolean) => void
  setDefault: (company: CrmCompany, projectId: string | null) => void
  open: (row: CrmInboxRow) => void
}

const COLUMNS = 'lg:grid-cols-[1.25rem_minmax(0,1.2fr)_6.5rem_3.5rem_minmax(11rem,1fr)_6.5rem]'
const LINK = 'rounded text-sm text-blue-700 hover:underline disabled:text-gray-400'

/** 届け先を選ぶ欄。空 = お客様の既定に従う（既定がなければ未割り当て）。 */
export function ProjectPicker({
  label, thread, company, projects, disabled, onPick,
}: {
  label: string
  thread: Pick<CrmInboxRow, 'byHand' | 'project' | 'customerChanged'>
  company: CrmCompany
  projects: PickOption[]
  disabled?: boolean
  onPick: (projectId: string | null) => void
}) {
  const followsDefault = company.project && !(thread.customerChanged && !thread.byHand)
  return (
    <PickField
      label={label}
      options={projects}
      value={thread.byHand ? (thread.project?.id ?? '') : ''}
      emptyLabel={followsDefault ? `お客様の既定（${company.project?.name}）` : '未割り当て'}
      disabled={disabled}
      onChange={(value) => onPick(value || null)}
      className={followsDefault && !thread.byHand ? 'text-gray-900' : undefined}
    />
  )
}

/** 人に確かめてほしいこと。1行に1つだけ出す。 */
function RowNote({ row, company, disabled, assign }: { row: CrmInboxRow; company: CrmCompany; disabled: boolean; assign: (projectId: string | null) => void }) {
  if (row.state === 'IGNORED') return null
  const current = row.byHand ? (row.project?.id ?? null) : null
  const note = row.customerChanged
    ? {
        text: row.kind === 'CHAT' ? 'CRM でお客様が変わりました。前のお客様の発言も入っています。' : 'CRM でお客様が変わりました。',
        action: row.byHand ? 'このままでよい' : company.project && `既定（${company.project.name}）に入れる`,
      }
    : row.removedInProject
      ? { text: 'プロジェクトで消された会議です。', action: 'もう一度入れる' }
      : null
  if (!note) return null
  return (
    <p className="text-xs col-start-2 text-amber-800 lg:col-end-7">
      {note.text}
      {note.action && (
        <button type="button" disabled={disabled} onClick={() => assign(current)} className={cn(LINK, 'ml-2 text-xs')}>
          {note.action}
        </button>
      )}
    </p>
  )
}

export function ThreadList({
  threads, companies, projects, selected, onSelect, busy, actions,
}: {
  threads: CrmInboxRow[]
  companies: CrmCompany[]
  projects: PickOption[]
  selected: string[]
  onSelect: (ids: string[]) => void
  busy: boolean
  actions: ThreadActions
}) {
  const toggle = (ids: string[], on: boolean) =>
    onSelect(on ? Array.from(new Set([...selected, ...ids])) : selected.filter((id) => !ids.includes(id)))
  const groups = companies
    .map((company) => ({ company, rows: threads.filter((row) => row.companyId === company.id) }))
    .filter((group) => group.rows.length > 0)

  return (
    <div className="overflow-hidden rounded-lg border border-gray-200 bg-white">
      <div className={cn('hidden gap-3 border-b border-gray-200 px-4 py-2 text-xs font-medium text-gray-500 lg:grid', COLUMNS)} aria-hidden="true">
        <span />
        <span>部屋・会議</span>
        <span>最後の日時</span>
        <span className="text-right">件数</span>
        <span>届け先のプロジェクト</span>
        <span />
      </div>
      {groups.map(({ company, rows }) => {
        const ids = rows.map((row) => row.id)
        return (
          <section key={company.id} aria-label={company.name} className="border-b border-gray-200 last:border-b-0">
            <div className={cn('grid grid-cols-[1.25rem_minmax(0,1fr)] items-center gap-x-3 gap-y-2 bg-gray-50 px-4 py-2', COLUMNS)}>
              <input
                type="checkbox"
                className="h-4 w-4"
                aria-label={`${company.name}をすべて選ぶ`}
                checked={ids.every((id) => selected.includes(id))}
                onChange={(event) => toggle(ids, event.target.checked)}
              />
              <h2 className="break-words text-sm font-semibold text-gray-900">{company.name}</h2>
              <span className="col-start-2 text-xs text-gray-600 lg:col-start-3 lg:col-end-5 lg:text-right">このお客様の既定</span>
              <div className="col-start-2 lg:col-start-5">
                <PickField
                  label={`${company.name}の既定`}
                  options={projects}
                  value={company.project?.id ?? ''}
                  emptyLabel="既定なし"
                  disabled={busy}
                  onChange={(value) => actions.setDefault(company, value || null)}
                />
              </div>
            </div>
            <ul className="divide-y divide-gray-100">
              {rows.map((row) => {
                const title = threadTitle(row)
                const Icon = row.kind === 'CHAT' ? MessageSquareText : CalendarDays
                const ignored = row.state === 'IGNORED'
                return (
                  <li key={row.id} className={cn('grid grid-cols-[1.25rem_minmax(0,1fr)] items-center gap-x-3 gap-y-1.5 px-4 py-2 hover:bg-gray-50', COLUMNS)}>
                    <input
                      type="checkbox"
                      className="h-4 w-4"
                      aria-label={`${title}を選ぶ`}
                      checked={selected.includes(row.id)}
                      onChange={(event) => toggle([row.id], event.target.checked)}
                    />
                    <button
                      type="button"
                      onClick={() => actions.open(row)}
                      aria-label={`${title}の中身を見る`}
                      className="flex min-w-0 items-start gap-2 rounded text-left text-sm text-gray-900 hover:text-blue-700"
                    >
                      <Icon className="mt-0.5 h-4 w-4 shrink-0 text-gray-500" aria-hidden="true" />
                      <span className="min-w-0">
                        <span className="break-words">{title}</span>
                        <span className="ml-2 whitespace-nowrap text-xs text-gray-500">
                          {row.kind === 'CHAT' ? platformLabel(row.platform) : '会議'}
                        </span>
                      </span>
                    </button>
                    <span className="col-start-2 text-xs text-gray-600 lg:col-start-3">
                      {shortDate(row.lastAt)}
                      {row.kind === 'CHAT' && <span className="ml-2 lg:hidden">{row.count}件</span>}
                    </span>
                    <span className="hidden text-right text-xs tabular-nums text-gray-600 lg:block">{row.kind === 'CHAT' && `${row.count}件`}</span>
                    <div className="col-start-2 lg:col-start-5">
                      {!ignored && (
                        <ProjectPicker
                          label={`${title}の届け先`}
                          thread={row}
                          company={company}
                          projects={projects}
                          disabled={busy}
                          onPick={(projectId) => actions.assign([row], projectId)}
                        />
                      )}
                    </div>
                    <button
                      type="button"
                      disabled={busy}
                      aria-label={ignored ? `「${title}」を取り込みに戻す` : `「${title}」を取り込まない`}
                      onClick={() => actions.ignore([row], !ignored)}
                      className={cn(LINK, 'col-start-2 justify-self-start whitespace-nowrap lg:col-start-6 lg:justify-self-end', !ignored && 'text-gray-600')}
                    >
                      {ignored ? '取り込みに戻す' : '取り込まない'}
                    </button>
                    <RowNote row={row} company={company} disabled={busy} assign={(projectId) => actions.assign([row], projectId)} />
                  </li>
                )
              })}
            </ul>
          </section>
        )
      })}
    </div>
  )
}
