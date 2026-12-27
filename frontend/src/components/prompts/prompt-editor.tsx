'use client'

import Link from 'next/link'
import { useCallback, useEffect, useState } from 'react'
import { ArrowLeft, Loader2, RotateCcw, Save } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { aiModelName, needsDataRetention } from '@/lib/ai-models'
import type { PromptSettingsResponse, PromptVersion } from '@/lib/prompt-settings'
import { cn } from '@/lib/utils'
import { ModelPicker } from './model-picker'
import { promptSettingsDirty, validatePromptSettingsDraft, type PromptSettingsDraft } from './prompt-settings-state'
import { ErrorLine, formatCost, formatDate, messageOf, SourceBadge, type PromptApi } from './shared'
import { VersionDiff } from './version-diff'

const draftOf = ({ model, systemPrompt }: PromptSettingsDraft): PromptSettingsDraft => ({ model, systemPrompt })

/** 1つの AI のモデルと指示を直し、版をくらべたり戻したりする。 */
export function PromptEditor({ api, promptKey, projectId, canEdit, onBack }: {
  api: PromptApi
  promptKey: string
  /** 会社の標準なら null */
  projectId: string | null
  canEdit: boolean
  onBack: () => void
}) {
  const [settings, setSettings] = useState<PromptSettingsResponse | null>(null)
  const [draft, setDraft] = useState<PromptSettingsDraft>({ model: '', systemPrompt: '' })
  const [note, setNote] = useState('')
  const [comparing, setComparing] = useState<PromptVersion | null>(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)

  const load = useCallback(async () => {
    try {
      const next = await api.get(promptKey)
      setSettings(next)
      setDraft(draftOf(next.active))
      setNote('')
      setComparing(null)
    } catch (cause) {
      setError(messageOf(cause))
    }
  }, [api, promptKey])
  useEffect(() => void load(), [load])

  const run = async (save: () => Promise<PromptVersion>, done: (version: number) => string) => {
    setSaving(true)
    setError(null)
    setNotice(null)
    try {
      const saved = await save()
      await load()
      setNotice(done(saved.version))
    } catch (cause) {
      setError(messageOf(cause))
    } finally {
      setSaving(false)
    }
  }

  const dirty = settings ? promptSettingsDirty(draftOf(settings.active), draft) : false
  const back = () => {
    if (dirty && !window.confirm('保存していない変更があります。破棄して一覧に戻りますか？')) return
    onBack()
  }
  const backButton = (
    <Button type="button" variant="ghost" size="sm" onClick={back} className="-ml-3 text-gray-600">
      <ArrowLeft className="mr-1.5 h-4 w-4" aria-hidden="true" />AI の一覧
    </Button>
  )
  if (!settings) {
    return (
      <div className="space-y-3">
        {backButton}
        {error ? <ErrorLine>{error}</ErrorLine> : <Loader2 className="mx-auto my-20 h-7 w-7 animate-spin text-gray-400" aria-label="読み込み中" />}
      </div>
    )
  }

  const { definition, active, history, defaults, allowedModels, maxLength } = settings
  const errors = validatePromptSettingsDraft(draft, allowedModels, maxLength, active.model)
  const customized = settings.customized ?? promptSettingsDirty(draftOf(defaults), draftOf(active))
  const restore = (version: PromptVersion) =>
    run(() => api.update(promptKey, { ...draftOf(version), note: `v${version.version} に戻した` }), (saved) => `v${version.version} の内容を、v${saved} として使い始めました。`)
  // 書きかけがあると、戻したときに消える
  const restoreBlocked = saving || dirty

  return (
    <div className="space-y-4">
      {backButton}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <h2 className="text-lg font-semibold text-gray-900">{definition.label}</h2>
        <SourceBadge customized={customized} companyVersion={defaults.version ?? null} company={!projectId} />
        <p className="w-full text-sm text-gray-600">
          {definition.description}
          {projectId && definition.usedIn.map((screen) => (
            <Link key={screen.path} href={`/dashboard/projects/${projectId}${screen.path && `/${screen.path}`}`} className="ml-2 text-blue-700 hover:underline">
              {screen.label}を開く
            </Link>
          ))}
        </p>
      </div>

      {error && <ErrorLine>{error}</ErrorLine>}
      {notice && <p role="status" className="rounded-md border border-green-200 bg-green-50 px-4 py-2.5 text-sm text-green-900">{notice}</p>}

      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_22rem]">
        <div className="space-y-5">
          {comparing && (
            <VersionDiff before={comparing} after={active} onClose={() => setComparing(null)}>
              {canEdit && (
                <Button type="button" size="sm" variant="outline" disabled={restoreBlocked} onClick={() => void restore(comparing)}>
                  <RotateCcw className="mr-1.5 h-4 w-4" aria-hidden="true" />v{comparing.version} に戻す
                </Button>
              )}
            </VersionDiff>
          )}

          <section aria-label="今の設定" className="space-y-5 rounded-lg border border-gray-200 bg-white p-5">
            <div className="space-y-1.5">
              <label htmlFor="prompt-model" className="text-sm font-medium text-gray-900">モデル</label>
              <ModelPicker
                id="prompt-model"
                label="モデル"
                value={draft.model}
                allowed={allowedModels}
                disabled={!canEdit || saving}
                className="max-w-xs bg-white"
                onChange={(model) => setDraft((current) => ({ ...current, model }))}
              />
              {errors.model && <p className="text-sm text-red-700">{errors.model}</p>}
              {needsDataRetention(draft.model) && (
                <p className="text-xs text-gray-600">このモデルは、Anthropic 側で30日間のデータ保持が必要です。保持ゼロの契約では使えません。</p>
              )}
            </div>

            <div className="space-y-1.5">
              <div className="flex items-end justify-between gap-3">
                <label htmlFor="prompt-body" className="text-sm font-medium text-gray-900">AI への指示</label>
                <span className={cn('text-xs tabular-nums text-gray-500', draft.systemPrompt.length > maxLength && 'text-red-700')}>
                  {draft.systemPrompt.length.toLocaleString()} / {maxLength.toLocaleString()}文字
                </span>
              </div>
              <Textarea
                id="prompt-body"
                value={draft.systemPrompt}
                onChange={(event) => setDraft((current) => ({ ...current, systemPrompt: event.target.value }))}
                disabled={!canEdit || saving}
                spellCheck={false}
                className="min-h-[60vh] resize-y bg-white text-sm leading-6"
              />
              {errors.systemPrompt && <p className="text-sm text-red-700">{errors.systemPrompt}</p>}
              {definition.variables.length > 0 && (
                <div className="text-xs leading-5 text-gray-600">
                  使うときに置き換わる言葉:
                  <ul>
                    {definition.variables.map((variable) => (
                      <li key={variable.name}><code className="rounded bg-gray-100 px-1">{`{{${variable.name}}}`}</code> {variable.description}</li>
                    ))}
                  </ul>
                </div>
              )}
            </div>

            {canEdit ? (
              <div className="sticky bottom-0 -mx-5 -mb-5 flex flex-wrap items-center gap-3 rounded-b-lg border-t border-gray-200 bg-white px-5 py-3">
                <Input
                  aria-label="変えた理由"
                  placeholder="変えた理由（任意。履歴に残ります）"
                  value={note}
                  maxLength={200}
                  onChange={(event) => setNote(event.target.value)}
                  disabled={saving}
                  className="min-w-[14rem] flex-1 bg-white"
                />
                <Button
                  type="button"
                  disabled={!dirty || saving || Object.keys(errors).length > 0}
                  onClick={() => void run(
                    () => api.update(promptKey, { ...draft, ...(note.trim() && { note: note.trim() }) }),
                    (saved) => `v${saved} として保存しました。次の実行から使います。`,
                  )}
                >
                  {saving ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <Save className="mr-1.5 h-4 w-4" aria-hidden="true" />}
                  新しい版として保存
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  disabled={!customized || restoreBlocked}
                  onClick={() => void run(() => api.reset(promptKey), (saved) => `標準の内容を、v${saved} として使い始めました。`)}
                >
                  {defaults.version ? '会社の標準に戻す' : 'はじめの設定に戻す'}
                </Button>
              </div>
            ) : <p className="text-sm text-gray-600">見るだけの権限なので、変えられません。</p>}
          </section>
        </div>

        <aside className="xl:sticky xl:top-16 xl:max-h-[calc(100vh-6rem)] xl:self-start xl:overflow-y-auto">
          <h3 className="mb-2 text-sm font-semibold text-gray-900">変更の履歴</h3>
          {history.length === 0 && <p className="text-sm text-gray-600">まだ変えていません。</p>}
          <ol className="divide-y divide-gray-100 rounded-lg border border-gray-200 bg-white">
            {history.map((version) => (
              <li key={version.version} aria-label={`v${version.version}`} className={cn('space-y-1 px-4 py-3 text-sm', comparing?.version === version.version && 'bg-blue-50/60')}>
                <div className="flex items-center gap-2">
                  <strong className="text-gray-900">v{version.version}</strong>
                  <span className="text-gray-700">{aiModelName(version.model)}</span>
                  {version.isActive && <span className="ml-auto rounded bg-green-50 px-1.5 py-0.5 text-xs font-medium text-green-800">使用中</span>}
                </div>
                {version.note && <p className="text-gray-800">{version.note}</p>}
                <p className="text-xs text-gray-600">
                  {[version.createdAt && formatDate(version.createdAt), version.createdBy?.name || version.createdBy?.email].filter(Boolean).join(' ')}
                  {version.usage && <span className="block tabular-nums">{version.usage.calls.toLocaleString()}回使用・{formatCost(version.usage)}</span>}
                </p>
                {!version.isActive && (
                  <button type="button" onClick={() => setComparing(version)} className="text-xs text-blue-700 hover:underline">今の版とくらべる</button>
                )}
              </li>
            ))}
          </ol>
        </aside>
      </div>
    </div>
  )
}
