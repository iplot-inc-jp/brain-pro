import { api } from './api'

const API_URL = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:5021'

export interface CrmConnectionStatus {
  connected: boolean
  active: boolean
  lastReceivedAt: string | null
  /** 最後に受け取れなかった理由。次に届いたら消える */
  lastError: string | null
  createdAt: string | null
}

/** 作ったとき・作り直したときにだけ返る */
export interface IssuedCrmConnection extends CrmConnectionStatus {
  receiverUrl: string
  secret: string
}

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

export interface CrmInboxRow {
  id: string
  companyId: string
  kind: 'CHAT' | 'MEETING'
  platform: string | null
  title: string | null
  lastAt: string
  count: number
  state: 'UNASSIGNED' | 'ASSIGNED' | 'IGNORED'
  project: NamedProject | null
  /** true = 人が選んだ / false = お客様の既定に従っている */
  byHand: boolean
  unfinished: boolean
  /** CRM でお客様が付け替えられ、人が確かめる必要がある */
  customerChanged: boolean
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
  deals: string[]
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

export const crmInboxApi = {
  status: (orgId: string) => api<CrmConnectionStatus>(connection(orgId)),
  create: (orgId: string) => send<IssuedCrmConnection>('POST', connection(orgId)),
  rotate: (orgId: string) => send<IssuedCrmConnection>('POST', `${connection(orgId)}/rotate`),
  setActive: (orgId: string, active: boolean) => send<CrmConnectionStatus>('PATCH', connection(orgId), { active }),
  remove: (orgId: string) => send<void>('DELETE', connection(orgId)),

  projects: (orgId: string) => api<NamedProject[]>(`/organizations/${orgId}/projects`),
  list: (orgId: string, query: { state: CrmInboxState; q: string; offset: number; limit: number }) => {
    const params = new URLSearchParams({ state: query.state, offset: String(query.offset), limit: String(query.limit) })
    if (query.q.trim()) params.set('q', query.q.trim())
    return api<CrmInboxPage>(`${inbox(orgId)}?${params}`)
  },
  preview: (orgId: string, threadId: string) => api<CrmThreadPreview>(`${inbox(orgId)}/threads/${threadId}`),
  assign: (orgId: string, threadIds: string[], projectId: string | null) =>
    send<CrmAssignResult>('POST', `${inbox(orgId)}/assign`, { threadIds, projectId }),
  ignore: (orgId: string, threadIds: string[], ignored: boolean) =>
    send<CrmAssignResult>('POST', `${inbox(orgId)}/ignore`, { threadIds, ignored }),
  setDefault: (orgId: string, companyId: string, projectId: string | null) =>
    send<CrmAssignResult>('PUT', `${inbox(orgId)}/companies/${companyId}`, { projectId }),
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
