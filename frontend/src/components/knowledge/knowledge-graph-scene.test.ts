import { describe, expect, it } from 'vitest'
import type { KnowledgeDocument, KnowledgeNode } from '@/lib/knowledge'
import { buildScene, dotRadius, labelOpacity, toDrawn, toSaved, withinSteps, type GraphData } from './knowledge-graph-scene'
import { DEFAULT_SETTINGS } from './knowledge-graph-settings'

const node = (id: string, over: Partial<KnowledgeNode> = {}) =>
  ({ id, label: id, type: 'ENTITY', entityKind: 'SYSTEM', color: null, positionX: null, positionY: null, mentionCount: 1, ...over }) as KnowledgeNode
const doc = (id: string, over: Partial<KnowledgeDocument> = {}) =>
  ({ id, title: id, positionX: null, positionY: null, ...over }) as KnowledgeDocument
const line = (from: string, to: string) => ({ id: `${from}-${to}`, fromNodeId: from, toNodeId: to, label: '渡す' })
const data = (over: Partial<GraphData>): GraphData => ({ nodes: [], relations: [], documents: [], mentions: [], ...over })
const ids = (scene: { dots: { id: string }[] }) => scene.dots.map((d) => d.id)

describe('点の大きさ', () => {
  it('つながりが多いほど大きく、上限で止まる', () => {
    expect(dotRadius(1)).toBeGreaterThan(dotRadius(0))
    expect(dotRadius(20)).toBeGreaterThan(dotRadius(5))
    expect(dotRadius(5000)).toBe(dotRadius(9000))
  })

  it('同じ相手との線が何本あっても、つながりは1つと数える', () => {
    const { dots } = buildScene(
      data({ nodes: [node('a'), node('b')], relations: [line('a', 'b'), { ...line('b', 'a'), id: 'x' }] }),
      DEFAULT_SETTINGS,
    )
    expect(dots[0].radius).toBe(dotRadius(1))
  })
})

describe('名前の濃さ', () => {
  it('決めた倍率より小さいと出ず、大きいと出る。境目では薄く出る', () => {
    expect(labelOpacity(0.5, 5, 1)).toBe(0)
    expect(labelOpacity(2, 5, 1)).toBe(1)
    expect(labelOpacity(1, 5, 1)).toBeGreaterThan(0)
    expect(labelOpacity(1, 5, 1)).toBeLessThan(1)
  })

  it('大きい点の名前は、小さい倍率から出る', () => {
    expect(labelOpacity(0.5, 18, 1)).toBe(1)
  })
})

describe('図に出すもの', () => {
  const all = data({
    nodes: [node('a'), node('b', { entityKind: 'ORG' }), node('t', { type: 'TAG', entityKind: null }), node('alone')],
    relations: [line('a', 'b'), line('a', 'gone')],
    documents: [doc('d')],
    mentions: [{ documentId: 'd', nodeId: 't' }, { documentId: 'd', nodeId: 'a' }],
  })

  it('相手の無い線は出さない。文書は、出すまで隠れている', () => {
    const scene = buildScene(all, DEFAULT_SETTINGS)
    expect(ids(scene)).toEqual(['a', 'b', 't', 'alone'])
    expect(scene.lines.map((l) => l.id)).toEqual(['a-b'])
    // 隠れた文書は、同じ文書に出るものを近くに集めるためだけに使う
    expect(scene.pulls).toEqual([{ from: 'd', to: 't' }, { from: 'd', to: 'a' }])
  })

  it('文書を出すと、出てくるものと線でつながる', () => {
    const scene = buildScene(all, { ...DEFAULT_SETTINGS, showDocuments: true })
    expect(ids(scene)).toContain('d')
    expect(scene.lines.filter((l) => l.mention)).toHaveLength(2)
    expect(scene.neighbors.get('d')).toEqual(new Set(['t', 'a']))
    expect(scene.pulls).toEqual([])
  })

  it('種類で隠せる。つながりのないものも隠せる', () => {
    expect(ids(buildScene(all, { ...DEFAULT_SETTINGS, showTags: false, excludedKinds: ['ORG'] }))).toEqual(['a', 'alone'])
    expect(ids(buildScene(all, { ...DEFAULT_SETTINGS, showEntities: false }))).toEqual(['t'])
    expect(ids(buildScene(all, { ...DEFAULT_SETTINGS, showOrphans: false }))).toEqual(['a', 'b'])
  })

  it('選んだものから、決めた段階までに絞れる', () => {
    const chain = data({ nodes: ['a', 'b', 'c', 'd'].map((id) => node(id)), relations: [line('a', 'b'), line('b', 'c'), line('c', 'd')] })
    expect(ids(buildScene(chain, DEFAULT_SETTINGS, { id: 'a', steps: 1 }))).toEqual(['a', 'b'])
    expect(ids(buildScene(chain, DEFAULT_SETTINGS, { id: 'a', steps: 2 }))).toEqual(['a', 'b', 'c'])
    // 中心が無くなったら、全体を出す
    expect(ids(buildScene(chain, DEFAULT_SETTINGS, { id: 'gone', steps: 1 }))).toHaveLength(4)
  })

  it('輪になっていても、段階は1度だけたどる', () => {
    const neighbors = new Map([['a', new Set(['b', 'c'])], ['b', new Set(['a', 'c'])], ['c', new Set(['a', 'b'])]])
    expect(Array.from(withinSteps(neighbors, 'a', 3)).sort()).toEqual(['a', 'b', 'c'])
  })
})

describe('保存した位置', () => {
  it('図の位置に直して、元に戻せる', () => {
    const saved = toSaved({ x: 123.4, y: -56.7 })
    expect(toDrawn(saved.x, saved.y).x).toBeCloseTo(123.4, 0)
    expect(toDrawn(saved.x, saved.y).y).toBeCloseTo(-56.7, 0)
  })

  it('前の図で隣どうしに並べた箱は、離れすぎず、重ならない', () => {
    const { dots } = buildScene(
      data({ nodes: [node('a', { positionX: 0, positionY: 0 }), node('b', { positionX: 192, positionY: 0 }), node('c', { positionX: 0, positionY: 88 })] }),
      DEFAULT_SETTINGS,
    )
    const gap = (i: number, j: number) => Math.hypot(dots[i].fixed!.x - dots[j].fixed!.x, dots[i].fixed!.y - dots[j].fixed!.y)
    for (const [i, j] of [[0, 1], [0, 2]]) {
      expect(gap(i, j)).toBeGreaterThan(50)
      expect(gap(i, j)).toBeLessThan(110)
    }
  })

  it('同じ場所に置いてあるものは、少しずらして出す。何度作っても同じ場所になる', () => {
    const same = data({ nodes: ['a', 'b', 'c'].map((id) => node(id, { positionX: 0, positionY: 0 })) })
    const at = () => buildScene(same, DEFAULT_SETTINGS).dots.map((d) => d.fixed!)
    const [a, b, c] = at()
    for (const [p, q] of [[a, b], [b, c], [a, c]]) expect(Math.hypot(p.x - q.x, p.y - q.y)).toBeGreaterThan(dotRadius(0) * 2)
    expect(at()).toEqual([a, b, c])
  })

  it('片方しか値が無い位置は、置いていないものとして扱う', () => {
    expect(buildScene(data({ nodes: [node('a', { positionX: 5 })] }), DEFAULT_SETTINGS).dots[0].fixed).toBeNull()
  })
})
