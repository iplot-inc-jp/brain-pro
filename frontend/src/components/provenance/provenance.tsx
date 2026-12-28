'use client'

import type { ReactNode } from 'react'
import { Input } from '@/components/ui/input'
import {
  CONFIDENCES,
  CONFIDENCE_CLASS,
  CONFIDENCE_LABEL,
  type Confidence,
  type RecordSource,
} from '@/lib/provenance'
import { cn } from '@/lib/utils'

export function Pill({ className, children }: { className?: string; children: ReactNode }) {
  return (
    <span className={cn('inline-flex items-center whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium', className)}>
      {children}
    </span>
  )
}

/** 確かさの印。未設定なら何も出さない。 */
export function ConfidencePill({ value }: { value: Confidence | null }) {
  if (!value) return null
  return <Pill className={CONFIDENCE_CLASS[value]}>{CONFIDENCE_LABEL[value]}</Pill>
}

export function FieldLabel({ label, children, className }: { label: string; children: ReactNode; className?: string }) {
  return (
    <label className={cn('block space-y-1', className)}>
      <span className="block text-xs font-medium text-gray-500">{label}</span>
      {children}
    </label>
  )
}

export const selectClass =
  'h-9 w-full rounded-md border border-input bg-white px-2 text-sm focus:border-primary focus:outline-none focus:ring-1 focus:ring-primary disabled:opacity-60'

export function ConfidenceSelect({
  value,
  onChange,
  disabled,
}: {
  value: Confidence | null
  onChange: (value: Confidence | null) => void
  disabled?: boolean
}) {
  return (
    <select
      value={value ?? ''}
      onChange={(e) => onChange((e.target.value || null) as Confidence | null)}
      disabled={disabled}
      className={selectClass}
    >
      <option value="">未設定</option>
      {CONFIDENCES.map((c) => (
        <option key={c} value={c}>
          {CONFIDENCE_LABEL[c]}
        </option>
      ))}
    </select>
  )
}

/** 出どころ（資料名・日付・場所）の入力欄。 */
export function SourceFields({
  value,
  onChange,
  onBlur,
}: {
  value: RecordSource
  onChange: (value: RecordSource) => void
  onBlur?: () => void
}) {
  const field = (key: keyof RecordSource, label: string, placeholder: string) => (
    <FieldLabel label={label}>
      <Input
        value={value[key] ?? ''}
        onChange={(e) => onChange({ ...value, [key]: e.target.value })}
        onBlur={onBlur}
        placeholder={placeholder}
        className="h-9"
      />
    </FieldLabel>
  )
  return (
    <div className="grid gap-3 sm:grid-cols-3">
      {field('title', '出典資料', '例: 現場ヒアリング')}
      {field('date', '出典の日付', '例: 2026-01-31')}
      {field('place', '記載箇所', '例: 3章 p.12')}
    </div>
  )
}
