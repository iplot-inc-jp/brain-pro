'use client'

import { useEffect, useLayoutEffect, useRef, useState, type TextareaHTMLAttributes } from 'react'
import Link from 'next/link'
import { ArrowUp, X } from 'lucide-react'
import { useReadOnly } from '@/components/read-only-context'
import { Input } from '@/components/ui/input'
import { PickField } from '@/components/ui/pick-field'
import { SheetTable, type SheetChange, type SheetColumn } from '@/components/ui/sheet-table'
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
  /** check は、押すと付いたり外れたりする印 */
  kind?: 'check'
  width?: string
  example?: string
}

const ON = '1'
const CHECK = { options: [{ value: ON, label: '○' }], emptyLabel: 'なし' }

/** 項目・操作のような、行の一覧。Excel のように直し、上へ動かせる。全部の行をまとめて保存する。 */
export function EditableRows<T extends object>({
  title,
  rows,
  blank,
  columns,
  onSave,
  emptyText,
  minWidth = '40rem',
  hideHint,
}: {
  title: string
  rows: T[]
  blank: T
  columns: RowColumn<T>[]
  onSave: (rows: T[]) => void
  emptyText: string
  minWidth?: string
  hideHint?: boolean
}) {
  const { canEdit } = useReadOnly()
  const saved = JSON.stringify(rows)
  // 行に番号は無いので、この画面の中だけの番号を付ける
  const number = () => rows.map((row) => ({ id: crypto.randomUUID(), row }))
  const [list, setList] = useState(number)
  const [moves, setMoves] = useState(0)
  /** 送った内容。続けて直している間に、前の保存の返事で書いたものを戻さないために覚えておく */
  const sent = useRef([saved])
  useEffect(() => {
    const at = sent.current.indexOf(saved)
    sent.current = at >= 0 ? sent.current.slice(at) : [saved]
    if (at < 0) setList(number())
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 保存した内容が変わったときだけ
  }, [saved])

  const blankJson = JSON.stringify(blank)
  const apply = (next: typeof list) => {
    setList(next)
    const filled = next.map(({ row }) => row).filter((row) => JSON.stringify(row) !== blankJson)
    sent.current.push(JSON.stringify(filled))
    onSave(filled)
  }
  const checks = new Set<string>(columns.filter((c) => c.kind === 'check').map((c) => c.key))
  const change = (changes: SheetChange[]) => {
    const next = [...list]
    for (const { id, ...cells } of changes) {
      const values = Object.fromEntries(Object.entries(cells).map(([key, value]) => [key, checks.has(key) ? value === ON : value]))
      const at = next.findIndex((one) => one.id === id)
      if (at >= 0) next[at] = { id, row: { ...next[at].row, ...values } }
      else next.push({ id, row: { ...blank, ...values } })
    }
    apply(next)
  }

  return (
    <SheetTable
      title={title}
      hideTitle
      hideHint={hideHint}
      tableId={`screen-${title}`}
      minWidth={minWidth}
      columns={columns.map(({ key, label, kind, width = '100%', example }): SheetColumn => ({
        key,
        label,
        width,
        example,
        ...(kind === 'check' && {
          choice: { ...CHECK, aliases: { [label]: ON, 有: ON, あり: ON, はい: ON, '✓': ON, true: ON } },
          render: (row) =>
            canEdit && list.some((one) => one.id === row.id) ? (
              <input
                type="checkbox"
                checked={row[key] === ON}
                aria-label={`${list.findIndex((one) => one.id === row.id) + 1}行目の${label}`}
                onChange={(e) => change([{ id: row.id, [key]: e.target.checked ? ON : '' }])}
              />
            ) : row[key] === ON ? '○' : '',
        }),
      }))}
      rows={list.map(({ id, row }) => ({
        ...Object.fromEntries(Object.entries(row).map(([key, value]) => [key, checks.has(key) ? (value ? ON : '') : value])),
        id,
      }))}
      onChange={change}
      onDelete={(ids) => apply(list.filter(({ id }) => !ids.includes(id)))}
      orderKey={String(moves)}
      emptyText={canEdit ? undefined : emptyText}
      rowActions={(row) => {
        const at = list.findIndex((one) => one.id === row.id)
        return (
          <button
            type="button"
            aria-label={`${at + 1}行目を上へ`}
            title="上へ"
            disabled={at <= 0}
            onClick={() => {
              setMoves((n) => n + 1)
              apply([...list.slice(0, at - 1), list[at], list[at - 1], ...list.slice(at + 1)])
            }}
            className="rounded p-1.5 text-gray-400 hover:bg-gray-100 hover:text-gray-700 disabled:opacity-30"
          >
            <ArrowUp className="h-3.5 w-3.5" />
          </button>
        )
      }}
    />
  )
}

/** 決まりごと・決まっていないことのような、文の一覧。 */
export function EditableLines({
  label,
  values,
  onSave,
  emptyText,
}: {
  label: string
  values: string[]
  onSave: (values: string[]) => void
  emptyText: string
}) {
  return (
    <EditableRows
      title={label}
      rows={values.map((text) => ({ text }))}
      blank={{ text: '' }}
      columns={[{ key: 'text', label }]}
      onSave={(rows) => onSave(rows.map((r) => r.text))}
      emptyText={emptyText}
      minWidth="16rem"
      hideHint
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
