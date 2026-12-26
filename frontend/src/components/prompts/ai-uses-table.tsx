'use client'

import Link from 'next/link'
import { useCallback, useEffect, useState } from 'react'
import { Loader2 } from 'lucide-react'
import { ResizableTable } from '@/components/ui/resizable-table'
import type { PromptListResponse } from '@/lib/prompt-settings'
import { ModelPicker } from './model-picker'
import { ErrorLine, formatCost, formatDate, messageOf, SourceBadge, type PromptApi } from './shared'

const TH = 'whitespace-nowrap bg-gray-50 px-3 py-2 text-left text-xs font-semibold text-gray-600'
const TD = 'px-3 py-2 align-top'
const LINK = 'text-blue-700 hover:underline'

/** AI を使う機能の一覧。使う画面・モデル・版・使用量を1行で見せ、モデルはその場で変えられる。 */
export function AiUsesTable({ api, projectId, canEdit, onOpen }: {
  api: PromptApi
  /** 会社の標準なら null */
  projectId: string | null
  canEdit: boolean
  onOpen: (key: string) => void
}) {
  const [listing, setListing] = useState<PromptListResponse | null>(null)
  const [saving, setSaving] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async () => {
    try {
      setListing(await api.list(true))
      setError(null)
    } catch (cause) {
      setError(messageOf(cause))
    }
  }, [api])
  useEffect(() => void load(), [load])

  const changeModel = async (key: string, model: string) => {
    setSaving(key)
    try {
      await api.update(key, { model })
      await load()
    } catch (cause) {
      setError(messageOf(cause))
    } finally {
      setSaving(null)
    }
  }

  if (!listing) {
    return error ? <ErrorLine>{error}</ErrorLine> : <Loader2 className="mx-auto my-20 h-7 w-7 animate-spin text-gray-400" aria-label="読み込み中" />
  }
  return (
    <div className="space-y-3">
      {error && <ErrorLine>{error}</ErrorLine>}
      <div className="overflow-x-auto rounded-lg border border-gray-200 bg-white">
        <ResizableTable tableId={projectId ? 'ai-uses' : 'ai-standards'} className="w-full min-w-[1080px] border-collapse text-sm">
          <thead>
            <tr className="border-b border-gray-200">
              <th className={TH}>機能</th>
              <th className={TH}>使う画面</th>
              <th className={TH}>モデル</th>
              <th className={TH}>設定</th>
              <th className={TH}>版</th>
              <th className={TH}>直近30日</th>
              {!projectId && <th className={TH}>独自に変えているプロジェクト</th>}
            </tr>
          </thead>
          <tbody>
            {listing.prompts.map((prompt) => (
              <tr key={prompt.key} className="border-b border-gray-100 last:border-b-0 hover:bg-gray-50/60">
                <td className={TD}>
                  <button type="button" onClick={() => onOpen(prompt.key)} className={`text-left font-medium ${LINK}`}>
                    {prompt.label}
                  </button>
                  <div className="text-xs text-gray-500">{prompt.category}</div>
                </td>
                <td className={TD}>
                  <ul className="space-y-0.5">
                    {prompt.usedIn.map((screen) => (
                      <li key={screen.path}>
                        {projectId
                          ? <Link href={`/dashboard/projects/${projectId}${screen.path && `/${screen.path}`}`} className={LINK}>{screen.label}</Link>
                          : screen.label}
                      </li>
                    ))}
                  </ul>
                </td>
                <td className={TD}>
                  <ModelPicker
                    label={`${prompt.label}のモデル`}
                    value={prompt.model}
                    allowed={listing.allowedModels}
                    disabled={!canEdit || saving !== null}
                    className="h-8 w-full min-w-[8.5rem] bg-white text-sm"
                    onChange={(model) => void changeModel(prompt.key, model)}
                  />
                </td>
                <td className={TD}>
                  <SourceBadge customized={prompt.customized} companyVersion={prompt.standard?.version ?? null} company={!projectId} />
                </td>
                <td className={TD}>
                  {prompt.version && prompt.updatedAt ? (
                    <>
                      <span className="font-medium text-gray-900">v{prompt.version}</span>
                      <div className="text-xs text-gray-500">{[formatDate(prompt.updatedAt), prompt.updatedBy].filter(Boolean).join(' ')}</div>
                    </>
                  ) : <span className="text-gray-500">{projectId ? 'まだ使っていません' : '変更なし'}</span>}
                </td>
                <td className={`${TD} tabular-nums`}>
                  {prompt.usage?.calls ? (
                    <>
                      <div>{prompt.usage.calls.toLocaleString()}回</div>
                      <div className="text-xs text-gray-500">{formatCost(prompt.usage)}</div>
                    </>
                  ) : <span className="text-gray-500">0回</span>}
                </td>
                {!projectId && (
                  <td className={TD}>
                    <ul className="space-y-0.5">
                      {prompt.customProjects?.map((project) => (
                        <li key={project.id}>
                          <Link href={`/dashboard/projects/${project.id}/rag/settings?key=${prompt.key}`} className={LINK}>{project.name}</Link>
                        </li>
                      ))}
                    </ul>
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </ResizableTable>
      </div>
      <p className="text-xs text-gray-600">費用は、公開されている単価から出した概算（USD）です。</p>
    </div>
  )
}
