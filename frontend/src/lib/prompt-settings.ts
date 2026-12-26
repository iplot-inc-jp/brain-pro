const API_URL = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:5021'

export interface PromptVariable {
  name: string
  description: string
}

export interface PromptUsage {
  calls: number
  costUsd: number
}

/** AI を使う機能（backend の prompt-registry.ts が正本）。 */
export interface PromptInfo {
  key: string
  label: string
  description: string
  category: string
  variables: PromptVariable[]
  /** この AI を使う画面。path は /dashboard/projects/<id>/ の下 */
  usedIn: Array<{ label: string; path: string }>
}

export interface PromptSummary extends PromptInfo {
  model: string
  version: number | null
  updatedAt: string | null
  updatedBy: string | null
  /** プロジェクト: 標準とちがう設定か。会社: はじめの設定とちがうか */
  customized: boolean
  /** プロジェクトの一覧だけ。version が null なら、会社では決めていない（はじめの設定） */
  standard?: { model: string; version: number | null }
  /** 直近30日。一覧で使用量を頼んだときだけ */
  usage?: PromptUsage
  /** 会社の一覧だけ。標準とちがう設定にしているプロジェクト */
  customProjects?: Array<{ id: string; name: string }>
}

export interface PromptListResponse {
  prompts: PromptSummary[]
  allowedModels: string[]
}

export interface PromptVersion {
  id: string | null
  key: string
  version: number
  model: string
  systemPrompt: string
  isActive: boolean
  note?: string | null
  createdBy?: { id: string; name: string; email: string } | null
  createdAt: string | null
  usage?: PromptUsage
}

export interface PromptSettingsResponse {
  definition: PromptInfo
  active: PromptVersion
  /** プロジェクトだけ */
  customized?: boolean
  history: PromptVersion[]
  /** 「標準に戻す」「はじめの設定に戻す」で戻る内容 */
  defaults: { model: string; systemPrompt: string; version?: number | null }
  allowedModels: string[]
  maxLength: number
}

/** 省略した項目は現在の値のまま新しい版になる。 */
export interface UpdatePromptSettingsInput {
  model?: string
  systemPrompt?: string
  note?: string
}

/** プロジェクトの設定か、会社の標準か。 */
export type PromptOwner = { projectId: string } | { organizationId: string }

async function request<T>(method: string, path: string, fallback: string, body?: unknown): Promise<T> {
  const token = typeof localStorage !== 'undefined' ? localStorage.getItem('accessToken') : null
  const response = await fetch(`${API_URL}/api/${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token && { Authorization: `Bearer ${token}` }) },
    ...(body !== undefined && { body: JSON.stringify(body) }),
  })
  if (response.ok) return response.json() as Promise<T>
  const message = (await response.json().catch(() => null))?.message
  throw new Error((Array.isArray(message) ? message.join(' / ') : message) || fallback)
}

export function promptApi(owner: PromptOwner) {
  const base = 'projectId' in owner ? `projects/${owner.projectId}/prompts` : `organizations/${owner.organizationId}/prompts`
  return {
    list: (withUsage = false) =>
      request<PromptListResponse>('GET', `${base}${withUsage ? '?usage=1' : ''}`, 'AI の一覧を取得できませんでした'),
    get: (key: string) => request<PromptSettingsResponse>('GET', `${base}/${key}`, 'AI の設定を取得できませんでした'),
    update: (key: string, input: UpdatePromptSettingsInput) =>
      request<PromptVersion>('PUT', `${base}/${key}`, 'AI の設定を保存できませんでした', input),
    reset: (key: string) => request<PromptVersion>('POST', `${base}/${key}/reset`, '標準に戻せませんでした'),
  }
}
