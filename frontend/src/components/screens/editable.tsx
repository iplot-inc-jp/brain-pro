'use client'

import { CellInput } from '@/components/ui/cell-input';
import { ResizableTable } from '@/components/ui/resizable-table';
import { useLayoutEffect, useRef, type TextareaHTMLAttributes } from 'react'
import Link from 'next/link'
import { ArrowUp, Plus, Trash2, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { PickField } from '@/components/ui/pick-field'
import { FieldLabel } from '@/components/provenance/provenance'
import { useSyncedDraft } from '@/hooks/use-synced-draft'
import type { ScreenLinkOption } from '@/lib/screens'
import { cn } from '@/lib/utils'

/**
 * 画面仕様をその場で直す部品。入力欄から離れると保存する。
 * 閲覧だけの人には、入力欄ではなく文字で出す（長い文も最後まで読めるように）。
 */

const cell =
  'w-full rounded-md border border-transparent bg-transparent px-2 py-1 text-sm text-gray-800 hover:border-gray-200 focus:border-primary focus:bg-white focus:outline-none focus:ring-1 focus:ring-primary'

/** 中身に合わせて高さが伸びる入力欄。 */
function GrowingTextarea({ className, value, ...props }: TextareaHTMLAttributes<HTMLTextAreaElement>) {
  const ref = useRef<HTMLTextAreaElement>(null)
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${el.scrollHeight + 2}px`
  }, [value])
  return <textarea ref={ref} rows={1} value={value} className={cn(cell, 'resize-none overflow-hidden', className)} {...props} />
}

export function EditableText({
  label,
  value,
  onSave,
  canEdit,
  required,
  multiline,
  placeholder,
  className,
}: {
  label: string
  value: string
  onSave: (value: string) => void
  canEdit: boolean
  required?: boolean
  multiline?: boolean
  placeholder?: string
  className?: string
}) {
  const [draft, setDraft] = useSyncedDraft(value)
  if (!canEdit) {
    return (
      <div className={cn('space-y-1', className)}>
        <p className="text-xs font-medium text-gray-500">{label}</p>
        <p className="whitespace-pre-wrap break-words text-sm">{value || <span className="text-gray-400">未記入</span>}</p>
      </div>
    )
  }
  const commit = () => {
    const next = draft.trim()
    if (required && !next) setDraft(value)
    else if (next !== value) onSave(next)
  }
  const props = { value: draft, onBlur: commit, placeholder }
  return (
    <FieldLabel label={label} className={className}>
      {multiline ? (
        <GrowingTextarea {...props} onChange={(e) => setDraft(e.target.value)} className="min-h-[4rem] border-gray-200 px-3 py-2" />
      ) : (
        <Input {...props} onChange={(e) => setDraft(e.target.value)} className="h-9" />
      )}
    </FieldLabel>
  )
}

export interface RowColumn<T> {
  key: keyof T & string
  label: string
  kind?: 'text' | 'long' | 'check'
  className?: string
  placeholder?: string
}

/** 項目・操作のような、行の一覧。行ごとに直す・足す・消す・上へ動かす。 */
export function EditableRows<T extends object>({
  rows,
  blank,
  columns,
  onSave,
  canEdit,
  addLabel,
  emptyText,
}: {
  rows: T[]
  blank: T
  columns: RowColumn<T>[]
  onSave: (rows: T[]) => void
  canEdit: boolean
  addLabel: string
  emptyText: string
}) {
  const saved = JSON.stringify(rows)
  const [draftJson, setDraftJson] = useSyncedDraft(saved)
  const draft = JSON.parse(draftJson) as T[]
  const setDraft = (next: T[]) => setDraftJson(JSON.stringify(next))
  const blankJson = JSON.stringify(blank)
  /** 書きかけの空の行は、保存には含めない。 */
  const commit = (next: T[]) => {
    const filled = next.filter((r) => JSON.stringify(r) !== blankJson)
    if (JSON.stringify(filled) !== saved) onSave(filled)
  }
  const change = (index: number, key: string, value: unknown) =>
    draft.map((r, i) => (i === index ? { ...r, [key]: value } : r))
  const apply = (next: T[]) => {
    setDraft(next)
    commit(next)
  }

  return (
    <div className="space-y-2">
      {draft.length === 0 ? (
        <p className="py-2 text-sm text-gray-400">{emptyText}</p>
      ) : (
        <div className="overflow-x-auto rounded-md border border-gray-200">
          <ResizableTable tableId="editable" className="w-full border-collapse text-sm">
            <thead>
              <tr className="border-b border-gray-200 bg-gray-50 text-left text-xs font-semibold text-gray-600">
                {columns.map((c) => (
                  <th key={c.key} className={cn('px-3 py-2', c.className)}>{c.label}</th>
                ))}
                {canEdit && <th className="w-16 px-2 py-2" aria-label="操作" />}
              </tr>
            </thead>
            <tbody>
              {draft.map((row, i) => (
                <tr key={i} className="border-b border-gray-100 align-top last:border-0">
                  {columns.map((c) => {
                    const value = row[c.key]
                    const name = `${i + 1}行目の${c.label}`
                    if (c.kind === 'check') {
                      return (
                        <td key={c.key} className="px-3 py-2">
                          {canEdit ? (
                            <input type="checkbox" checked={!!value} aria-label={name} onChange={(e) => apply(change(i, c.key, e.target.checked))} />
                          ) : value ? '○' : ''}
                        </td>
                      )
                    }
                    if (!canEdit) {
                      return <td key={c.key} className="whitespace-pre-wrap break-words px-3 py-2">{String(value ?? '')}</td>
                    }
                    const props = {
                      value: String(value ?? ''),
                      placeholder: c.placeholder,
                      'aria-label': name,
                      onBlur: () => commit(draft),
                    }
                    return (
                      <td key={c.key} className="px-1 py-1">
                        {c.kind === 'long' ? (
                          <GrowingTextarea {...props} onChange={(e) => setDraft(change(i, c.key, e.target.value))} />
                        ) : (
                          <CellInput {...props} onChange={(e) => setDraft(change(i, c.key, e.target.value))} className={cell} />
                        )}
                      </td>
                    )
                  })}
                  {canEdit && (
                    <td className="whitespace-nowrap px-1 py-1.5 text-right">
                      <RowButton
                        label={`${i + 1}行目を上へ`}
                        disabled={i === 0}
                        onClick={() => apply([...draft.slice(0, i - 1), row, draft[i - 1], ...draft.slice(i + 1)])}
                      >
                        <ArrowUp className="h-3.5 w-3.5" />
                      </RowButton>
                      <RowButton label={`${i + 1}行目を消す`} onClick={() => apply(draft.filter((_, j) => j !== i))}>
                        <Trash2 className="h-3.5 w-3.5" />
                      </RowButton>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </ResizableTable>
        </div>
      )}
      {canEdit && (
        <Button type="button" variant="outline" size="sm" onClick={() => setDraft([...draft, blank])}>
          <Plus className="mr-1 h-4 w-4" />
          {addLabel}
        </Button>
      )}
    </div>
  )
}

function RowButton({ label, ...props }: { label: string } & React.ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      className="rounded p-1 text-gray-400 hover:bg-gray-100 hover:text-gray-700 disabled:opacity-30"
      {...props}
    />
  )
}

/** 決まりごと・決まっていないことのような、文の一覧。 */
export function EditableLines({
  values,
  onSave,
  ...props
}: {
  values: string[]
  onSave: (values: string[]) => void
  label: string
  canEdit: boolean
  addLabel: string
  emptyText: string
}) {
  const { label, ...rest } = props
  return (
    <EditableRows
      rows={values.map((text) => ({ text }))}
      blank={{ text: '' }}
      columns={[{ key: 'text', label, kind: 'long' }]}
      onSave={(rows) => onSave(rows.map((r) => r.text))}
      {...rest}
    />
  )
}

/** 名前で結ぶ相手（ロール・要求・業務フロー・表）。この案件にあるものはリンクになる。 */
export function LinkedNames({
  label,
  values,
  options,
  hrefOf,
  onSave,
  canEdit,
  placeholder,
}: {
  label: string
  values: string[]
  options: ScreenLinkOption[]
  hrefOf: (option: ScreenLinkOption) => string
  onSave: (values: string[]) => void
  canEdit: boolean
  placeholder: string
}) {
  return (
    <div className="space-y-1.5">
      <p className="text-xs font-medium text-gray-500">{label}</p>
      <ul className="flex flex-wrap gap-1.5">
        {values.map((name) => {
          const option = options.find((o) => o.name === name)
          return (
            <li
              key={name}
              className={cn(
                'inline-flex max-w-full items-center gap-1 rounded-md border px-2 py-1 text-sm',
                option ? 'border-blue-200 bg-blue-50' : 'border-dashed border-gray-300 text-gray-500',
              )}
            >
              {option ? (
                <Link href={hrefOf(option)} className="min-w-0 break-words text-blue-700 hover:underline">
                  {name}
                  {option.label && option.label !== name && <span className="ml-1 text-xs text-gray-500">{option.label}</span>}
                </Link>
              ) : (
                <span className="min-w-0 break-words" title="この名前のものは、まだこの案件にありません">{name}</span>
              )}
              {canEdit && (
                <button
                  type="button"
                  aria-label={`${label}から「${name}」を外す`}
                  onClick={() => onSave(values.filter((v) => v !== name))}
                  className="flex-shrink-0 text-gray-400 hover:text-gray-700"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </li>
          )
        })}
        {values.length === 0 && <li className="text-sm text-gray-400">なし</li>}
      </ul>
      {canEdit && (
        <PickField
          label={`足す${label}`}
          options={options.map((o) => ({
            value: o.name,
            label: o.name,
            sub: o.label !== o.name ? o.label : null,
            disabled: values.includes(o.name),
          }))}
          value=""
          onChange={(name) => !values.includes(name) && onSave([...values, name])}
          placeholder={`＋ ${placeholder}`}
          allowNew
          className="max-w-sm"
        />
      )}
    </div>
  )
}
