import { useEffect, useMemo, useRef } from 'react'
import { X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { aiModelName } from '@/lib/ai-models'
import { lineDiff } from '@/lib/line-diff'
import type { PromptVersion } from '@/lib/prompt-settings'
import { cn } from '@/lib/utils'

const MARK = { same: ' ', removed: '−', added: '＋' }

/** 前の版（赤）と今の版（緑）の違い。 */
export function VersionDiff({ before, after, onClose, children }: {
  before: PromptVersion
  after: PromptVersion
  onClose: () => void
  children?: React.ReactNode
}) {
  const lines = useMemo(() => lineDiff(before.systemPrompt, after.systemPrompt), [before, after])
  const ref = useRef<HTMLElement>(null)
  // スマホでは履歴が下にあるので、開いた違いまで画面を動かす
  useEffect(() => ref.current?.scrollIntoView?.({ block: 'nearest' }), [before])
  const title = `v${before.version} と今の版の違い`
  return (
    <section ref={ref} aria-label={title} className="scroll-mt-20 rounded-lg border border-gray-200 bg-white">
      <div className="flex flex-wrap items-center gap-2 border-b border-gray-200 px-4 py-2.5">
        <h3 className="text-sm font-semibold text-gray-900">{title}</h3>
        {before.model !== after.model && (
          <span className="text-sm text-gray-700">{aiModelName(before.model)} → {aiModelName(after.model)}</span>
        )}
        <div className="ml-auto flex items-center gap-1">
          {children}
          <Button type="button" size="sm" variant="ghost" onClick={onClose} aria-label="違いを閉じる"><X className="h-4 w-4" /></Button>
        </div>
      </div>
      {lines.every((line) => line.kind === 'same') ? (
        <p className="px-4 py-3 text-sm text-gray-600">AI への指示は同じです。</p>
      ) : (
        <div className="max-h-[50vh] overflow-auto py-2 text-sm leading-6">
          {lines.map((line, i) => (
            <div key={i} className={cn(
              'flex gap-2 px-4',
              line.kind === 'removed' && 'bg-red-50 text-red-900',
              line.kind === 'added' && 'bg-green-50 text-green-900',
            )}>
              <span aria-hidden="true" className="w-4 shrink-0 select-none text-center">{MARK[line.kind]}</span>
              <span className="min-w-0 whitespace-pre-wrap break-words">{line.text || ' '}</span>
            </div>
          ))}
        </div>
      )}
    </section>
  )
}
