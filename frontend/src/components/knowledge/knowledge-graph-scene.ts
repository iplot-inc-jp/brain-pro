// ナレッジグラフの中身（nodes / relations / documents / mentions）から、図に出す点と線を作る。

import type { KnowledgeDocument, KnowledgeEdge, KnowledgeNode } from '@/lib/knowledge'
import { ENTITY_KIND_LABEL, kindColorOnDark, nodeColorOnDark } from './knowledge-graph-colors'
import type { GraphSettings } from './knowledge-graph-settings'

export interface Point {
  x: number
  y: number
}

export interface GraphData {
  nodes: KnowledgeNode[]
  relations: Pick<KnowledgeEdge, 'id' | 'fromNodeId' | 'toNodeId' | 'label'>[]
  documents: KnowledgeDocument[]
  /** どの文書に、どのノードが出てくるか */
  mentions: { documentId: string; nodeId: string }[]
}

/** 図の点。タグ・実体・文書のどれか */
export interface GraphDot {
  id: string
  kind: 'TAG' | 'ENTITY' | 'DOCUMENT'
  label: string
  /** 名前の下に小さく出す、種類と件数 */
  note: string
  color: string
  radius: number
  /** 人が置いた場所。null なら自由に動く */
  fixed: Point | null
}

export interface GraphLine {
  id: string
  from: string
  to: string
  label: string | null
  /** 文書と、そこに出てくるものをつなぐ線 */
  mention: boolean
}

export interface GraphScene {
  dots: GraphDot[]
  lines: GraphLine[]
  neighbors: Map<string, Set<string>>
  /** 隠れている文書が、出てくるものを弱く引く力。線は描かない */
  pulls: { from: string; to: string }[]
}

/** 選んだものの周りだけを出すときの、中心と段階 */
export interface LocalView {
  id: string
  steps: number
}

/** つながりの数 → 点の半径 */
export const dotRadius = (links: number) => Math.min(22, 2.5 + 2 * Math.sqrt(links))

/** 名前の濃さ。threshold は名前が出はじめる倍率で、大きい点ほど小さい倍率から出す */
export function labelOpacity(zoom: number, radius: number, threshold: number): number {
  const from = threshold / Math.max(1, radius / 6) ** 1.4
  return Math.min(1, Math.max(0, (zoom / from - 0.85) / 0.25))
}

function neighborsOf(lines: { from: string; to: string }[]): Map<string, Set<string>> {
  const neighbors = new Map<string, Set<string>>()
  const add = (a: string, b: string) => {
    const set = neighbors.get(a)
    if (set) set.add(b)
    else neighbors.set(a, new Set([b]))
  }
  for (const { from, to } of lines) {
    add(from, to)
    add(to, from)
  }
  return neighbors
}

/** start から steps 段階までに届くもの（start を含む） */
export function withinSteps(neighbors: Map<string, Set<string>>, start: string, steps: number): Set<string> {
  const found = new Set([start])
  let edge = [start]
  for (let step = 0; step < steps; step++) {
    const next: string[] = []
    for (const id of edge) {
      neighbors.get(id)?.forEach((other) => {
        if (found.has(other)) return
        found.add(other)
        next.push(other)
      })
    }
    edge = next
  }
  return found
}

// 保存する位置は、前の図の箱（168×64）の左上。横に広い並びだったので、縦横で違う割合で縮める
const BOX = { w: 168, h: 64 }
const SHRINK = { x: 0.45, y: 0.8 }

export const toDrawn = (x: number, y: number): Point => ({ x: (x + BOX.w / 2) * SHRINK.x, y: (y + BOX.h / 2) * SHRINK.y })
export const toSaved = ({ x, y }: Point): Point => ({ x: Math.round(x / SHRINK.x - BOX.w / 2), y: Math.round(y / SHRINK.y - BOX.h / 2) })

const placeOf = ({ positionX: x, positionY: y }: { positionX: number | null; positionY: number | null }) =>
  Number.isFinite(x) && Number.isFinite(y) ? toDrawn(x!, y!) : null

/** 置いた場所が重なっているものを、渦巻き状に少しずつずらす（保存した値は変えない） */
function separate(dots: GraphDot[]) {
  const placed: { at: Point; radius: number }[] = []
  for (const dot of dots.filter((d) => d.fixed).sort((a, b) => (a.id < b.id ? -1 : 1))) {
    const { x, y } = dot.fixed!
    const free = (p: Point) => placed.every((o) => Math.hypot(o.at.x - p.x, o.at.y - p.y) >= o.radius + dot.radius + 4)
    let at = { x, y }
    for (let i = 1; !free(at) && i < 500; i++) at = { x: x + 9 * Math.sqrt(i) * Math.cos(i * 2.4), y: y + 9 * Math.sqrt(i) * Math.sin(i * 2.4) }
    dot.fixed = at
    placed.push({ at, radius: dot.radius })
  }
}

export function buildScene(data: GraphData, settings: GraphSettings, local: LocalView | null = null): GraphScene {
  const { nodes, relations, documents, mentions } = data
  const known = new Set([...nodes, ...documents].map(({ id }) => id))
  const all: GraphLine[] = [
    ...relations.map((r) => ({ id: r.id, from: r.fromNodeId, to: r.toNodeId, label: r.label, mention: false })),
    ...mentions.map((m) => ({ id: `${m.documentId}-${m.nodeId}`, from: m.documentId, to: m.nodeId, label: null, mention: true })),
  ].filter(({ from, to }) => from !== to && known.has(from) && known.has(to))
  // 大きさは、隠しているものも含めたつながりの数で決める（絞り込みで変わらないように）
  const links = neighborsOf(all)
  const radius = (id: string) => dotRadius(links.get(id)?.size ?? 0)

  let dots: GraphDot[] = nodes
    .filter((n) => (n.type === 'TAG' ? settings.showTags : settings.showEntities && !settings.excludedKinds.includes(n.entityKind ?? 'OTHER')))
    .map((n) => ({
      id: n.id,
      kind: n.type,
      label: n.label,
      note: `${n.type === 'TAG' ? 'タグ' : ENTITY_KIND_LABEL[n.entityKind ?? 'OTHER'] ?? n.entityKind} · ${n.mentionCount}`,
      color: nodeColorOnDark(n),
      radius: radius(n.id),
      fixed: placeOf(n),
    }))
  if (settings.showDocuments) {
    dots.push(
      ...documents.map((d) => ({
        id: d.id, kind: 'DOCUMENT' as const, label: d.title, note: '文書', color: kindColorOnDark('DOCUMENT'), radius: radius(d.id), fixed: placeOf(d),
      })),
    )
  }

  const keep = (ids: { has: (id: string) => boolean }) => {
    dots = dots.filter((d) => ids.has(d.id))
    const shown = new Set(dots.map((d) => d.id))
    return all.filter(({ from, to }) => shown.has(from) && shown.has(to))
  }
  let lines = keep(known)
  const center = local && dots.some((d) => d.id === local.id) ? local : null
  if (center) lines = keep(withinSteps(neighborsOf(lines), center.id, center.steps))
  if (!settings.showOrphans) {
    const linked = neighborsOf(lines)
    if (center) linked.set(center.id, new Set())
    lines = keep(linked)
  }
  separate(dots)

  const shown = new Set(dots.map((d) => d.id))
  return {
    dots,
    lines,
    neighbors: neighborsOf(lines),
    pulls: settings.showDocuments || center ? [] : all.filter((l) => l.mention && shown.has(l.to)).map(({ from, to }) => ({ from, to })),
  }
}
