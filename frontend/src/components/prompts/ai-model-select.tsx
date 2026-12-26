'use client'

import Link from 'next/link'
import { useParams } from 'next/navigation'
import { useEffect, useState } from 'react'
import { useReadOnly } from '@/components/read-only-context'
import { HelpTooltip } from '@/components/ui/help-tooltip'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { aiModelLabel, selectableModels } from '@/lib/ai-models'
import { promptApi } from '@/lib/prompt-settings'

interface AiModelSelectProps {
  /** プロンプト定義のキー（backend の prompt-registry.ts と一致） */
  promptKey: string
  /** 見出し。1画面に複数並べるときだけ変える */
  label?: string
  disabled?: boolean
  className?: string
}

/**
 * AI機能の画面に置く「使うモデル」の選択。
 * プロンプト設定と同じ値（プロジェクト共通）をその場で読み書きする。
 */
export function AiModelSelect({
  promptKey,
  label = '使うAIモデル',
  disabled = false,
  className = '',
}: AiModelSelectProps) {
  const { projectId } = useParams<{ projectId: string }>()
  const { canEdit } = useReadOnly()
  const [models, setModels] = useState<Record<string, string>>({})
  const [version, setVersion] = useState<number | null>(null)
  const [allowed, setAllowed] = useState<string[]>([])
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    promptApi({ projectId }).list()
      .then((listing) => {
        if (cancelled) return
        setModels(Object.fromEntries(listing.prompts.map((p) => [p.key, p.model])))
        setVersion(listing.prompts.find((p) => p.key === promptKey)?.version ?? null)
        setAllowed(listing.allowedModels)
        setError(null)
      })
      .catch((cause: unknown) => {
        if (!cancelled) {
          setError(cause instanceof Error ? cause.message : 'モデル設定を取得できませんでした')
        }
      })
    return () => {
      cancelled = true
    }
  }, [projectId, promptKey])

  const current = models[promptKey] ?? ''

  const change = async (model: string) => {
    if (!model || model === current) return
    setModels((previous) => ({ ...previous, [promptKey]: model }))
    setSaving(true)
    setError(null)
    try {
      setVersion((await promptApi({ projectId }).update(promptKey, { model })).version)
    } catch (cause) {
      setModels((previous) => ({ ...previous, [promptKey]: current }))
      setError(cause instanceof Error ? cause.message : 'モデルを変更できませんでした')
    } finally {
      setSaving(false)
    }
  }

  const id = `ai-model-${promptKey}`
  return (
    <div className={`space-y-1 ${className}`}>
      <div className="flex flex-wrap items-center gap-2">
        <label htmlFor={id} className="flex items-center gap-1 text-xs font-medium text-gray-600">
          {label}
          <HelpTooltip text="変えると、このプロジェクトだけの設定になり、次の実行から全員に反映されます。変えていなければ、会社の標準で動きます。金額は100万トークンあたりの概算（入力 / 出力）です。" />
        </label>
        <Select
          value={current}
          onValueChange={(model) => void change(model)}
          disabled={disabled || saving || !canEdit || !current}
        >
          <SelectTrigger id={id} className="h-8 w-auto min-w-[15rem] bg-white text-xs">
            <SelectValue placeholder={error ? '取得できませんでした' : '読み込み中…'} />
          </SelectTrigger>
          <SelectContent>
            {selectableModels(allowed, current).map((model) => (
              <SelectItem key={model} value={model} className="text-xs">
                {aiModelLabel(model)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Link
          href={`/dashboard/projects/${projectId}/rag/settings?key=${promptKey}`}
          className="text-xs text-blue-600 hover:underline"
        >
          プロンプトを編集{version ? `（v${version}）` : ''}
        </Link>
      </div>
      {error ? <p className="text-xs text-red-600">{error}</p> : null}
    </div>
  )
}
