// 点どうしの引き合い・押し合いの計算。描画には触れない。

import {
  forceCollide,
  forceLink,
  forceManyBody,
  forceSimulation,
  forceX,
  forceY,
  type SimulationLinkDatum,
  type SimulationNodeDatum,
} from 'd3-force'
import type { GraphScene, Point } from './knowledge-graph-scene'
import type { GraphSettings } from './knowledge-graph-settings'

interface Body extends SimulationNodeDatum {
  id: string
  x: number
  y: number
  radius: number
  /** 隠れている文書。出てくるものを引くだけで、場所は取らない */
  ghost: boolean
  /** 置いた場所。そこへ少しずつ寄せる */
  home: Point | null
  held: boolean
}
interface Spring extends SimulationLinkDatum<Body> {
  weak: boolean
}

/** 点が多いときに、遠くまで計算しすぎないようにする */
const FAR = 900
/** 並びに関わる設定。ほかの設定を変えても、点は動かさない */
const STRENGTHS = ['center', 'repel', 'link', 'distance', 'dotSize'] as const

export function createForces(initial: GraphSettings) {
  let settings = initial
  /** 一度出したものは、隠しても場所を覚えておく */
  const bodies = new Map<string, Body>()
  let count = new Map<Body, number>()

  const link = forceLink<Body, Spring>()
    .distance((l) => settings.distance + (l.source as Body).radius + (l.target as Body).radius)
    .strength((l) => {
      const ends = Math.min(count.get(l.source as Body) ?? 1, count.get(l.target as Body) ?? 1)
      return (settings.link / 50) * (l.weak ? 0.06 : 1 / Math.max(1.2, ends))
    })
  const charge = forceManyBody<Body>().distanceMax(FAR).strength((b) => (b.ghost ? 0 : -settings.repel * 2.2 * (0.4 + b.radius / 8)))
  const collide = forceCollide<Body>((b) => (b.ghost ? 0 : (b.radius * settings.dotSize) / 100 + 4)).strength(0.8)
  const middleX = forceX<Body>()
  const middleY = forceY<Body>()
  const simulation = forceSimulation<Body>()
    .force('link', link)
    .force('charge', charge)
    .force('collide', collide)
    .force('x', middleX)
    .force('y', middleY)
    .velocityDecay(0.35)
    .stop()

  const tune = () => {
    const pull = settings.center / 700
    middleX.strength((b) => (b.ghost ? 0 : pull))
    middleY.strength((b) => (b.ghost ? 0 : pull))
    link.links(link.links())
    charge.strength(charge.strength())
    collide.radius(collide.radius())
  }
  const warm = (alpha: number) => {
    if (simulation.alpha() < alpha) simulation.alpha(alpha)
  }
  /** 置いた点を、置いた場所へ寄せる。まだ離れていれば true */
  const goHome = () => {
    let away = false
    for (const b of simulation.nodes()) {
      if (!b.home || b.held) continue
      const [dx, dy] = [b.home.x - b.x, b.home.y - b.y]
      const near = Math.hypot(dx, dy) < 0.5
      b.fx = near ? b.home.x : b.x + dx * 0.2
      b.fy = near ? b.home.y : b.y + dy * 0.2
      if (!near) away = true
    }
    return away
  }

  return {
    at: (id: string): Point | undefined => bodies.get(id),

    /** 出すものが変わったとき */
    update({ dots, lines, pulls }: Pick<GraphScene, 'dots' | 'lines' | 'pulls'>) {
      const first = bodies.size === 0
      const shown: Body[] = []
      const isNew: Body[] = []
      const body = (id: string, radius: number, ghost: boolean, home: Point | null) => {
        let b = bodies.get(id)
        if (!b) {
          b = { id, x: home?.x ?? NaN, y: home?.y ?? NaN, radius, ghost, home, held: false }
          bodies.set(id, b)
          isNew.push(b)
        }
        if (b.home && !home && !b.held) b.fx = b.fy = null
        Object.assign(b, { radius, ghost, home })
        shown.push(b)
      }
      for (const dot of dots) body(dot.id, dot.radius, false, dot.fixed)
      for (const id of Array.from(new Set(pulls.map((p) => p.from)))) body(id, 0, true, null)

      // 後から出てきたものは、つながる相手の近くから始める
      if (!first) {
        const springs = [...lines, ...pulls]
        isNew.forEach((b, i) => {
          if (Number.isFinite(b.x)) return
          const near = springs
            .flatMap(({ from, to }) => (from === b.id ? [to] : to === b.id ? [from] : []))
            .map((id) => bodies.get(id))
            .find((other) => other && Number.isFinite(other.x))
          if (near) Object.assign(b, { x: near.x + 24 * Math.cos(i * 2.4), y: near.y + 24 * Math.sin(i * 2.4) })
        })
      }
      simulation.nodes(shown)

      const springs: Spring[] = [
        ...lines.map((l) => ({ source: bodies.get(l.from)!, target: bodies.get(l.to)!, weak: false })),
        ...pulls.map((p) => ({ source: bodies.get(p.from)!, target: bodies.get(p.to)!, weak: true })),
      ]
      count = new Map()
      for (const { source, target } of springs) for (const b of [source, target] as Body[]) count.set(b, (count.get(b) ?? 0) + 1)
      link.links(springs)

      // 置いた点が多いほど、置いた点の真ん中に寄せる
      const homes = dots.flatMap((d) => d.fixed ?? [])
      middleX.x(homes.reduce((sum, p) => sum + p.x, 0) / Math.max(1, dots.length))
      middleY.y(homes.reduce((sum, p) => sum + p.y, 0) / Math.max(1, dots.length))
      tune()
      warm(first ? 1 : 0.35)
    },

    setSettings(next: GraphSettings) {
      const changed = STRENGTHS.some((key) => next[key] !== settings[key])
      settings = next
      if (!changed) return
      tune()
      warm(0.5)
    },

    /** 1歩だけ進める。まだ動くなら true */
    step(): boolean {
      const away = goHome()
      if (!away && simulation.alpha() < simulation.alphaMin() && simulation.alphaTarget() === 0) return false
      simulation.tick()
      return true
    },

    grab(id: string) {
      const b = bodies.get(id)
      if (!b) return
      b.held = true
      simulation.alphaTarget(0.25)
    },
    pull(id: string, to: Point) {
      const b = bodies.get(id)
      if (b?.held) Object.assign(b, { x: to.x, y: to.y, fx: to.x, fy: to.y })
    },
    /** 放す。place を渡すと、そこに置く */
    release(id: string, place?: Point) {
      const b = bodies.get(id)
      if (!b) return
      b.held = false
      if (place) b.home = place
      if (!b.home) b.fx = b.fy = null
      simulation.alphaTarget(0)
      warm(0.35)
    },
  }
}
