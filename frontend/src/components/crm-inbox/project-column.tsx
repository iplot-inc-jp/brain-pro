'use client'

/** 右側。運んで入れる先のプロジェクトと、それぞれに何が入ってくるか。広い画面でだけ出す。 */

import { useState } from 'react'
import { Search } from 'lucide-react'
import { Input } from '@/components/ui/input'
import { matchOptions, type PickOption } from '@/components/ui/pick-field'
import { describeItems, type CrmDestination, type CrmItem } from '@/lib/crm-inbox'
import { cn } from '@/lib/utils'

const SEARCH_FROM = 9
const LINES = 6

export function ProjectColumn({
  projects, destinations, dragging, onDrop,
}: {
  projects: PickOption[]
  destinations: CrmDestination[]
  dragging: CrmItem[]
  onDrop: (projectId: string) => void
}) {
  const [query, setQuery] = useState('')
  const [over, setOver] = useState<string | null>(null)
  const active = dragging.length > 0
  return (
    <aside aria-label="プロジェクト" className="sticky top-14 hidden max-h-[calc(100dvh-6rem)] flex-col self-start rounded-lg border border-gray-200 bg-white lg:flex">
      <div className="space-y-2 border-b border-gray-200 px-3 py-2">
        <h2 className="text-sm font-semibold text-gray-900">プロジェクト</h2>
        {/* つかんだ瞬間に下のプロジェクトが動かないよう、いつも2行ぶん空けておく */}
        <p className={cn('line-clamp-2 min-h-8 text-xs', active ? 'font-medium text-blue-800' : 'text-gray-600')}>
          {active ? `${describeItems(dragging)}を、割当先のプロジェクトにドロップします` : '左の行をここへドラッグすると割り当てられます。'}
        </p>
        {projects.length >= SEARCH_FROM && (
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" aria-hidden="true" />
            <Input type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="プロジェクトを検索" aria-label="プロジェクトを検索" className="h-8 pl-8" />
          </div>
        )}
      </div>
      <ul aria-label="割当先のプロジェクト" className="min-h-0 flex-1 space-y-2 overflow-y-auto p-2">
        {matchOptions(projects, query).map(({ value: id, label }) => {
          const flow = destinations.find((destination) => destination.projectId === id)
          const lines = [
            ...(flow?.customers ?? []).map((customer) => ({ key: customer.id, name: customer.name, sub: '顧客の既定' })),
            ...(flow?.deals ?? []).map((deal) => ({ key: deal.id, name: deal.name, sub: `#${deal.externalId}　${deal.customer}` })),
          ]
          return (
            <li
              key={id}
              aria-label={label}
              onDragOver={(event) => {
                if (!active) return
                event.preventDefault()
                event.dataTransfer.dropEffect = 'move'
                setOver(id)
              }}
              onDragLeave={(event) => {
                if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setOver(null)
              }}
              onDrop={(event) => {
                event.preventDefault()
                setOver(null)
                if (active) onDrop(id)
              }}
              className={cn(
                'rounded-md border px-3 py-2',
                active && over === id ? 'border-blue-600 bg-blue-50 ring-2 ring-blue-600' : active ? 'border-dashed border-blue-400' : 'border-gray-200',
              )}
            >
              <p className="break-words text-sm font-medium text-gray-900">{label}</p>
              {!flow && <p className="mt-1 text-xs text-gray-500">割当はまだありません</p>}
              {flow && <ul className="mt-1 space-y-0.5 text-xs text-gray-700">
                {lines.slice(0, LINES).map((line) => (
                  <li key={line.key} className="break-words">
                    {line.name}
                    <span className="ml-1.5 text-gray-500">{line.sub}</span>
                  </li>
                ))}
                {lines.length > LINES && <li className="text-gray-500">ほか{lines.length - LINES}件</li>}
                {flow.byHand > 0 && <li className="text-gray-500">個別に選択 {flow.byHand}件</li>}
              </ul>}
            </li>
          )
        })}
      </ul>
    </aside>
  )
}
