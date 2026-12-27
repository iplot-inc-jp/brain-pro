/** プロジェクトの側から、CRM のお客様・案件を入れる。 */

import { api } from './api'
import type { KeptMeeting } from './crm-inbox'

export type CrmLinkKind = 'customer' | 'deal'
export const LINK_KINDS: Record<CrmLinkKind, string> = { customer: 'お客様', deal: '案件' }

export interface CrmProjectLink {
  kind: CrmLinkKind
  id: string
  /** CRM の ID。同じ名前の案件を見分ける */
  externalId: string
  name: string
  customer: string | null
  chats: number
  meetings: number
  lastAt: string | null
  url: string | null
}

export interface CrmProjectStatus {
  organizationId: string
  connected: boolean
  /** この人が入れたり外したりできない理由。null = できる */
  blocked: string | null
  admin: boolean
  links: CrmProjectLink[]
  byHand: number
  unfinished: number
}

export interface CrmCandidate {
  kind: CrmLinkKind
  externalId: string
  name: string
  sub: string | null
  customer: string | null
  place: 'here' | 'elsewhere' | null
  /** 別のプロジェクトの名前。見られないプロジェクトなら null */
  project: string | null
  locked: boolean
}

export interface CrmLinkResult {
  projectId: string
  id?: string
  changed: number
  unfinished: number
  kept: KeptMeeting[]
}

const base = (projectId: string) => `/projects/${projectId}/crm`
const post = <T>(path: string, body: unknown = {}) => api<T>(path, { method: 'POST', body: JSON.stringify(body) })

export const crmProjectApi = {
  status: (projectId: string) => api<CrmProjectStatus>(base(projectId)),
  candidates: (projectId: string, q: string) =>
    api<{ items: CrmCandidate[]; notice: string | null }>(`${base(projectId)}/candidates?${new URLSearchParams({ q: q.trim() })}`),
  link: (projectId: string, { kind, externalId, name }: Pick<CrmCandidate, 'kind' | 'externalId' | 'name'>) =>
    post<CrmLinkResult>(`${base(projectId)}/links`, { kind, externalId, name }),
  unlink: (projectId: string, { kind, id }: Pick<CrmProjectLink, 'kind' | 'id'>) =>
    api<CrmLinkResult>(`${base(projectId)}/links/${kind}/${id}`, { method: 'DELETE' }),
  past: (projectId: string, kind: CrmLinkKind, id: string) => post<{ queued: number }>(`${base(projectId)}/links/${kind}/${id}/past`),
  resume: (projectId: string) => post<CrmLinkResult>(`${base(projectId)}/resume`),
}

/** 中身が多いと1回では写し終わらない。残りが減っているあいだ、続きを呼ぶ。 */
export async function settleProject(projectId: string, first: Promise<CrmLinkResult>): Promise<CrmLinkResult> {
  let result = await first
  while (result.unfinished > 0) {
    const next = await crmProjectApi.resume(projectId)
    const stuck = next.unfinished >= result.unfinished
    result = { ...result, unfinished: next.unfinished, kept: [...result.kept, ...next.kept] }
    if (stuck) break
  }
  return result
}
