// ナレッジグラフのノード配色・ラベルの共有定数（canvas / 詳細パネル / フィルタで共用）。
//   タグ(TAG) = 単色。実体(ENTITY) = entityKind 別色。
//   node.color（手動上書き）があればそれを最優先する。

import type { KnowledgeNode } from '@/lib/knowledge'

/** タグノードの単色。 */
export const TAG_COLOR = '#6366f1' // indigo

/** 実体ノードの entityKind 別色（spec の kind 候補を網羅。未知は OTHER）。 */
export const ENTITY_KIND_COLOR: Record<string, string> = {
  PERSON: '#2563eb', // blue
  SYSTEM: '#0891b2', // cyan
  ORG: '#7c3aed', // violet
  CONCEPT: '#059669', // emerald
  PRODUCT: '#d97706', // amber
  EVENT: '#db2777', // pink
  LOCATION: '#65a30d', // lime
  TERM: '#0d9488', // teal
  OTHER: '#64748b', // slate
}

/** entityKind の日本語ラベル。 */
export const ENTITY_KIND_LABEL: Record<string, string> = {
  PERSON: '人物',
  SYSTEM: 'システム',
  ORG: '組織',
  CONCEPT: '概念',
  PRODUCT: '製品',
  EVENT: 'イベント',
  LOCATION: '場所',
  TERM: '用語',
  OTHER: 'その他',
}

const DEFAULT_ENTITY_COLOR = ENTITY_KIND_COLOR.OTHER

/** entityKind → 色（未知/未設定は OTHER 色）。 */
export function entityKindColor(kind: string | null | undefined): string {
  if (!kind) return DEFAULT_ENTITY_COLOR
  return ENTITY_KIND_COLOR[kind] ?? DEFAULT_ENTITY_COLOR
}

/** ノードの表示色。手動 color > タグ単色 / entityKind 色。 */
export function nodeColor(node: {
  type: string
  entityKind?: string | null
  color?: string | null
}): string {
  if (node.color && node.color.trim() !== '') return node.color
  if (node.type === 'TAG') return TAG_COLOR
  return entityKindColor(node.entityKind)
}

/** 暗い図の上での色。白い画面の色と同じ系統のまま、明るくして見分けやすくする */
const ON_DARK: Record<string, string> = {
  TAG: '#ccd0ff',
  DOCUMENT: '#8d99ae',
  PERSON: '#4a86f0',
  SYSTEM: '#46c6de',
  ORG: '#b276ea',
  CONCEPT: '#3fb878',
  PRODUCT: '#e29a35',
  EVENT: '#ea6a9a',
  LOCATION: '#b4cf4f',
  TERM: '#1fa396',
  OTHER: '#94a3b8',
}

/** 種類（TAG / DOCUMENT / entityKind）→ 暗い図の上での色 */
export const kindColorOnDark = (kind: string): string => ON_DARK[kind] ?? ON_DARK.OTHER

/** 暗い図の上でのノードの色。手で選んだ暗い色は、見えるところまで白を混ぜる */
export function nodeColorOnDark(node: { type: string; entityKind?: string | null; color?: string | null }): string {
  const own = node.color?.trim() ?? ''
  if (own === '') return kindColorOnDark(node.type === 'TAG' ? 'TAG' : node.entityKind ?? 'OTHER')
  const rgb = /^#[0-9a-f]{6}$/i.test(own) ? [1, 3, 5].map((i) => parseInt(own.slice(i, i + 2), 16)) : null
  if (!rgb) return own
  const light = (0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2]) / 255
  const white = Math.max(0, (0.45 - light) / (1 - light))
  return `#${rgb.map((v) => Math.round(v + (255 - v) * white).toString(16).padStart(2, '0')).join('')}`
}

/** 凡例に出す entityKind の順序（決定的）。 */
export const ENTITY_KIND_ORDER: readonly string[] = [
  'PERSON',
  'SYSTEM',
  'ORG',
  'CONCEPT',
  'PRODUCT',
  'EVENT',
  'LOCATION',
  'TERM',
  'OTHER',
] as const

/** グラフ内に実在する entityKind の集合（フィルタ UI 用）。 */
export function presentEntityKinds(nodes: KnowledgeNode[]): string[] {
  const set = new Set<string>()
  for (const n of nodes) {
    if (n.type !== 'TAG') set.add(n.entityKind ?? 'OTHER')
  }
  return ENTITY_KIND_ORDER.filter((k) => set.has(k))
}
