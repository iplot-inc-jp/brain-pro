// ナレッジグラフを canvas に描く。何をどの濃さで描くかは stage が決める。

import type { View } from '@/components/diagram/view-zoom'
import { labelOpacity, type GraphDot, type GraphLine, type Point } from './knowledge-graph-scene'
import type { GraphSettings } from './knowledge-graph-settings'

const BACKGROUND = '#12151c'
const LINE = '#8c98b0'
const NAME = '#c6cedd'
const NAME_LIT = '#f4f6fb'

/** 描く点。level は 0 = 薄く、1 = ふつう、2 = 光らせる */
export interface DrawnDot {
  dot: GraphDot
  at: Point
  level: number
  /** 出てくるときに、だんだん濃くする */
  shown: number
  /** 名前の濃さ */
  name: number
}
export interface DrawnLine {
  line: GraphLine
  a: DrawnDot
  b: DrawnDot
  level: number
}

export interface Frame {
  width: number
  height: number
  view: View
  /** 大きい点が先 */
  dots: DrawnDot[]
  lines: DrawnLine[]
  settings: GraphSettings
  font: string
  /** 光らせている中心。マウスを載せた点か、選んだ点 */
  focus: string | null
  /** 光らせる線の色。中心が無くなっても、消えるまで前の色を使う */
  tint: string
  /** 白い輪で囲む点 */
  rings: Set<string>
}

/** 画面での点の半径。拡大しても、点は間隔ほどには大きくしない */
export const screenRadius = (dot: GraphDot, zoom: number, settings: GraphSettings) =>
  Math.max(1.2, dot.radius * (settings.dotSize / 100) * (zoom < 1 ? zoom ** 0.7 : Math.sqrt(zoom)))

const mix = (from: number, to: number, t: number) => from + (to - from) * t
const nameSize = (dot: GraphDot, zoom: number) => (11 + Math.min(3, dot.radius / 6)) * Math.min(1.25, Math.max(1, zoom ** 0.3))

/** 文字のおおよその幅（全角を1、半角を0.56とする） */
function textWidth(text: string, size: number): number {
  let units = 0
  for (const ch of Array.from(text)) units += ch.charCodeAt(0) < 0x100 ? 0.56 : 1
  return units * size
}
const shorten = (text: string) => (Array.from(text).length > 18 ? `${Array.from(text).slice(0, 17).join('')}…` : text)
export const nameOf = (dot: GraphDot) => (dot.kind === 'TAG' ? `#${dot.label}` : dot.label)

interface Box {
  x: number
  y: number
  w: number
  h: number
}
const hits = (a: Box, b: Box) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h

/** 名前をそれぞれ、どの濃さで出すか。重なる名前は、大きい点を残して隠す */
export function nameTargets({ width, height, view, dots, settings, focus }: Frame, near: Set<string> | undefined): Map<DrawnDot, number> {
  const targets = new Map<DrawnDot, number>()
  const taken: Box[] = []
  const rank = (d: DrawnDot) => (d.dot.id === focus ? 0 : near?.has(d.dot.id) ? 1 : 2)
  for (const d of focus ? [...dots].sort((a, b) => rank(a) - rank(b)) : dots) {
    const lit = d.dot.id === focus || d.level > 1.2
    const wanted = lit ? 1 : d.level < 0.5 ? 0 : labelOpacity(view.k, d.dot.radius, settings.labelZoom / 100)
    if (wanted === 0) continue
    const x = d.at.x * view.k + view.x
    const y = d.at.y * view.k + view.y
    if (x < -80 || y < -40 || x > width + 80 || y > height + 20) continue
    const size = nameSize(d.dot, view.k)
    const w = textWidth(shorten(nameOf(d.dot)), size)
    const box = { x: x - w / 2 - 3, y: y + screenRadius(d.dot, view.k, settings) + 2, w: w + 6, h: size * (d.dot.id === focus ? 2.6 : 1.3) }
    if (d.dot.id !== focus && taken.some((other) => hits(box, other))) continue
    taken.push(box)
    targets.set(d, wanted)
  }
  return targets
}

const glows = new Map<string, HTMLCanvasElement>()
/** 点のまわりの、ぼんやりした光。色ごとに1度だけ作る */
function glowOf(color: string): HTMLCanvasElement {
  const made = glows.get(color)
  if (made) return made
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 64
  const ctx = canvas.getContext('2d')
  if (ctx) {
    const gradient = ctx.createRadialGradient(32, 32, 0, 32, 32, 32)
    gradient.addColorStop(0, 'rgba(255,255,255,1)')
    gradient.addColorStop(0.35, 'rgba(255,255,255,0.35)')
    gradient.addColorStop(1, 'rgba(255,255,255,0)')
    ctx.fillStyle = gradient
    ctx.fillRect(0, 0, 64, 64)
    ctx.globalCompositeOperation = 'source-in'
    ctx.fillStyle = color
    ctx.fillRect(0, 0, 64, 64)
  }
  glows.set(color, canvas)
  return canvas
}

function arrow(ctx: CanvasRenderingContext2D, from: Point, to: Point, radius: number, size: number) {
  const length = Math.hypot(to.x - from.x, to.y - from.y)
  if (length < radius + size * 2) return
  const [ux, uy] = [(to.x - from.x) / length, (to.y - from.y) / length]
  const [tx, ty] = [to.x - ux * (radius + 1.5), to.y - uy * (radius + 1.5)]
  ctx.moveTo(tx, ty)
  ctx.lineTo(tx - ux * size - uy * size * 0.45, ty - uy * size + ux * size * 0.45)
  ctx.lineTo(tx - ux * size + uy * size * 0.45, ty - uy * size - ux * size * 0.45)
  ctx.closePath()
}

function pill(ctx: CanvasRenderingContext2D, { x, y, w, h }: Box) {
  ctx.fillStyle = BACKGROUND
  ctx.beginPath()
  ctx.roundRect(x, y, w, h, 4)
  ctx.fill()
}

export function drawFrame(ctx: CanvasRenderingContext2D, frame: Frame) {
  const { width, height, view, dots, lines, settings, font, focus, tint, rings } = frame
  const { k } = view
  const place = (d: DrawnDot): Point => ({ x: d.at.x * k + view.x, y: d.at.y * k + view.y })
  const radiusOf = (d: DrawnDot) => screenRadius(d.dot, k, settings)
  /** 点と名前が占める場所 */
  const boxesOf = (d: DrawnDot): Box[] => {
    const { x, y } = place(d)
    const r = radiusOf(d)
    const size = nameSize(d.dot, k)
    const w = d.name > 0.02 ? textWidth(shorten(nameOf(d.dot)), size) : 0
    return [{ x: x - r - 2, y: y - r - 2, w: r * 2 + 4, h: r * 2 + 4 }, { x: x - w / 2, y: y + r + 4, w, h: size * (d.dot.id === focus ? 2.6 : 1.2) }]
  }
  const thick = (settings.lineWidth / 100) * Math.min(1.4, Math.max(0.6, Math.sqrt(k)))
  const arrowSize = 5 + thick * 2

  ctx.clearRect(0, 0, width, height)
  ctx.lineCap = 'round'

  // ===== 線。同じ濃さのものをまとめて引く =====
  const groups = new Map<number, [Point, Point, number][]>()
  const bright: { l: DrawnLine; a: Point; b: Point }[] = []
  for (const l of lines) {
    const [a, b] = [place(l.a), place(l.b)]
    if (Math.max(a.x, b.x) < 0 || Math.max(a.y, b.y) < 0 || Math.min(a.x, b.x) > width || Math.min(a.y, b.y) > height) continue
    if (l.level > 1.05) {
      bright.push({ l, a, b })
      continue
    }
    const alpha = Math.round(mix(0.05, l.line.mention ? 0.18 : 0.3, l.level) * Math.min(l.a.shown, l.b.shown) * 50) / 50
    const group = groups.get(alpha)
    if (group) group.push([a, b, radiusOf(l.b)])
    else groups.set(alpha, [[a, b, radiusOf(l.b)]])
  }
  ctx.strokeStyle = ctx.fillStyle = LINE
  ctx.lineWidth = thick
  groups.forEach((group, alpha) => {
    if (alpha === 0) return
    ctx.globalAlpha = alpha
    ctx.beginPath()
    for (const [a, b] of group) {
      ctx.moveTo(a.x, a.y)
      ctx.lineTo(b.x, b.y)
    }
    ctx.stroke()
    if (!settings.arrows) return
    ctx.globalAlpha = Math.min(1, alpha * 1.8)
    ctx.beginPath()
    for (const [a, b, radius] of group) arrow(ctx, a, b, radius, arrowSize)
    ctx.fill()
  })
  const drawDot = (d: DrawnDot) => {
    const { x, y } = place(d)
    const r = radiusOf(d) * mix(0.4, 1, d.shown) * (d.dot.id === focus ? mix(1, 1.15, Math.max(0, d.level - 1)) : 1)
    if (x < -r * 4 || y < -r * 4 || x > width + r * 4 || y > height + r * 4) return
    const lit = Math.max(0, d.level - 1)
    const strength = mix(0.14, 1, Math.min(1, d.level)) * d.shown
    if (r > 4 || lit > 0) {
      const size = r * mix(2.6, 3.8, lit)
      ctx.globalAlpha = mix(0.22, 0.5, lit) * strength
      ctx.drawImage(glowOf(d.dot.color), x - size, y - size, size * 2, size * 2)
    }
    const disc = (radius: number, color: string, alpha: number) => {
      ctx.globalAlpha = alpha
      ctx.fillStyle = color
      ctx.beginPath()
      ctx.arc(x, y, radius, 0, Math.PI * 2)
      ctx.fill()
    }
    if (strength < 1) disc(r, BACKGROUND, 1) // 薄い点に、線が透けないように
    disc(r, d.dot.color, strength)
    // 置いて固定した点は、真ん中を抜く
    if (d.dot.fixed && r > 3) disc(Math.max(1, r * 0.22), BACKGROUND, 0.75)
    if (rings.has(d.dot.id)) {
      ctx.globalAlpha = 0.9
      ctx.strokeStyle = '#ffffff'
      ctx.lineWidth = 1.5
      ctx.beginPath()
      ctx.arc(x, y, r + 3.5, 0, Math.PI * 2)
      ctx.stroke()
    }
  }

  // ===== 薄い点、光らせた線、ほかの点の順に重ねる。それぞれ大きい点を上に出す =====
  for (let i = dots.length - 1; i >= 0; i--) if (dots[i].level < 0.9) drawDot(dots[i])
  for (const { l, a, b } of bright) {
    ctx.globalAlpha = mix(0.3, 0.85, l.level - 1)
    ctx.strokeStyle = ctx.fillStyle = tint
    ctx.lineWidth = thick * mix(1, 1.5, l.level - 1)
    ctx.beginPath()
    ctx.moveTo(a.x, a.y)
    ctx.lineTo(b.x, b.y)
    ctx.stroke()
    if (l.line.mention) continue
    ctx.beginPath()
    arrow(ctx, a, b, radiusOf(l.b), arrowSize + 1)
    ctx.fill()
  }
  for (let i = dots.length - 1; i >= 0; i--) if (dots[i].level >= 0.9) drawDot(dots[i])

  // ===== 名前 =====
  ctx.textAlign = 'center'
  ctx.textBaseline = 'top'
  ctx.lineJoin = 'round'
  ctx.lineWidth = 3
  ctx.strokeStyle = BACKGROUND
  for (const d of dots) {
    if (d.name < 0.02 || d.dot.id === focus) continue
    const { x, y } = place(d)
    if (x < -80 || y < -40 || x > width + 80 || y > height + 20) continue
    const size = nameSize(d.dot, k)
    const top = y + radiusOf(d) + 4
    const text = shorten(nameOf(d.dot))
    ctx.globalAlpha = d.name * d.shown * mix(0.85, 1, Math.max(0, d.level - 1))
    ctx.fillStyle = d.level > 1.2 ? NAME_LIT : NAME
    ctx.font = `${size}px ${font}`
    ctx.strokeText(text, x, top) // 点や線に重なっても読めるように、背景の色で縁取る
    ctx.fillText(text, x, top)
  }

  // ===== 中心の名前。種類と件数を添えて、大きめに出す =====
  const focused = dots.find((d) => d.dot.id === focus)
  if (focused) {
    const { x, y } = place(focused)
    const size = nameSize(focused.dot, k) + 1.5
    const top = y + radiusOf(focused) * 1.15 + 6
    ctx.globalAlpha = focused.name
    ctx.lineWidth = 5
    const write = (text: string, at: number, color: string, style: string) => {
      ctx.fillStyle = color
      ctx.font = `${style} ${font}`
      ctx.strokeText(text, x, at)
      ctx.fillText(text, x, at)
    }
    write(focused.dot.note, top + size + 4, '#93a0b6', '10.5px')
    write(nameOf(focused.dot), top, NAME_LIT, `600 ${size}px`)
  }

  // ===== 光らせた線の言葉。重なるものは出さない =====
  ctx.textBaseline = 'middle'
  const taken = bright.length > 0 ? dots.filter((d) => d.level > 1.2).flatMap(boxesOf) : []
  for (const { l, a, b } of bright) {
    if (!l.line.label) continue
    const text = shorten(l.line.label)
    const w = textWidth(text, 10.5) + 8
    const box = { x: (a.x + b.x) / 2 - w / 2, y: (a.y + b.y) / 2 - 8, w, h: 16 }
    if (Math.hypot(b.x - a.x, b.y - a.y) < w * 0.8 || taken.some((other) => hits(box, other))) continue
    taken.push(box)
    ctx.globalAlpha = (l.level - 1) * 0.9
    pill(ctx, box)
    ctx.globalAlpha = l.level - 1
    ctx.fillStyle = '#aeb9cd'
    ctx.font = `10.5px ${font}`
    ctx.fillText(text, (a.x + b.x) / 2, (a.y + b.y) / 2 + 0.5)
  }
  ctx.globalAlpha = 1
}
