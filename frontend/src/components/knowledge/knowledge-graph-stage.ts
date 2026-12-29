// ナレッジグラフの canvas を動かす係。力の計算・描画・マウスの操作をまとめ、動くものがある間だけ描き直す。

import { clampZoom, zoomAt, type View } from '@/components/diagram/view-zoom'
import { drawFrame, nameTargets, screenRadius, type DrawnDot, type DrawnLine, type Frame } from './knowledge-graph-draw'
import { createForces } from './knowledge-graph-forces'
import type { GraphScene, Point } from './knowledge-graph-scene'
import type { GraphSettings } from './knowledge-graph-settings'

export interface StageHandlers {
  onClick: (id: string | null) => void
  onDoubleClick: (id: string) => void
  /** 動かして放した場所 */
  onDrop: (id: string, at: Point) => void
  onZoom: (zoom: number) => void
  /** 図の上に重なっている部品。右上のパネルの幅と下端、下のバーの高さ */
  covered: () => { right: number; rightTo: number; bottom: number }
}
interface StageMarks {
  selected: string | null
  /** キーボードで選んでいる点 */
  keyboard: string | null
  /** 検索に当たったもの。空なら検索していない */
  hits: Set<string>
}

/** これより小さい動きは、クリックとみなす */
const CLICK_PX = 4
const DOUBLE_MS = 350
/** 全体表示で、少ない点を大きくしすぎない上限 */
const FIT_MAX = 1.6
/** 選んだ点を、図の端からこれだけ内側に出す */
const EDGE = 48

export function createStage(canvas: HTMLCanvasElement, initial: GraphSettings, handlers: { current: StageHandlers }) {
  const ctx = canvas.getContext('2d')
  const still = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false
  const font = getComputedStyle(canvas).fontFamily || 'sans-serif'
  const forces = createForces(initial)
  let settings = initial
  let neighbors: GraphScene['neighbors'] = new Map()
  let dots: DrawnDot[] = []
  let byId = new Map<string, DrawnDot>()
  let lines: DrawnLine[] = []
  let marks: StageMarks = { selected: null, keyboard: null, hits: new Set() }
  let hover: string | null = null
  let editable = false

  let size = { width: 0, height: 0 }
  let view: View = { x: 0, y: 0, k: 1 }
  /** ここへ滑らかに移る */
  let target: View | null = null
  /** 並びが落ち着くまで、全体が入るように追いかける */
  let following = true
  let placed = false

  // ===== 描き直し =====
  let raf = 0
  let last = 0
  let stepped = 0
  const wake = () => {
    if (!raf) raf = requestAnimationFrame(frame)
  }

  const setView = (next: View) => {
    if (next.k !== view.k) handlers.current.onZoom(next.k)
    view = next
  }
  const goTo = (next: View) => {
    if (still) setView(next)
    else target = next
    wake()
  }

  /** 全体が入る見え方 */
  const fitted = (): View => {
    const { right, bottom } = handlers.current.covered()
    const [w, h] = [Math.max(1, size.width - right), Math.max(1, size.height - bottom)]
    if (dots.length === 0) return { x: w / 2, y: h / 2, k: 1 }
    let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity]
    for (const { at, dot } of dots) {
      x0 = Math.min(x0, at.x - dot.radius)
      y0 = Math.min(y0, at.y - dot.radius)
      x1 = Math.max(x1, at.x + dot.radius)
      y1 = Math.max(y1, at.y + dot.radius)
    }
    // 端の点の名前が切れない分を空ける
    const pad = Math.min(48, w * 0.1)
    const k = Math.min(FIT_MAX, clampZoom(Math.min((w - pad * 2) / Math.max(1, x1 - x0), (h - pad * 2) / Math.max(1, y1 - y0))))
    return { k, x: w / 2 - ((x0 + x1) / 2) * k, y: h / 2 - ((y0 + y1) / 2) * k }
  }

  let tint = ''
  /** 光らせる中心。図に出ていなければ null */
  const focus = () => {
    const id = drag?.id ?? hover ?? marks.keyboard ?? marks.selected
    return id && byId.has(id) ? id : null
  }
  const frameOf = (): Frame => ({
    ...size, view, dots, lines, settings, font, tint,
    focus: focus(),
    rings: new Set([marks.selected, marks.keyboard, ...Array.from(marks.hits)].filter((id): id is string => id !== null)),
  })

  /** 濃さを目当ての値へ近づける。まだ変わるなら true */
  const ease = (t: number): boolean => {
    let busy = false
    const near = (from: number, to: number) => {
      if (Math.abs(to - from) < 0.01) return to
      busy = true
      return from + (to - from) * t
    }
    const center = focus()
    if (center) tint = byId.get(center)!.dot.color
    const around = center ? neighbors.get(center) : undefined
    const searching = marks.hits.size > 0
    for (const d of dots) {
      const { id } = d.dot
      const level = center
        ? id === center ? 2 : around?.has(id) ? 1.5 : 0
        : searching ? (marks.hits.has(id) ? 1.5 : 0) : 1
      d.level = near(d.level, level)
      d.shown = near(d.shown, 1)
    }
    for (const l of lines) {
      const { from, to } = l.line
      const level = center
        ? from === center || to === center ? 2 : 0
        : searching ? (marks.hits.has(from) && marks.hits.has(to) ? 1 : 0) : 1
      l.level = near(l.level, level)
    }
    const names = nameTargets(frameOf(), around)
    for (const d of dots) d.name = near(d.name, names.get(d) ?? 0)
    return busy
  }

  const draw = () => {
    if (!ctx) return
    const ratio = Math.min(2, window.devicePixelRatio || 1)
    const [w, h] = [Math.round(size.width * ratio), Math.round(size.height * ratio)]
    if (canvas.width !== w || canvas.height !== h) Object.assign(canvas, { width: w, height: h })
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0)
    drawFrame(ctx, frameOf())
  }

  function frame(now: number) {
    raf = 0
    if (size.width === 0) return // 大きさが決まったら、また始まる
    const passed = Math.min(64, now - last)
    last = now
    let moving = false
    if (still) {
      // 動きを減らす設定では、落ち着くまで計算してから1度に描く
      const until = performance.now() + 40
      while (!drag && (moving = forces.step()) && performance.now() < until);
    } else {
      // 120Hz の画面でも、同じ速さで動かす
      moving = true
      if (now - stepped > 12) {
        stepped = now
        moving = forces.step()
      }
    }
    if (following) {
      const next = fitted()
      if (!placed || still) setView(next)
      else target = next
      placed = true
      if (!moving) following = false
    }
    const t = still ? 1 : 1 - Math.exp(-passed / 90)
    if (target) {
      const near = Math.abs(target.k / view.k - 1) < 0.001 && Math.hypot(target.x - view.x, target.y - view.y) < 0.3
      setView(near ? target : { k: view.k + (target.k - view.k) * t, x: view.x + (target.x - view.x) * t, y: view.y + (target.y - view.y) * t })
      if (near) target = null
    }
    const easing = ease(t)
    if (!still || !moving) draw()
    // 画面が隠れている間は、requestAnimationFrame がブラウザの側で止まる
    if (moving || easing || target || drag) wake()
  }

  const setScene = (next: GraphScene) => {
    neighbors = next.neighbors
    forces.update(next)
    const old = byId
    dots = next.dots
      .map((dot) => {
        const before = old.get(dot.id)
        return { level: 1, shown: 0, name: 0, ...before, dot, at: forces.at(dot.id)! }
      })
      .sort((a, b) => b.dot.radius - a.dot.radius)
    byId = new Map(dots.map((d) => [d.dot.id, d]))
    const levels = new Map(lines.map((l) => [l.line.id, l.level]))
    lines = next.lines.map((line) => ({ line, a: byId.get(line.from)!, b: byId.get(line.to)!, level: levels.get(line.id) ?? 1 }))
    if (hover && !byId.has(hover)) hover = null
    wake()
  }

  // ===== マウス・指 =====
  const local = (e: { clientX: number; clientY: number }): Point => {
    const r = canvas.getBoundingClientRect()
    return { x: e.clientX - r.left, y: e.clientY - r.top }
  }
  const world = (p: Point): Point => ({ x: (p.x - view.x) / view.k, y: (p.y - view.y) / view.k })
  /** 画面の点 p にある点。少し外れていても拾う */
  const hit = (p: Point, slop: number): string | null => {
    let best: string | null = null
    let nearest = Infinity
    for (const { dot, at } of dots) {
      const away = Math.hypot(at.x * view.k + view.x - p.x, at.y * view.k + view.y - p.y) - screenRadius(dot, view.k, settings)
      if (away < slop && away < nearest) [best, nearest] = [dot.id, away]
    }
    return best
  }

  let drag: { id: string; dx: number; dy: number } | null = null
  /** 押している指（マウスは1本と数える） */
  const fingers = new Map<number, Point>()
  let press: { at: Point; id: string | null; moved: boolean; view: View } | null = null
  let clicked: { at: Point; id: string; time: number } | null = null

  const point = (id: string | null) => {
    if (hover === id) return
    hover = id
    canvas.style.cursor = id ? 'pointer' : ''
    wake()
  }
  /** 2本指の間隔と真ん中 */
  const pinch = () => {
    const [a, b] = Array.from(fingers.values())
    return { gap: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)), x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }
  }
  let pinched: ReturnType<typeof pinch> | null = null

  const endDrag = (drop: boolean) => {
    if (!drag) return
    const { id } = drag
    drag = null
    const at = byId.get(id)?.at
    const place = drop && editable && at ? { x: at.x, y: at.y } : undefined
    forces.release(id, place)
    if (place) handlers.current.onDrop(id, place)
  }
  const onDown = (e: PointerEvent) => {
    if (e.button !== 0) return
    canvas.setPointerCapture?.(e.pointerId)
    const at = local(e)
    fingers.set(e.pointerId, at)
    following = false
    target = null
    if (fingers.size === 2) {
      endDrag(false)
      press = null
      pinched = pinch()
      return
    }
    press = { at, id: hit(at, e.pointerType === 'touch' ? 14 : 5), moved: false, view }
  }
  const onMove = (e: PointerEvent) => {
    const at = local(e)
    if (!fingers.has(e.pointerId)) {
      point(e.pointerType === 'touch' ? null : hit(at, 5))
      return
    }
    fingers.set(e.pointerId, at)
    if (pinched && fingers.size === 2) {
      const now = pinch()
      const zoomed = zoomAt(view, (view.k * now.gap) / pinched.gap, now.x, now.y)
      setView({ ...zoomed, x: zoomed.x + now.x - pinched.x, y: zoomed.y + now.y - pinched.y })
      pinched = now
      wake()
      return
    }
    if (!press) return
    if (!press.moved) {
      if (Math.hypot(at.x - press.at.x, at.y - press.at.y) < CLICK_PX) return
      press.moved = true
      const body = press.id ? byId.get(press.id) : undefined
      if (body) {
        const from = world(press.at)
        drag = { id: body.dot.id, dx: body.at.x - from.x, dy: body.at.y - from.y }
        forces.grab(drag.id)
      }
      canvas.style.cursor = 'grabbing'
    }
    if (drag) {
      const to = world(at)
      forces.pull(drag.id, { x: to.x + drag.dx, y: to.y + drag.dy })
    } else {
      setView({ ...view, x: press.view.x + at.x - press.at.x, y: press.view.y + at.y - press.at.y })
    }
    wake()
  }
  const onUp = (e: PointerEvent) => {
    if (!fingers.delete(e.pointerId)) return
    pinched = null
    const done = press
    press = null
    canvas.style.cursor = hover ? 'pointer' : ''
    endDrag(e.type === 'pointerup')
    wake()
    if (!done || done.moved || e.type !== 'pointerup') return
    // 1回目で図が動いても、同じ所をもう一度押せばダブルクリックとする
    if (clicked && e.timeStamp - clicked.time < DOUBLE_MS && Math.hypot(clicked.at.x - done.at.x, clicked.at.y - done.at.y) < CLICK_PX * 2) {
      handlers.current.onDoubleClick(clicked.id)
      clicked = null
      return
    }
    clicked = done.id ? { at: done.at, id: done.id, time: e.timeStamp } : null
    handlers.current.onClick(done.id)
  }
  const onLeave = () => point(null)

  canvas.addEventListener('pointerdown', onDown)
  canvas.addEventListener('pointermove', onMove)
  canvas.addEventListener('pointerup', onUp)
  canvas.addEventListener('pointercancel', onUp)
  canvas.addEventListener('pointerleave', onLeave)
  const watcher = new ResizeObserver(() => resize())
  const resize = () => {
    const { width, height } = canvas.getBoundingClientRect()
    size = { width, height }
    wake()
  }
  watcher.observe(canvas)
  resize()

  return {
    setScene,
    setSettings(next: GraphSettings) {
      settings = next
      forces.setSettings(next)
      wake()
    },
    setMarks(next: StageMarks) {
      marks = next
      wake()
    },
    setEditable(next: boolean) {
      editable = next
    },
    /** ホイールなど、手での移動と拡大 */
    changeView(next: View | ((view: View) => View)) {
      following = false
      target = null
      setView(typeof next === 'function' ? next(view) : next)
      wake()
    },
    zoomTo(zoom: number) {
      following = false
      goTo(zoomAt(target ?? view, zoom, size.width / 2, size.height / 2))
    },
    fit() {
      following = true
      wake()
    },
    /** 見えていなければ、見える所まで動かす */
    reveal(id: string) {
      const at = byId.get(id)?.at
      if (!at || following) return
      const { right, rightTo, bottom } = handlers.current.covered()
      const now = target ?? view
      const [x, y] = [at.x * now.k + now.x, at.y * now.k + now.y]
      const w = size.width - (y < rightTo ? right : 0)
      const inside = (value: number, max: number) => Math.max(EDGE, Math.min(max - EDGE, value))
      const [dx, dy] = [inside(x, w) - x, inside(y, size.height - bottom) - y]
      if (dx || dy) goTo({ ...now, x: now.x + dx, y: now.y + dy })
    },
    destroy() {
      cancelAnimationFrame(raf)
      watcher.disconnect()
      canvas.removeEventListener('pointerdown', onDown)
      canvas.removeEventListener('pointermove', onMove)
      canvas.removeEventListener('pointerup', onUp)
      canvas.removeEventListener('pointercancel', onUp)
      canvas.removeEventListener('pointerleave', onLeave)
    },
  }
}

export type Stage = ReturnType<typeof createStage>
