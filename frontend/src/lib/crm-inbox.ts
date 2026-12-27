import { api } from './api'

const API_URL = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:5021'

export interface CrmConnectionStatus {
  connected: boolean
  active: boolean
  lastReceivedAt: string | null
  /** 最後に受け取れなかった理由。次に届いたら消える */
  lastError: string | null
  createdAt: string | null
  /** CRM を読む鍵。入れていなければ null。鍵そのものは返らない */
  api: { url: string; error: string | null } | null
}

/** CRM に貼る2つ */
export interface CrmConnectionKeys {
  receiverUrl: string
  secret: string
}
export type IssuedCrmConnection = CrmConnectionStatus & CrmConnectionKeys

export type CrmInboxState = 'unassigned' | 'all' | 'ignored'

export interface NamedProject {
  id: string
  name: string
}

export interface CrmCompany {
  id: string
  name: string
  /** このお客様の既定のプロジェクト */
  project: NamedProject | null
}

/** CRM の案件。名前は変わったり重なったりするので、externalId（CRM の ID）で見分ける */
export interface CrmDeal {
  id: string
  externalId: string
  name: string
  project: NamedProject | null
}

/** 何によって決まった届け先か: 人が選んだ / 案件のプロジェクト / お客様の既定 */
export type CrmVia = 'HAND' | 'DEAL' | 'CUSTOMER'
/** 人に見てもらう理由: CRM でお客様が変わった / 案件が変わった / 案件ごとにプロジェクトが違う */
export type CrmAttention = 'CUSTOMER_CHANGED' | 'DEAL_CHANGED' | 'DEALS_DISAGREE'

export interface CrmInboxRow {
  id: string
  companyId: string
  kind: 'CHAT' | 'MEETING'
  platform: string | null
  title: string | null
  lastAt: string
  count: number
  deals: CrmDeal[]
  /** 案件の ID を受け取る前に届いたものの、案件の名前 */
  dealNames: string[]
  state: 'UNASSIGNED' | 'ASSIGNED' | 'IGNORED'
  project: NamedProject | null
  via: CrmVia | null
  attention: CrmAttention | null
  unfinished: boolean
  /** 会議が、プロジェクト側で消されている */
  removedInProject: boolean
}

export interface CrmInboxPage {
  connected: boolean
  threads: CrmInboxRow[]
  companies: CrmCompany[]
  total: number
  unassigned: number
  unfinished: number
}

interface CrmGroupStats {
  count: number
  unassigned: number
  lastAt: string | null
}

export interface CrmTreeGroup extends CrmGroupStats {
  /** null = 案件なし */
  deal: CrmDeal | null
}

export interface CrmTreeCustomer extends CrmCompany, CrmGroupStats {
  groups: CrmTreeGroup[]
}

/** プロジェクト1つに、何が入ってくるか */
export interface CrmDestination {
  projectId: string
  customers: Array<{ id: string; name: string }>
  deals: Array<{ id: string; externalId: string; name: string; customer: string }>
  /** 個別に選んだ部屋・会議の件数 */
  byHand: number
}

export interface CrmInboxTree {
  connected: boolean
  customers: CrmTreeCustomer[]
  destinations: CrmDestination[]
  total: number
  unassigned: number
  unfinished: number
}

export interface CrmMessage {
  id: string
  author: string | null
  text: string | null
  sentAt: string
  media: Array<{ name?: string; url?: string }>
}

export interface CrmMinutes {
  title?: string | null
  startedAt?: string | null
  endedAt?: string | null
  attendees?: string[] | null
  minutes?: string | null
  decisions?: string | null
  nextActions?: string | null
  url?: string | null
  seriesName?: string | null
}

export interface CrmThreadPreview extends CrmInboxRow {
  company: CrmCompany
  messages: CrmMessage[] | null
  meeting: CrmMinutes | null
}

export type KeptReason = 'documents' | 'decisions' | 'inquiries' | 'series' | 'edited'

/** 割り当て先を変えたとき、元のプロジェクトにも残した会議 */
export interface KeptMeeting {
  threadId: string
  title: string
  project: NamedProject
  reasons: KeptReason[]
}

export interface CrmAssignResult {
  projectId: string | null
  changed: number
  /** 会社全体で、まだ写し終えていない件数 */
  unfinished: number
  failed: number
  kept: KeptMeeting[]
}

export const KEPT_REASONS: Record<KeptReason, string> = {
  documents: '資料が付いている',
  decisions: '決定の記録が付いている',
  inquiries: '確認事項が付いている',
  series: '会議体に入れてある',
  edited: '人が直した',
}

const send = <T>(method: string, path: string, body?: unknown) =>
  api<T>(path, { method, ...(body === undefined ? {} : { body: JSON.stringify(body) }) })
const connection = (orgId: string) => `/organizations/${orgId}/crm-connection`
const inbox = (orgId: string) => `/organizations/${orgId}/crm-inbox`

const paramsOf = (query: Record<string, string | number>) =>
  new URLSearchParams(Object.entries(query).map(([key, value]) => [key, String(value).trim()]).filter(([, value]) => value))

export interface CrmGroupQuery {
  state: CrmInboxState
  q: string
  companyId: string
  dealId: string | null
}

export const crmInboxApi = {
  status: (orgId: string) => api<CrmConnectionStatus>(connection(orgId)),
  create: (orgId: string) => send<IssuedCrmConnection>('POST', connection(orgId)),
  keys: (orgId: string) => api<CrmConnectionKeys>(`${connection(orgId)}/keys`),
  rotate: (orgId: string) => send<IssuedCrmConnection>('POST', `${connection(orgId)}/rotate`),
  setActive: (orgId: string, active: boolean) => send<CrmConnectionStatus>('PATCH', connection(orgId), { active }),
  remove: (orgId: string) => send<void>('DELETE', connection(orgId)),
  /** 使えることを確かめてから残る。 */
  saveApi: (orgId: string, body: { url: string; key: string }) => send<CrmConnectionStatus>('PUT', `${connection(orgId)}/api`, body),
  clearApi: (orgId: string) => send<CrmConnectionStatus>('DELETE', `${connection(orgId)}/api`),

  projects: (orgId: string) => api<NamedProject[]>(`/organizations/${orgId}/projects`),
  tree: (orgId: string, query: { state: CrmInboxState; q: string }) => api<CrmInboxTree>(`${inbox(orgId)}/tree?${paramsOf(query)}`),
  /** 1つの案件（dealId = null は「案件なし」）の部屋と会議。 */
  list: (orgId: string, query: CrmGroupQuery, offset: number, limit: number) =>
    api<CrmInboxPage>(`${inbox(orgId)}?${paramsOf({ ...query, dealId: query.dealId ?? 'none', offset, limit })}`),
  preview: (orgId: string, threadId: string) => api<CrmThreadPreview>(`${inbox(orgId)}/threads/${threadId}`),
  assign: (orgId: string, threadIds: string[], projectId: string | null, attention?: HeldFor) =>
    send<CrmAssignResult>('POST', `${inbox(orgId)}/assign`, { threadIds, projectId, attention }),
  ignore: (orgId: string, threadIds: string[], ignored: boolean) =>
    send<CrmAssignResult>('POST', `${inbox(orgId)}/ignore`, { threadIds, ignored }),
  setDefault: (orgId: string, companyId: string, projectId: string | null) =>
    send<CrmAssignResult>('PUT', `${inbox(orgId)}/companies/${companyId}`, { projectId }),
  setDeal: (orgId: string, dealId: string, projectId: string | null) =>
    send<CrmAssignResult>('PUT', `${inbox(orgId)}/deals/${dealId}`, { projectId }),
  resume: (orgId: string) => send<CrmAssignResult>('POST', `${inbox(orgId)}/resume`),
}

/** 中身が多いと1回では写し終わらない。残りが減っているあいだ、続きを呼ぶ。 */
export async function runToEnd(
  orgId: string,
  first: Promise<CrmAssignResult>,
  onLeft: (unfinished: number) => void = () => {},
): Promise<CrmAssignResult> {
  let result = await first
  while (result.unfinished > 0) {
    onLeft(result.unfinished)
    const next = await crmInboxApi.resume(orgId)
    const stuck = next.unfinished >= result.unfinished
    result = { ...result, unfinished: next.unfinished, failed: next.failed, kept: [...result.kept, ...next.kept] }
    if (stuck) break
  }
  return result
}

/** 届け先を決められるもの。お客様・案件は「これから届くものも」、部屋と会議は「それだけ」。 */
export type CrmItem =
  | ({ kind: 'customer' } & CrmCompany)
  | ({ kind: 'deal' } & CrmDeal)
  | { kind: 'thread'; id: string; row: CrmInboxRow }

type HeldFor = Exclude<CrmAttention, 'DEALS_DISAGREE'>
/** サーバーに頼む変更1つ。attention は、人が確かめるのを待つ状態に戻すとき（元に戻す）だけ付ける。 */
export type CrmChange =
  | { kind: 'customer'; id: string; projectId: string | null }
  | { kind: 'deal'; id: string; projectId: string | null }
  | { kind: 'threads'; ids: string[]; projectId: string | null; attention?: HeldFor }
  | { kind: 'ignore'; ids: string[]; ignored: boolean }

const MAX_THREADS = 200
/** 決める順。広いもの（お客様）から細かいものへ。戻すときは逆にたどる。 */
const ORDER = { customer: 0, deal: 1, threads: 2, ignore: 2 }

/** 部屋と会議は、同じ変更どうしをまとめる（1回に送れる件数で分ける）。 */
function changesOf(items: CrmItem[], sourceOf: (project: NamedProject | null) => string | null, threadOf: (row: CrmInboxRow) => CrmChange): CrmChange[] {
  const changes: CrmChange[] = []
  const groups = new Map<string, { change: CrmChange; ids: string[] }>()
  items.forEach((item) => {
    if (item.kind !== 'thread') return void changes.push({ kind: item.kind, id: item.id, projectId: sourceOf(item.project) })
    const change = threadOf(item.row)
    const key = JSON.stringify(change)
    const group = groups.get(key) ?? { change, ids: [] }
    group.ids.push(item.id)
    groups.set(key, group)
  })
  groups.forEach(({ change, ids }) => {
    for (let at = 0; at < ids.length; at += MAX_THREADS) changes.push({ ...change, ids: ids.slice(at, at + MAX_THREADS) } as CrmChange)
  })
  return changes
}

export const changesTo = (items: CrmItem[], projectId: string | null): CrmChange[] =>
  changesOf(items, () => projectId, () => ({ kind: 'threads', ids: [], projectId }))
    .sort((a, b) => ORDER[a.kind] - ORDER[b.kind])

/** changesTo で変える前の状態に戻す変更。 */
export const changesBack = (items: CrmItem[]): CrmChange[] =>
  changesOf(items, (project) => project?.id ?? null, (row) => {
    if (row.state === 'IGNORED') return { kind: 'ignore', ids: [], ignored: true }
    const projectId = row.via === 'HAND' ? (row.project?.id ?? null) : null
    const held = row.attention && row.attention !== 'DEALS_DISAGREE' ? { attention: row.attention } : {}
    return { kind: 'threads', ids: [], projectId, ...held }
  }).sort((a, b) => ORDER[b.kind] - ORDER[a.kind])

export async function applyChanges(orgId: string, changes: CrmChange[], onLeft?: (unfinished: number) => void): Promise<CrmAssignResult> {
  let total: CrmAssignResult = { projectId: null, changed: 0, unfinished: 0, failed: 0, kept: [] }
  for (const change of changes) {
    const first = change.kind === 'customer' ? crmInboxApi.setDefault(orgId, change.id, change.projectId)
      : change.kind === 'deal' ? crmInboxApi.setDeal(orgId, change.id, change.projectId)
        : change.kind === 'threads' ? crmInboxApi.assign(orgId, change.ids, change.projectId, change.attention)
          : crmInboxApi.ignore(orgId, change.ids, change.ignored)
    const result = await runToEnd(orgId, first, onLeft)
    total = { ...result, changed: total.changed + result.changed, kept: [...total.kept, ...result.kept] }
  }
  return total
}

/** 同じ名前の案件があるので、ID を添えて呼ぶ。 */
export const dealLabel = (deal: Pick<CrmDeal, 'name' | 'externalId'>) => `案件「${deal.name}」#${deal.externalId}`

/** 動かすものの呼び方。1つなら名前、いくつもあれば数。 */
export function describeItems(items: CrmItem[]): string {
  const [first] = items
  if (items.length === 1) {
    if (first.kind === 'thread') return `「${threadTitle(first.row)}」`
    return first.kind === 'deal' ? dealLabel(first) : `お客様「${first.name}」`
  }
  const count = (kind: CrmItem['kind']) => items.filter((item) => item.kind === kind).length
  return [['お客様', count('customer'), 'つ'], ['案件', count('deal'), 'つ'], ['部屋や会議', count('thread'), '件']]
    .filter(([, n]) => n)
    .map((part) => part.join(''))
    .join('・')
}

export const FOLLOWS = { DEAL: '案件に従う', CUSTOMER: 'お客様の既定に従う' }

/** 個別に選ばないときに従うもの。従うものがない・案件どうしで食い違うときは null。 */
export function followed(
  row: Pick<CrmInboxRow, 'deals'>,
  customerProject: NamedProject | null,
): { via: keyof typeof FOLLOWS; project: NamedProject } | null {
  const projects = row.deals.flatMap((deal) => deal.project ?? [])
  if (projects.some((project) => project.id !== projects[0].id)) return null
  if (projects.length > 0) return { via: 'DEAL', project: projects[0] }
  return customerProject && { via: 'CUSTOMER', project: customerProject }
}

/** サーバーに公開 URL の設定がないと、/api から始まるパスで返る。 */
export function fullReceiverUrl(url: string): string {
  return url.startsWith('/') ? `${API_URL.replace(/\/+$/, '')}${url}` : url
}

export function threadTitle(thread: Pick<CrmInboxRow, 'kind' | 'title'>): string {
  return thread.title ?? (thread.kind === 'CHAT' ? '名前のない部屋' : '題名のない会議')
}

/** 今年なら年を省いた日時。 */
export function shortDate(value: string, now = new Date()): string {
  const date = new Date(value)
  const year = date.getFullYear() === now.getFullYear() ? '' : `${date.getFullYear()}/`
  return `${year}${date.getMonth() + 1}/${date.getDate()} ${date.getHours()}:${String(date.getMinutes()).padStart(2, '0')}`
}
