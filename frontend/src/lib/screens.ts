// 画面一覧・画面ごとの仕様の API クライアントと、表示の決まり。

import type { Confidence, RecordSource } from './provenance'
import { responseMessage } from './response-message'

const API_URL = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:5021'

export const SCREEN_STATUSES = ['PLANNED', 'DESIGNED', 'BUILT'] as const
export type ScreenStatus = (typeof SCREEN_STATUSES)[number]

export const SCREEN_STATUS_LABEL: Record<ScreenStatus, string> = {
  PLANNED: '予定',
  DESIGNED: '設計済み',
  BUILT: '実装済み',
}

export const SCREEN_STATUS_CLASS: Record<ScreenStatus, string> = {
  PLANNED: 'bg-gray-100 text-gray-600',
  DESIGNED: 'bg-blue-100 text-blue-700',
  BUILT: 'bg-emerald-100 text-emerald-700',
}

export interface ScreenItem {
  name: string
  type: string
  required: boolean
  description: string
}

export interface ScreenAction {
  name: string
  description: string
}

export interface ScreenImage {
  id: string
  projectId: string
  screenId: string
  filename: string
  caption: string | null
  mimeType: string
  size: number
  order: number
  /** そのまま表示できる URL。null なら /screen-images/:id/file から読む */
  url: string | null
  createdAt: string
}

export interface ScreenSpec {
  id: string
  projectId: string
  code: string
  name: string
  path: string | null
  purpose: string | null
  status: ScreenStatus
  roleNames: string[]
  items: ScreenItem[]
  actions: ScreenAction[]
  rules: string[]
  openQuestions: string[]
  requirementCodes: string[]
  flowNames: string[]
  tableNames: string[]
  images: ScreenImage[]
  externalRef: string | null
  source: RecordSource | null
  confidence: Confidence | null
  order: number
  createdAt: string
  updatedAt: string
}

export type ScreenPatch = Partial<
  Omit<ScreenSpec, 'id' | 'projectId' | 'images' | 'createdAt' | 'updatedAt'>
>

/** 画面から名前（番号）で結べる相手。 */
export interface ScreenLinkOption {
  id: string
  name: string
  label?: string
}

export interface ScreenLinkOptions {
  roles: ScreenLinkOption[]
  requirements: ScreenLinkOption[]
  flows: ScreenLinkOption[]
  tables: ScreenLinkOption[]
}

export const EMPTY_LINK_OPTIONS: ScreenLinkOptions = { roles: [], requirements: [], flows: [], tables: [] }

export interface ScreenFilter {
  query: string
  status: ScreenStatus | ''
  role: string
}

/** 一覧の絞り込み。文字は、画面 ID・名前・目的・項目などをまとめて探す。 */
export function filterScreens(screens: ScreenSpec[], { query, status, role }: ScreenFilter): ScreenSpec[] {
  const words = query.normalize('NFKC').toLowerCase().split(/\s+/).filter(Boolean)
  return screens.filter((s) => {
    if (status && s.status !== status) return false
    if (role && !s.roleNames.includes(role)) return false
    if (words.length === 0) return true
    const text = [
      s.code, s.name, s.path, s.purpose, s.externalRef,
      ...s.roleNames, ...s.rules, ...s.openQuestions,
      ...s.requirementCodes, ...s.flowNames, ...s.tableNames,
      ...s.items.flatMap((i) => [i.name, i.description]),
      ...s.actions.flatMap((a) => [a.name, a.description]),
    ]
      .join('\n')
      .normalize('NFKC')
      .toLowerCase()
    return words.every((w) => text.includes(w))
  })
}

function authHeader(): Record<string, string> {
  const token = typeof window !== 'undefined' ? localStorage.getItem('accessToken') : null
  return token ? { Authorization: `Bearer ${token}` } : {}
}

async function send(path: string, fallback: string, init: RequestInit = {}): Promise<Response> {
  const headers = authHeader()
  if (typeof init.body === 'string') headers['Content-Type'] = 'application/json'
  const res = await fetch(`${API_URL}/api/${path}`, { ...init, headers })
  if (!res.ok) throw new Error(await responseMessage(res, fallback))
  return res
}

const json = (method: string, body: unknown): RequestInit => ({ method, body: JSON.stringify(body) })

export const screenApi = {
  async list(projectId: string): Promise<ScreenSpec[]> {
    return (await send(`projects/${projectId}/screens`, '画面の一覧を読み込めませんでした')).json()
  },
  async get(id: string): Promise<ScreenSpec> {
    return (await send(`screens/${id}`, '画面を読み込めませんでした')).json()
  },
  async linkOptions(projectId: string): Promise<ScreenLinkOptions> {
    return (await send(`projects/${projectId}/screens/link-options`, '関連する資料を読み込めませんでした')).json()
  },
  async create(projectId: string, input: ScreenPatch): Promise<ScreenSpec> {
    return (await send(`projects/${projectId}/screens`, '画面を追加できませんでした', json('POST', input))).json()
  },
  async update(id: string, patch: ScreenPatch): Promise<ScreenSpec> {
    return (await send(`screens/${id}`, '保存できませんでした', json('PATCH', patch))).json()
  },
  async remove(id: string): Promise<void> {
    await send(`screens/${id}`, '削除できませんでした', { method: 'DELETE' })
  },
  async uploadImage(projectId: string, screenId: string, file: File): Promise<ScreenImage> {
    const body = new FormData()
    body.append('screenId', screenId)
    body.append('file', file)
    return (
      await send(`projects/${projectId}/screen-images`, '画像を登録できませんでした', { method: 'POST', body })
    ).json()
  },
  async updateImage(id: string, patch: { caption?: string | null; order?: number }): Promise<ScreenImage> {
    return (await send(`screen-images/${id}`, '画像の説明を保存できませんでした', json('PATCH', patch))).json()
  },
  async removeImage(id: string): Promise<void> {
    await send(`screen-images/${id}`, '画像を削除できませんでした', { method: 'DELETE' })
  },
  async imageBlob(id: string): Promise<Blob> {
    return (await send(`screen-images/${id}/file`, '画像を読み込めませんでした')).blob()
  },
}

/** 全画面のビューアに渡す形。画面の URL でまとめる。 */
export const screenViewerImages = (screen: Pick<ScreenSpec, 'code' | 'name' | 'path' | 'images'>) =>
  screen.images.map((image) => ({
    id: image.id,
    url: image.url,
    title: `${screen.code} ${screen.name}${image.caption ? `（${image.caption}）` : ''}`,
    group: screen.path ?? undefined,
  }))

export const screenHref = (projectId: string, screenId: string) =>
  `/dashboard/projects/${projectId}/screens/${screenId}`
