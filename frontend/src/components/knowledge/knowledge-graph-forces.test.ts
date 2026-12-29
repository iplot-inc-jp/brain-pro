import { describe, expect, it } from 'vitest'
import { createForces } from './knowledge-graph-forces'
import type { GraphDot } from './knowledge-graph-scene'
import { DEFAULT_SETTINGS } from './knowledge-graph-settings'

const dot = (id: string, over: Partial<GraphDot> = {}): GraphDot =>
  ({ id, kind: 'ENTITY', label: id, note: '', color: '#fff', radius: 5, fixed: null, ...over })
const line = (from: string, to: string) => ({ id: `${from}-${to}`, from, to, label: null, mention: false })
const scene = (dots: GraphDot[], lines: ReturnType<typeof line>[] = [], pulls: { from: string; to: string }[] = []) =>
  ({ dots, lines, pulls, neighbors: new Map() })
const gap = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.hypot(a.x - b.x, a.y - b.y)
/** 止まるまで動かす */
const settle = (f: ReturnType<typeof createForces>) => {
  let count = 0
  while (f.step() && count < 2000) count++
  return count
}

describe('点の動き', () => {
  it('動いて、いつか止まる。点どうしは重ならない', () => {
    const f = createForces(DEFAULT_SETTINGS)
    const dots = Array.from({ length: 40 }, (_, i) => dot(`n${i}`))
    f.update(scene(dots, dots.slice(1).map((d) => line('n0', d.id))))
    expect(settle(f)).toBeLessThan(1000)
    const at = dots.map((d) => f.at(d.id)!)
    for (let i = 0; i < at.length; i++) for (let j = i + 1; j < at.length; j++) expect(gap(at[i], at[j])).toBeGreaterThan(9)
  })

  it('置いた点は動かず、置いていない点だけが動く', () => {
    const f = createForces(DEFAULT_SETTINGS)
    f.update(scene([dot('a', { fixed: { x: 100, y: 50 } }), dot('b')], [line('a', 'b')]))
    settle(f)
    expect(f.at('a')).toMatchObject({ x: 100, y: 50 })
    expect(gap(f.at('a')!, f.at('b')!)).toBeLessThan(200)
  })

  it('点を引くと、つながった点が付いてくる。つながりのない点は、ほとんど動かない', () => {
    const f = createForces(DEFAULT_SETTINGS)
    f.update(scene([dot('a'), dot('b'), dot('c')], [line('a', 'b')]))
    settle(f)
    const [b, c] = [{ ...f.at('b')! }, { ...f.at('c')! }]
    const to = { x: f.at('a')!.x + 600, y: f.at('a')!.y }
    f.grab('a')
    for (let i = 0; i < 200; i++) {
      f.pull('a', to)
      f.step()
    }
    expect(f.at('a')).toMatchObject(to)
    expect(gap(b, f.at('b')!)).toBeGreaterThan(200)
    expect(gap(b, f.at('b')!)).toBeGreaterThan(gap(c, f.at('c')!) * 2)
  })

  it('放した点は、置いた場所があればそこへ、無ければ元のあたりへ戻る', () => {
    const f = createForces(DEFAULT_SETTINGS)
    f.update(scene([dot('a', { fixed: { x: 0, y: 0 } }), dot('b')], [line('a', 'b')]))
    settle(f)
    for (const id of ['a', 'b']) {
      f.grab(id)
      f.pull(id, { x: 900, y: 0 })
      f.step()
      f.release(id)
    }
    settle(f)
    expect(f.at('a')!.x).toBeCloseTo(0, 0)
    expect(gap(f.at('a')!, f.at('b')!)).toBeLessThan(250)
  })

  it('置いた場所が変わると、そこへ動く。消えると、また自由に動く', () => {
    const f = createForces(DEFAULT_SETTINGS)
    const at = (fixed: GraphDot['fixed']) => scene([dot('a', { fixed }), dot('b')], [line('a', 'b')])
    f.update(at({ x: 0, y: 0 }))
    settle(f)
    f.update(at({ x: 300, y: 0 }))
    settle(f)
    expect(f.at('a')!.x).toBeCloseTo(300, 0)
    f.update(at(null))
    settle(f)
    expect(Math.abs(f.at('a')!.x)).toBeLessThan(200)
  })

  it('隠して出し直した点は、前にいた場所に戻る', () => {
    const f = createForces(DEFAULT_SETTINGS)
    f.update(scene([dot('a'), dot('b')], [line('a', 'b')]))
    settle(f)
    const before = { ...f.at('b')! }
    f.update(scene([dot('a')]))
    f.update(scene([dot('a'), dot('b')], [line('a', 'b')]))
    expect(f.at('b')).toMatchObject({ x: before.x, y: before.y })
  })

  it('隠れた文書も、出てくるものどうしを近くに集める', () => {
    const f = createForces(DEFAULT_SETTINGS)
    const dots = Array.from({ length: 12 }, (_, i) => dot(`n${i}`))
    f.update(scene(dots, [], dots.map((d, i) => ({ from: i % 2 ? 'odd' : 'even', to: d.id }))))
    settle(f)
    const at = dots.map((d) => f.at(d.id)!)
    const mean = (pairs: [number, number][]) => pairs.reduce((sum, [i, j]) => sum + gap(at[i], at[j]), 0) / pairs.length
    const same: [number, number][] = []
    const other: [number, number][] = []
    for (let i = 0; i < 12; i++) for (let j = i + 1; j < 12; j++) (i % 2 === j % 2 ? same : other).push([i, j])
    expect(mean(same)).toBeLessThan(mean(other))
  })

  it('力の設定を変えると並びが変わる。色や線の設定では動かない', () => {
    const f = createForces(DEFAULT_SETTINGS)
    f.update(scene([dot('a'), dot('b')], [line('a', 'b')]))
    settle(f)
    const before = gap(f.at('a')!, f.at('b')!)
    f.setSettings({ ...DEFAULT_SETTINGS, arrows: true })
    expect(f.step()).toBe(false)
    f.setSettings({ ...DEFAULT_SETTINGS, distance: 200 })
    settle(f)
    expect(gap(f.at('a')!, f.at('b')!)).toBeGreaterThan(before + 50)
  })
})
