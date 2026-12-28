'use client'

import { useEffect, useMemo, useState } from 'react'
import { Loader2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { MarkdownView } from '@/components/markdown/markdown-view'
import { parseMarkdown } from '@/lib/markdown-document'

/** 文書の全文、または1つの章を Markdown のまま直す。 */
export function DocumentEditor({
  title,
  initialText,
  note,
  onSave,
  onCancel,
}: {
  title: string
  initialText: string
  note?: string
  /** 失敗したら例外を投げる。入力した内容は残る */
  onSave: (text: string) => Promise<void>
  onCancel: () => void
}) {
  const [text, setText] = useState(initialText)
  const [preview, setPreview] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const dirty = text !== initialText
  const parsed = useMemo(() => (preview ? parseMarkdown(text) : null), [preview, text])

  useEffect(() => {
    if (!dirty) return
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault()
      e.returnValue = ''
    }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [dirty])

  const save = async () => {
    setSaving(true)
    setError(null)
    try {
      await onSave(text)
    } catch (e) {
      setError(e instanceof Error ? e.message : '保存できませんでした')
      setSaving(false)
    }
  }

  return (
    <div className="space-y-3 rounded-lg border border-blue-200 bg-white p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="min-w-0 text-sm font-semibold">{title}</h2>
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="outline" size="sm" onClick={() => setPreview((p) => !p)}>
            {preview ? '編集画面に戻る' : 'プレビュー'}
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={saving}
            onClick={() => {
              if (!dirty || confirm('編集内容を破棄しますか？')) onCancel()
            }}
          >
            キャンセル
          </Button>
          <Button type="button" size="sm" onClick={() => void save()} disabled={saving || !dirty}>
            {saving && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />}
            保存
          </Button>
        </div>
      </div>
      {note && <p className="text-xs text-amber-700">{note}</p>}
      {error && <p role="alert" className="rounded border border-red-200 bg-red-50 p-2 text-sm text-red-700">{error}</p>}
      {parsed ? (
        <div className="min-h-[50vh] rounded border border-gray-200 p-4">
          <MarkdownView sections={parsed.sections} />
        </div>
      ) : (
        <textarea
          value={text}
          onChange={(e) => setText(e.target.value)}
          aria-label="本文（Markdown）"
          spellCheck={false}
          autoFocus
          className="block h-[70vh] w-full resize-y rounded border border-gray-300 p-3 font-mono text-[13px] leading-6 focus:border-primary focus:outline-none focus:ring-1 focus:ring-primary"
        />
      )}
      <p className="text-xs text-gray-500">
        「#」で見出し、「-」で箇条書き、「|」で表になります。
      </p>
    </div>
  )
}
