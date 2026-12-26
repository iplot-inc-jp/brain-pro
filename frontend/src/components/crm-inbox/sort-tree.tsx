'use client'

/** 左側。お客様 → 案件 → 部屋と会議。どの行も、つかんでプロジェクトへ運べて、欄からも選べる。 */

import { useEffect, useRef, useState, type ReactNode } from 'react'
import { CalendarDays, ChevronDown, ChevronRight, GripVertical, Loader2, MessageSquareText } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { PickField, type PickOption } from '@/components/ui/pick-field'
import {
  crmInboxApi, dealLabel, followed, FOLLOWS, shortDate, threadTitle,
  type CrmGroupQuery, type CrmInboxPage, type CrmInboxRow, type CrmInboxState, type CrmItem, type CrmTreeCustomer, type CrmTreeGroup, type NamedProject,
} from '@/lib/crm-inbox'
import { platformLabel } from '@/lib/ipro-activity'
import { cn } from '@/lib/utils'

export interface SortActions {
  /** projectId = null は、選んだものを外す。 */
  move: (items: CrmItem[], projectId: string | null) => void
  ignore: (rows: CrmInboxRow[], ignored: boolean) => void
  open: (row: CrmInboxRow) => void
  /** つかんだ（null = 離した）。 */
  drag: (item: CrmItem | null) => void
}

interface Shared {
  projects: PickOption[]
  selected: CrmItem[]
  onSelect: (items: CrmItem[]) => void
  busy: boolean
  actions: SortActions
}

const PAGE = 50
/** 探したとき、これより多く見つかったら畳んだままにする。 */
const OPEN_AT_ONCE = 12
const LINK = 'rounded text-xs text-blue-700 hover:underline disabled:text-gray-400'

export const sameItem = (a: CrmItem, b: CrmItem) => a.kind === b.kind && a.id === b.id
const itemOf = (row: CrmInboxRow): CrmItem => ({ kind: 'thread', id: row.id, row })

/** 部屋・会議の届け先を選ぶ欄。空 = 案件かお客様の既定に従う（どちらもなければ未割り当て）。 */
export function ProjectPicker({
  label, row, customerProject, projects, disabled, onPick,
}: {
  label: string
  row: CrmInboxRow
  customerProject: NamedProject | null
  projects: PickOption[]
  disabled?: boolean
  onPick: (projectId: string | null) => void
}) {
  const byHand = row.via === 'HAND'
  const follow = byHand || row.via ? followed(row, customerProject) : null
  return (
    <PickField
      label={label}
      options={projects}
      value={byHand ? (row.project?.id ?? '') : ''}
      emptyLabel={follow ? `${FOLLOWS[follow.via]}（${follow.project.name}）` : '未割り当て'}
      disabled={disabled}
      onChange={(value) => onPick(value || null)}
    />
  )
}

/** 1行の形。つかめる・印を付けられる・右で選べる。 */
function Row({
  item, label, depth, shared, picker, note, children,
}: {
  item: CrmItem | null
  label?: string
  depth: 0 | 1 | 2
  shared: Shared
  picker?: ReactNode
  note?: ReactNode
  children: ReactNode
}) {
  const { selected, onSelect, busy, actions } = shared
  const checked = item !== null && selected.some((other) => sameItem(other, item))
  return (
    <div
      draggable={item !== null && !busy}
      onDragStart={(event) => {
        if (!item) return
        event.dataTransfer.setData('text/plain', '')
        event.dataTransfer.effectAllowed = 'move'
        actions.drag(item)
      }}
      onDragEnd={() => actions.drag(null)}
      className={cn(
        'grid grid-cols-[1rem_minmax(0,1fr)] items-center gap-x-2 gap-y-1.5 px-3 py-2 lg:grid-cols-[1rem_1rem_minmax(0,1fr)_11.5rem] xl:grid-cols-[1rem_1rem_minmax(0,1fr)_16rem]',
        depth === 0 ? 'bg-gray-50' : 'hover:bg-gray-50',
        depth === 1 && 'lg:pl-6',
        depth === 2 && 'pl-6 lg:pl-12',
        checked && 'bg-blue-50 hover:bg-blue-50',
        item && !busy && 'lg:cursor-grab',
      )}
    >
      {item ? <GripVertical className="hidden h-4 w-4 text-gray-400 lg:block" aria-hidden="true" /> : <span className="hidden lg:block" />}
      {item && label ? (
        <input
          type="checkbox"
          className="h-4 w-4"
          aria-label={`${label}を選ぶ`}
          checked={checked}
          onChange={() => onSelect(checked ? selected.filter((other) => !sameItem(other, item)) : [...selected, item])}
        />
      ) : <span />}
      <div className="min-w-0">{children}</div>
      {picker && <div className="col-start-2 min-w-0 lg:col-start-4">{picker}</div>}
      {note && <div className="col-start-2 min-w-0 lg:col-start-3 lg:col-end-5">{note}</div>}
    </div>
  )
}

/** 人に見てほしいこと。1行に1つだけ出す。 */
function noteOf(row: CrmInboxRow, customerProject: NamedProject | null): { text: string; action?: string } | null {
  const chat = row.kind === 'CHAT'
  if (row.attention === 'DEALS_DISAGREE') {
    const deals = row.deals.filter((deal) => deal.project).map((deal) => `${deal.name} #${deal.externalId} → ${deal.project?.name}`)
    return { text: `案件ごとにプロジェクトが違います（${deals.join('、')}）。届け先を選んでください。` }
  }
  if (row.attention) {
    const what = row.attention === 'DEAL_CHANGED' ? '案件' : 'お客様'
    const changed = `CRM で${what}が変わりました。`
    if (row.via === 'HAND') return { text: `${changed}届け先はそのままです。`, action: 'このままでよい' }
    const next = followed(row, customerProject)?.project.name
    return { text: `${changed}${chat ? `前の${what}の発言も入っています。` : ''}`, action: next ? `${next}に入れる` : `今の${what}に従う` }
  }
  return row.removedInProject ? { text: 'プロジェクトで消された会議です。', action: 'もう一度入れる' } : null
}

function ThreadRow({ row, group, customer, shared }: { row: CrmInboxRow; group: CrmTreeGroup; customer: CrmTreeCustomer; shared: Shared }) {
  const { projects, busy, actions } = shared
  const title = threadTitle(row)
  const item = itemOf(row)
  const Icon = row.kind === 'CHAT' ? MessageSquareText : CalendarDays
  const ignored = row.state === 'IGNORED'
  const byHand = row.via === 'HAND'
  const note = noteOf(row, customer.project)
  const follow = followed(row, customer.project)
  const others = [...row.deals.filter((deal) => deal.id !== group.deal?.id).map((deal) => `${deal.name} #${deal.externalId}`), ...row.dealNames]
  const release = follow ? `選択を外して${FOLLOWS[follow.via]}` : '選択を外す'
  return (
    <Row
      item={item}
      label={title}
      depth={2}
      shared={shared}
      picker={!ignored && (
        <>
          <ProjectPicker
            label={`${title}の届け先`}
            row={row}
            customerProject={customer.project}
            projects={projects}
            disabled={busy}
            onPick={(projectId) => actions.move([item], projectId)}
          />
          {byHand && (
            <p className="mt-0.5 text-xs text-gray-600">
              <span>個別に選択</span>
              <button type="button" disabled={busy} aria-label={`「${title}」の${release}`} onClick={() => actions.move([item], null)} className={cn(LINK, 'ml-2')}>
                {release}
              </button>
            </p>
          )}
        </>
      )}
      note={note && (
        <p className="text-xs text-amber-800">
          {note.text}
          {note.action && (
            <button type="button" disabled={busy} onClick={() => actions.move([item], byHand ? (row.project?.id ?? null) : null)} className={cn(LINK, 'ml-2')}>
              {note.action}
            </button>
          )}
        </p>
      )}
    >
      <button
        type="button"
        onClick={() => actions.open(row)}
        aria-label={`${title}の中身を見る`}
        className="flex max-w-full items-start gap-1.5 rounded text-left text-sm text-gray-900 hover:text-blue-700"
      >
        <Icon className="mt-0.5 h-4 w-4 shrink-0 text-gray-500" aria-hidden="true" />
        <span className="min-w-0 break-words">{title}</span>
      </button>
      <p className="mt-0.5 flex flex-wrap gap-x-3 text-xs text-gray-500">
        <span>{row.kind === 'CHAT' ? `${platformLabel(row.platform)}・${row.count}件` : '会議'}</span>
        <span>{shortDate(row.lastAt)}</span>
        {others.length > 0 && <span>{group.deal ? 'ほかの案件' : '案件'}：{others.join('、')}</span>}
        <button
          type="button"
          disabled={busy}
          aria-label={ignored ? `「${title}」を取り込みに戻す` : `「${title}」を取り込まない`}
          onClick={() => actions.ignore([row], !ignored)}
          className={cn(LINK, !ignored && 'text-gray-600')}
        >
          {ignored ? '取り込みに戻す' : '取り込まない'}
        </button>
      </p>
    </Row>
  )
}

/** 開いた案件の中身。読み直しても、読んだところまで出す。 */
function GroupRows({
  orgId, query, version, group, customer, shared,
}: {
  orgId: string
  query: CrmGroupQuery
  version: number
  group: CrmTreeGroup
  customer: CrmTreeCustomer
  shared: Shared
}) {
  const [page, setPage] = useState<Pick<CrmInboxPage, 'threads' | 'total'> | null>(null)
  const [upTo, setUpTo] = useState(PAGE)
  const [failed, setFailed] = useState(false)
  const { state, q, companyId, dealId } = query

  useEffect(() => {
    let live = true
    const read = async () => {
      const threads: CrmInboxRow[] = []
      for (let total = Infinity; threads.length < Math.min(upTo, total);) {
        const next = await crmInboxApi.list(orgId, { state, q, companyId, dealId }, threads.length, PAGE)
        if (!live) return
        threads.push(...next.threads)
        total = next.threads.length > 0 ? next.total : threads.length
        if (threads.length >= Math.min(upTo, total)) setPage({ threads, total })
      }
    }
    setFailed(false)
    read().catch(() => live && setFailed(true))
    return () => {
      live = false
    }
  }, [orgId, state, q, companyId, dealId, version, upTo])

  if (failed) return <p role="alert" className="px-12 py-2 text-sm text-red-700">読み込めませんでした。もう一度開いてください。</p>
  if (!page) return <Loader2 className="mx-auto my-3 h-5 w-5 animate-spin text-blue-600" aria-label="読み込み中" />

  const items = page.threads.map(itemOf)
  const isIn = (list: CrmItem[]) => (item: CrmItem) => list.some((other) => sameItem(other, item))
  const all = items.every(isIn(shared.selected))
  const others = shared.selected.filter((item) => !isIn(items)(item))
  return (
    <div className="divide-y divide-gray-100 border-t border-gray-100">
      {items.length > 1 && (
        <label className="flex w-fit items-center gap-2 py-1.5 pl-6 text-xs text-gray-600 lg:pl-[4.5rem]">
          <input
            type="checkbox"
            className="h-4 w-4"
            aria-label={`${group.deal ? 'この案件' : '案件なし'}の${items.length}件をすべて選ぶ`}
            checked={all}
            onChange={() => shared.onSelect(all ? others : [...others, ...items])}
          />
          すべて選ぶ
        </label>
      )}
      {page.threads.map((row) => <ThreadRow key={row.id} row={row} group={group} customer={customer} shared={shared} />)}
      {page.total > items.length && (
        <div className="py-2 text-center">
          <Button variant="outline" size="sm" onClick={() => setUpTo(items.length + PAGE)}>さらに読み込む（残り{page.total - items.length}件）</Button>
        </div>
      )}
    </div>
  )
}

function Counts({ count, unassigned, lastAt }: Pick<CrmTreeGroup, 'count' | 'unassigned' | 'lastAt'>) {
  return (
    <span className="flex flex-wrap gap-x-3 text-xs font-normal text-gray-500">
      <span>{count}件</span>
      {unassigned > 0 && <span className="text-amber-800">未割り当て{unassigned}</span>}
      {lastAt && <span>{shortDate(lastAt)}</span>}
    </span>
  )
}

export function SortTree({
  orgId, customers, state, q, version, ...shared
}: {
  orgId: string
  customers: CrmTreeCustomer[]
  state: CrmInboxState
  q: string
  /** 変わったら、開いている中身を読み直す。 */
  version: number
} & Shared) {
  const { projects, busy, actions } = shared
  const [toggled, setToggled] = useState<Record<string, boolean>>({})
  const search = useRef(q)
  const found = customers.reduce((sum, customer) => sum + customer.groups.length, 0)
  const openAtFirst = q.trim() !== '' && found <= OPEN_AT_ONCE
  useEffect(() => {
    if (search.current !== q) setToggled({})
    search.current = q
  }, [q])

  return (
    <div className="overflow-hidden rounded-lg border border-gray-200 bg-white">
      {customers.map((customer) => {
        const self: CrmItem = { kind: 'customer', id: customer.id, name: customer.name, project: customer.project }
        return (
          <section key={customer.id} aria-label={customer.name} className="divide-y divide-gray-100 border-b border-gray-200 last:border-b-0">
            <Row
              item={self}
              depth={0}
              shared={shared}
              picker={(
                <PickField
                  label={`お客様「${customer.name}」の既定`}
                  options={projects}
                  value={customer.project?.id ?? ''}
                  emptyLabel="既定なし"
                  disabled={busy}
                  onChange={(value) => actions.move([self], value || null)}
                />
              )}
            >
              <h2 className="break-words text-sm font-semibold text-gray-900">{customer.name}</h2>
              <Counts {...customer} />
            </Row>
            {customer.groups.map((group) => {
              const { deal } = group
              const key = `${customer.id}/${deal?.id ?? ''}`
              const open = toggled[key] ?? openAtFirst
              const Chevron = open ? ChevronDown : ChevronRight
              return (
                <div key={key}>
                  <Row
                    item={deal && { kind: 'deal', ...deal }}
                    label={deal ? dealLabel(deal) : undefined}
                    depth={1}
                    shared={shared}
                    picker={deal && (
                      <PickField
                        label={`${dealLabel(deal)} のプロジェクト`}
                        options={projects}
                        value={deal.project?.id ?? ''}
                        emptyLabel={customer.project ? `${FOLLOWS.CUSTOMER}（${customer.project.name}）` : '未割り当て'}
                        disabled={busy}
                        onChange={(value) => actions.move([{ kind: 'deal', ...deal }], value || null)}
                      />
                    )}
                  >
                    <button
                      type="button"
                      aria-expanded={open}
                      aria-label={`${deal ? `${deal.name} #${deal.externalId}` : '案件なし'}（${group.count}件${group.unassigned > 0 ? `、未割り当て${group.unassigned}件` : ''}）`}
                      onClick={() => setToggled((last) => ({ ...last, [key]: !open }))}
                      className="flex w-full items-start gap-1 rounded text-left hover:text-blue-700"
                    >
                      <Chevron className="mt-1 h-4 w-4 shrink-0 text-gray-500" aria-hidden="true" />
                      <span className="min-w-0">
                        <span className={cn('break-words text-sm', deal ? 'font-medium text-gray-900' : 'text-gray-600')}>{deal?.name ?? '案件なし'}</span>
                        {deal && <span className="ml-1.5 text-xs text-gray-500">#{deal.externalId}</span>}
                        <Counts {...group} />
                      </span>
                    </button>
                  </Row>
                  {open && (
                    <GroupRows
                      orgId={orgId}
                      query={{ state, q, companyId: customer.id, dealId: deal?.id ?? null }}
                      version={version}
                      group={group}
                      customer={customer}
                      shared={shared}
                    />
                  )}
                </div>
              )
            })}
          </section>
        )
      })}
    </div>
  )
}
