'use client'

import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { aiModelLabel, aiModelName, selectableModels } from '@/lib/ai-models'

export function ModelPicker({ id, label, value, allowed, disabled, className, onChange }: {
  id?: string
  label: string
  value: string
  allowed: string[]
  disabled?: boolean
  className?: string
  onChange: (model: string) => void
}) {
  return (
    <Select value={value} onValueChange={(model) => model && model !== value && onChange(model)} disabled={disabled}>
      <SelectTrigger id={id} aria-label={label} className={className}>
        {/* 選んだあとは名前だけ。一覧では目安と単価も見せる */}
        <SelectValue>{aiModelName(value)}</SelectValue>
      </SelectTrigger>
      <SelectContent>
        {selectableModels(allowed, value).map((model) => (
          <SelectItem key={model} value={model}>{aiModelLabel(model)}</SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}
