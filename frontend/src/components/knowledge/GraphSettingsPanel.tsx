'use client'

// 図の右上に浮かべる設定。種類の色の凡例も兼ねる。

import { forwardRef, useState } from 'react'
import { ChevronRight, PinOff, RotateCcw, SlidersHorizontal, X } from 'lucide-react'
import { cn } from '@/lib/utils'
import { ENTITY_KIND_LABEL, kindColorOnDark } from './knowledge-graph-colors'
import { DEFAULT_SETTINGS, RANGES, type GraphSettings } from './knowledge-graph-settings'

/** 暗い図の上に浮かべる部品の見た目 */
export const FLOATING = 'pointer-events-auto rounded-lg border border-white/10 bg-[#1a1e28]/90 text-slate-300 shadow-lg shadow-black/30 backdrop-blur [color-scheme:dark]'

const SLIDER = cn(
  'mb-1 mt-2 block h-1 w-full cursor-pointer appearance-none rounded-full bg-white/15 outline-none focus-visible:ring-2 focus-visible:ring-indigo-300',
  '[&::-webkit-slider-thumb]:h-3 [&::-webkit-slider-thumb]:w-3 [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:bg-slate-200',
  '[&::-moz-range-thumb]:h-3 [&::-moz-range-thumb]:w-3 [&::-moz-range-thumb]:rounded-full [&::-moz-range-thumb]:border-0 [&::-moz-range-thumb]:bg-slate-200',
)
const percent = (value: number) => `${value}%`
const DISPLAY = [
  { key: 'labelZoom', label: '名前を出す倍率', format: percent },
  { key: 'dotSize', label: '点の大きさ', format: percent },
  { key: 'lineWidth', label: '線の太さ', format: percent },
] as const
const FORCES = [
  { key: 'center', label: '中心に寄せる力', format: String },
  { key: 'repel', label: '反発する力', format: String },
  { key: 'link', label: '線の引く力', format: String },
  { key: 'distance', label: '線の長さ', format: String },
] as const

interface Props {
  settings: GraphSettings
  onChange: (patch: Partial<GraphSettings>) => void
  /** 図の中にある entityKind */
  kinds: string[]
  /** 位置を固定してある点の数。解除できない人には 0 を渡す */
  pinned: number
  onReleaseAll: () => void
}

export const GraphSettingsPanel = forwardRef<HTMLDivElement, Props>(({ settings, onChange, kinds, pinned, onReleaseAll }, ref) => {
  // 狭い画面では図が隠れるので、閉じて始める
  const [open, setOpen] = useState(() => settings.open && window.innerWidth >= 1024)
  const toggle = () => {
    setOpen(!open)
    onChange({ open: !open })
  }

  if (!open) {
    return (
      <button type="button" aria-label="表示設定" aria-expanded={false} title="表示設定" onClick={toggle} className={cn(FLOATING, 'flex h-9 w-9 items-center justify-center hover:text-white')}>
        <SlidersHorizontal className="h-4 w-4" aria-hidden="true" />
      </button>
    )
  }

  const chip = (label: string, kind: string | null, on: boolean, flip: () => void) => (
    <button
      key={label}
      type="button"
      aria-pressed={on}
      onClick={flip}
      className={cn('inline-flex h-6 items-center gap-1.5 rounded-full border px-2 text-[11px] transition-colors hover:border-white/30', on ? 'border-white/10 bg-white/10 text-slate-100' : 'border-white/10 text-slate-500')}
    >
      {kind && <span aria-hidden="true" className={cn('h-2 w-2 rounded-full transition-opacity', !on && 'opacity-30')} style={{ background: kindColorOnDark(kind) }} />}
      {label}
    </button>
  )
  const slider = ({ key, label, format }: (typeof DISPLAY)[number] | (typeof FORCES)[number]) => (
    <label key={key} className="block text-xs">
      <span className="flex justify-between">
        {label}
        <span className="tabular-nums text-slate-500">{format(settings[key])}</span>
      </span>
      <input
        type="range"
        {...RANGES[key]}
        value={settings[key]}
        onChange={(e) => onChange({ [key]: Number(e.target.value) })}
        className={SLIDER}
      />
    </label>
  )

  return (
    <div ref={ref} role="group" aria-label="表示設定" className={cn(FLOATING, 'flex max-h-full w-56 flex-col')}>
      <div className="flex shrink-0 items-center gap-1 px-3 py-1.5">
        <span className="flex-1 text-xs font-semibold text-slate-200">表示設定</span>
        <button type="button" aria-label="初期値に戻す" title="初期値に戻す" onClick={() => onChange({ ...DEFAULT_SETTINGS, open: true })} className="rounded p-1.5 hover:bg-white/10 hover:text-white">
          <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
        <button type="button" aria-label="表示設定を閉じる" aria-expanded title="閉じる" onClick={toggle} className="-mr-1.5 rounded p-1.5 hover:bg-white/10 hover:text-white">
          <X className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
      </div>
      <div className="min-h-0 overflow-y-auto">
        <Section title="フィルタ" open>
          <div role="group" aria-label="表示する種類" className="flex flex-wrap gap-1">
            {chip('タグ', 'TAG', settings.showTags, () => onChange({ showTags: !settings.showTags }))}
            {chip('文書', 'DOCUMENT', settings.showDocuments, () => onChange({ showDocuments: !settings.showDocuments }))}
            {chip('実体', null, settings.showEntities, () => onChange({ showEntities: !settings.showEntities }))}
            {settings.showEntities && kinds.length > 0 && <span aria-hidden="true" className="h-0 w-full" />}
            {settings.showEntities &&
              kinds.map((kind) => {
                const on = !settings.excludedKinds.includes(kind)
                return chip(ENTITY_KIND_LABEL[kind] ?? kind, kind, on, () =>
                  onChange({ excludedKinds: on ? [...settings.excludedKinds, kind] : settings.excludedKinds.filter((k) => k !== kind) }),
                )
              })}
          </div>
          <Toggle label="つながりのないものを表示" on={settings.showOrphans} onChange={(showOrphans) => onChange({ showOrphans })} />
        </Section>
        <Section title="表示">
          <Toggle label="矢印" on={settings.arrows} onChange={(arrows) => onChange({ arrows })} />
          {DISPLAY.map(slider)}
        </Section>
        <Section title="力">
          {FORCES.map(slider)}
          {pinned > 0 && (
            <button type="button" onClick={onReleaseAll} className="flex h-7 w-full items-center justify-center gap-1.5 rounded-md border border-white/10 text-xs hover:bg-white/10 hover:text-white">
              <PinOff className="h-3.5 w-3.5" aria-hidden="true" />
              位置の固定を解除（{pinned}件）
            </button>
          )}
        </Section>
      </div>
    </div>
  )
})
GraphSettingsPanel.displayName = 'GraphSettingsPanel'

function Section({ title, open, children }: { title: string; open?: boolean; children: React.ReactNode }) {
  return (
    <details open={open} className="group border-t border-white/10">
      <summary className="flex cursor-pointer list-none items-center gap-1 px-2 py-2 text-xs font-medium text-slate-300 hover:text-white [&::-webkit-details-marker]:hidden">
        <ChevronRight className="h-3.5 w-3.5 text-slate-500 transition-transform group-open:rotate-90" aria-hidden="true" />
        {title}
      </summary>
      <div className="space-y-2.5 px-3 pb-3">{children}</div>
    </details>
  )
}

function Toggle({ label, on, onChange }: { label: string; on: boolean; onChange: (on: boolean) => void }) {
  return (
    <button type="button" role="switch" aria-checked={on} onClick={() => onChange(!on)} className="flex w-full items-center justify-between gap-2 text-left text-xs">
      {label}
      <span aria-hidden="true" className={cn('flex h-4 w-7 shrink-0 items-center rounded-full p-0.5 transition-colors', on ? 'bg-indigo-400' : 'bg-white/15')}>
        <span className={cn('h-3 w-3 rounded-full bg-white transition-transform', on && 'translate-x-3')} />
      </span>
    </button>
  )
}
