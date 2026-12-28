'use client'

/**
 * 「編集」で開く設定の面。行・列・選択肢のような、ふだんは見なくてよい項目をここにまとめる。
 * 開いたときは全部の見出しが開いていて一度に見渡せ、要らない所だけ畳める。
 */

import * as React from 'react'
import { ArrowLeft, ArrowRight, ChevronDown, Trash2, X } from 'lucide-react'
import { cn } from '@/lib/utils'

export interface EditSection {
  key: string
  title: string
  count?: number
  /** 見出しの横に小さく出す説明。 */
  hint?: string
  content: React.ReactNode
}

const TEXT_BUTTON = 'rounded px-2 py-1 text-xs text-gray-600 hover:bg-gray-200 hover:text-gray-900'

export function EditPanel({
  label,
  sections,
  onClose,
  className,
}: {
  label: string
  sections: EditSection[]
  onClose: () => void
  className?: string
}) {
  const baseId = React.useId()
  const [closed, setClosed] = React.useState<ReadonlySet<string>>(() => new Set())
  const allClosed = sections.every((s) => closed.has(s.key))
  const toggle = (key: string) =>
    setClosed((prev) => {
      const next = new Set(prev)
      if (!next.delete(key)) next.add(key)
      return next
    })

  return (
    <section
      aria-label={label}
      className={cn('max-h-[60vh] shrink-0 overflow-y-auto border-b border-gray-300 bg-gray-50 print:hidden', className)}
    >
      <div className="sticky top-0 z-10 flex items-center gap-1 border-b border-gray-200 bg-gray-50 px-3 py-1">
        <h2 className="mr-auto text-xs font-semibold text-gray-700">{label}</h2>
        <button
          type="button"
          className={TEXT_BUTTON}
          onClick={() => setClosed(allClosed ? new Set() : new Set(sections.map((s) => s.key)))}
        >
          {allClosed ? 'すべて開く' : 'すべて折りたたむ'}
        </button>
        <button type="button" aria-label="設定を閉じる" title="設定を閉じる" className={TEXT_BUTTON} onClick={onClose}>
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>
      {sections.map((s) => {
        const open = !closed.has(s.key)
        return (
          <div key={s.key} className="border-b border-gray-200 last:border-b-0">
            <h3>
              <button
                type="button"
                aria-expanded={open}
                aria-controls={`${baseId}-${s.key}`}
                onClick={() => toggle(s.key)}
                className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm font-medium text-gray-900 hover:bg-gray-100"
              >
                <ChevronDown
                  aria-hidden="true"
                  className={cn('h-4 w-4 shrink-0 text-gray-500 transition-transform', !open && '-rotate-90')}
                />
                {s.title}
                {s.count !== undefined && <span className="text-xs font-normal text-gray-500">{s.count}件</span>}
                {s.hint && <span className="truncate text-xs font-normal text-gray-500">{s.hint}</span>}
              </button>
            </h3>
            {open && (
              <div id={`${baseId}-${s.key}`} className="px-3 pb-3 sm:pl-9">
                {s.content}
              </div>
            )}
          </div>
        )
      })}
    </section>
  )
}

/** 1行に1つ書かれた文字列を、空行を除いて分ける。 */
export function splitLines(text: string): string[] {
  return text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
}

const ICON_BUTTON =
  'rounded p-0.5 text-gray-500 hover:bg-gray-200 hover:text-gray-900 disabled:pointer-events-none disabled:opacity-30'

/** 名前の一覧を、幅いっぱいの升目で編集する。最後の欄へ続けて入力するか、表計算から貼り付けて足す。 */
export function LabelGrid({
  itemName,
  items,
  onChange,
  onAdd,
  onRemove,
  onMove,
}: {
  /** 「行」「列」など。欄の読み上げ名に使う。 */
  itemName: string
  items: { id: string; label: string }[]
  onChange: (id: string, label: string) => void
  onAdd: (labels: string[]) => void
  onRemove: (id: string) => void
  onMove: (id: string, dir: -1 | 1) => void
}) {
  const [draft, setDraft] = React.useState('')
  const commit = (text: string) => {
    const labels = splitLines(text)
    setDraft('')
    if (labels.length > 0) onAdd(labels)
  }
  return (
    <ul className="grid grid-cols-[repeat(auto-fill,minmax(14rem,1fr))] gap-x-3 gap-y-1.5">
      {items.map((item, i) => (
        <li
          key={item.id}
          className="group relative flex items-center rounded border border-gray-200 bg-white pr-1 focus-within:border-blue-400 focus-within:ring-1 focus-within:ring-blue-400"
        >
          <span className="w-7 shrink-0 text-center text-xs tabular-nums text-gray-400">{i + 1}</span>
          <input
            aria-label={`${itemName} ${i + 1}`}
            value={item.label}
            title={item.label}
            onChange={(e) => onChange(item.id, e.target.value)}
            className="h-8 min-w-0 flex-1 bg-transparent text-sm text-gray-900 focus:outline-none"
          />
          <span className="absolute inset-y-0 right-0.5 flex items-center bg-white pl-1 opacity-0 transition-opacity group-focus-within:opacity-100 group-hover:opacity-100 [@media(hover:none)]:static [@media(hover:none)]:opacity-100">
            <button type="button" className={ICON_BUTTON} disabled={i === 0} onClick={() => onMove(item.id, -1)} aria-label={`${item.label}を前へ`} title="前へ">
              <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
            <button type="button" className={ICON_BUTTON} disabled={i === items.length - 1} onClick={() => onMove(item.id, 1)} aria-label={`${item.label}を後ろへ`} title="後ろへ">
              <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
            <button type="button" className={cn(ICON_BUTTON, 'hover:text-red-600')} onClick={() => onRemove(item.id)} aria-label={`${item.label}を削除`} title="削除">
              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </span>
        </li>
      ))}
      <li>
        <input
          aria-label={`${itemName}を追加`}
          value={draft}
          placeholder="追加（複数行の貼り付けも可）"
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            // 日本語の変換を確定する Enter では足さない
            if (e.key !== 'Enter' || e.nativeEvent.isComposing || e.keyCode === 229) return
            e.preventDefault()
            commit(draft)
          }}
          onPaste={(e) => {
            const text = e.clipboardData.getData('text')
            if (splitLines(text).length < 2) return
            e.preventDefault()
            commit(draft + text)
          }}
          onBlur={() => commit(draft)}
          className="h-8 w-full rounded border border-dashed border-gray-300 bg-transparent px-2 text-sm text-gray-900 placeholder:text-gray-500 focus:border-solid focus:border-blue-400 focus:bg-white focus:outline-none focus:ring-1 focus:ring-blue-400"
        />
      </li>
    </ul>
  )
}
