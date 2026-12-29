'use client'

/**
 * KnowledgeGraphCanvas — ナレッジグラフの図。
 *
 * 点と線は canvas に描き、動きと操作は knowledge-graph-stage に任せる。
 * canvas の中はキーボードと読み上げで扱えないため、同じ点を、見えないボタンの一覧でも並べる。
 */

import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { X } from 'lucide-react'
import { ZoomBar, type FullScreenState } from '@/components/diagram/ZoomBar'
import { useWheelView, type View } from '@/components/diagram/view-zoom'
import { cn } from '@/lib/utils'
import { FLOATING, GraphSettingsPanel } from './GraphSettingsPanel'
import type { GraphScene, LocalView, Point } from './knowledge-graph-scene'
import type { GraphSettings } from './knowledge-graph-settings'
import { createStage, type Stage, type StageHandlers } from './knowledge-graph-stage'

const ZOOM_BAR = cn(
  FLOATING,
  'ml-auto [&_button:hover]:bg-white/10 [&_button]:bg-transparent [&_button]:text-slate-300 [&_span.w-px]:bg-white/15',
)
/** 設定のパネルを避けて全体表示する幅。これより狭いときは、重なってもよい */
const WIDE = 640

export interface KnowledgeGraphCanvasProps {
  scene: GraphScene
  settings: GraphSettings
  onSettings: (patch: Partial<GraphSettings>) => void
  /** 図の中にある entityKind */
  kinds: string[]
  /** 検索に当たったもの。空なら強調しない */
  hits: Set<string>
  selectedId: string | null
  onSelect: (id: string | null) => void
  /** 周りだけを出しているときの、中心と段階 */
  local: LocalView | null
  onLocal: (local: LocalView | null) => void
  /** 動かして放した場所 */
  onMoved: (id: string, at: Point) => void
  onReleaseAll: () => void
  readOnly: boolean
  /** 変わるたびに、全体を表示し直す */
  fitSignal: number
  fullScreen: FullScreenState
}

export function KnowledgeGraphCanvas({
  scene, settings, onSettings, kinds, hits, selectedId, onSelect, local, onLocal, onMoved, onReleaseAll, readOnly, fitSignal, fullScreen,
}: KnowledgeGraphCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const dockRef = useRef<HTMLDivElement>(null)
  const panelRef = useRef<HTMLDivElement>(null)
  const stageRef = useRef<Stage | null>(null)
  const [zoom, setZoom] = useState(1)
  const [keyboard, setKeyboard] = useState<string | null>(null)

  const handlers = useRef<StageHandlers>(null!)
  handlers.current = {
    onClick: (id) => onSelect(id === selectedId ? null : id),
    onDoubleClick: (id) => {
      onSelect(id)
      onLocal({ id, steps: local?.steps ?? 1 })
    },
    onDrop: onMoved,
    onZoom: setZoom,
    covered: () => {
      const panel = (canvasRef.current?.clientWidth ?? 0) >= WIDE ? panelRef.current : null
      return {
        right: panel ? panel.offsetWidth + 12 : 0,
        rightTo: panel ? panel.offsetHeight + 12 : 0,
        bottom: dockRef.current?.offsetHeight ?? 0,
      }
    },
  }

  useEffect(() => {
    const stage = createStage(canvasRef.current!, settings, handlers)
    stageRef.current = stage
    return () => stage.destroy()
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 変わった分は、下でそれぞれ渡す
  }, [])
  useEffect(() => stageRef.current?.setEditable(!readOnly), [readOnly])
  useEffect(() => stageRef.current?.setScene(scene), [scene])
  useEffect(() => stageRef.current?.setSettings(settings), [settings])
  useEffect(() => stageRef.current?.setMarks({ selected: selectedId, keyboard, hits }), [selectedId, keyboard, hits])
  useEffect(() => stageRef.current?.fit(), [fitSignal, local])
  useEffect(() => {
    const id = keyboard ?? selectedId
    if (!id) return
    // 横の説明が開いて、図の幅が決まってから
    const timer = setTimeout(() => stageRef.current?.reveal(id), 60)
    return () => clearTimeout(timer)
  }, [keyboard, selectedId])

  const changeView = useCallback((next: View | ((view: View) => View)) => stageRef.current?.changeView(next), [])
  useWheelView(canvasRef, changeView)

  const center = local && scene.dots.find((d) => d.id === local.id)
  const pinned = useMemo(() => scene.dots.filter((d) => d.fixed).length, [scene])

  return (
    <div className="relative h-full w-full overflow-hidden bg-[#12151c] bg-[radial-gradient(circle_at_50%_40%,#1a1f2b_0%,#12151c_65%)]">
      <canvas ref={canvasRef} role="img" aria-label="ナレッジグラフの図" className="absolute inset-0 h-full w-full touch-none select-none" />
      <DotList scene={scene} selectedId={selectedId} onSelect={(id) => handlers.current.onClick(id)} onFocus={setKeyboard} />

      {scene.dots.length === 0 && (
        <p className="pointer-events-none absolute inset-0 flex items-center justify-center text-sm text-slate-400">表示対象がありません</p>
      )}

      {/* 上の部品は、下のズームのバーに重ならない高さまで */}
      <div className="pointer-events-none absolute inset-x-3 bottom-14 top-3 flex items-start justify-end gap-2">
        {center && local && (
          <div role="group" aria-label="周辺の表示" className={cn(FLOATING, 'mr-auto flex min-w-0 items-center gap-2 py-1 pl-3 pr-1 text-xs')}>
            <span className="shrink-0 text-slate-500">周辺</span>
            <span className="min-w-0 truncate text-slate-100" title={center.label}>{center.label}</span>
            <span className="flex shrink-0 items-center gap-0.5">
              {[1, 2, 3].map((steps) => (
                <button
                  key={steps}
                  type="button"
                  aria-pressed={local.steps === steps}
                  onClick={() => onLocal({ ...local, steps })}
                  className={cn('h-7 whitespace-nowrap rounded px-2 hover:bg-white/10', local.steps === steps && 'bg-white/15 text-white')}
                >
                  {steps}段階
                </button>
              ))}
            </span>
            <button type="button" aria-label="周辺の表示を終了" title="全体に戻す" onClick={() => onLocal(null)} className="shrink-0 rounded p-1.5 hover:bg-white/10 hover:text-white">
              <X className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>
        )}
        <GraphSettingsPanel ref={panelRef} settings={settings} onChange={onSettings} kinds={kinds} pinned={readOnly ? 0 : pinned} onReleaseAll={onReleaseAll} />
      </div>

      <div ref={dockRef} className="pointer-events-none absolute inset-x-3 bottom-0 flex pb-3">
        <ZoomBar
          zoom={zoom}
          onZoom={(next) => stageRef.current?.zoomTo(next)}
          onFit={() => stageRef.current?.fit()}
          fullScreen={fullScreen}
          className={ZOOM_BAR}
        />
      </div>
    </div>
  )
}

/** 図の点と同じ並びの、見えないボタン。Tab で1度だけ入り、矢印キーで選ぶ */
function DotList({
  scene, selectedId, onSelect, onFocus,
}: {
  scene: GraphScene
  selectedId: string | null
  onSelect: (id: string) => void
  onFocus: (id: string | null) => void
}) {
  const list = useRef<HTMLUListElement>(null)
  // つながりの多いものから並べる
  const dots = useMemo(() => [...scene.dots].sort((a, b) => b.radius - a.radius), [scene])
  const [current, setCurrent] = useState<string | null>(null)
  const entry = dots.some((d) => d.id === current) ? current : dots[0]?.id

  const onKeyDown = (e: KeyboardEvent) => {
    const buttons = Array.from(list.current?.querySelectorAll('button') ?? [])
    const at = buttons.indexOf(e.target as HTMLButtonElement)
    const to = { ArrowRight: at + 1, ArrowDown: at + 1, ArrowLeft: at - 1, ArrowUp: at - 1, Home: 0, End: buttons.length - 1 }[e.key]
    if (to === undefined) return
    e.preventDefault()
    buttons[Math.min(buttons.length - 1, Math.max(0, to))]?.focus()
  }

  return (
    <ul ref={list} aria-label="図の項目" onKeyDown={onKeyDown} className="sr-only">
      {dots.map((d) => (
        <li key={d.id}>
          <button
            type="button"
            tabIndex={d.id === entry ? 0 : -1}
            aria-pressed={d.id === selectedId}
            onClick={() => onSelect(d.id)}
            onFocus={() => {
              setCurrent(d.id)
              onFocus(d.id)
            }}
            onBlur={() => onFocus(null)}
          >
            {d.label}
          </button>
        </li>
      ))}
    </ul>
  )
}
