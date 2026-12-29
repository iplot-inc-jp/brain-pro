// ナレッジグラフの見え方の設定。このブラウザに保存する。

export interface GraphSettings {
  showTags: boolean
  showEntities: boolean
  showDocuments: boolean
  /** つながりのないものも出す */
  showOrphans: boolean
  /** 隠す entityKind */
  excludedKinds: string[]
  arrows: boolean
  /** 名前を出す倍率（%） */
  labelZoom: number
  /** 点の大きさ・線の太さ（%） */
  dotSize: number
  lineWidth: number
  /** 力の強さ（0〜100） */
  center: number
  repel: number
  link: number
  /** 線の長さ */
  distance: number
  /** 設定のパネルを開いておく */
  open: boolean
}

export const DEFAULT_SETTINGS: GraphSettings = {
  showTags: true,
  showEntities: true,
  showDocuments: false,
  showOrphans: true,
  excludedKinds: [],
  arrows: false,
  labelZoom: 100,
  dotSize: 100,
  lineWidth: 100,
  center: 40,
  repel: 50,
  link: 50,
  distance: 60,
  open: true,
}

/** つまみで選べる範囲 */
export const RANGES = {
  labelZoom: { min: 25, max: 300, step: 5 },
  dotSize: { min: 50, max: 250, step: 10 },
  lineWidth: { min: 50, max: 400, step: 25 },
  center: { min: 0, max: 100, step: 5 },
  repel: { min: 0, max: 100, step: 5 },
  link: { min: 0, max: 100, step: 5 },
  distance: { min: 20, max: 200, step: 5 },
} as const

const KEY = 'knowledge-graph-settings'

/** 保存した値を読む。読めないものは初期値にする */
export function loadSettings(): GraphSettings {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Record<string, unknown>
    const entries = Object.entries(DEFAULT_SETTINGS).map(([key, initial]) => {
      const value = saved[key]
      if (Array.isArray(initial)) return [key, Array.isArray(value) ? value.filter((v) => typeof v === 'string') : initial]
      if (typeof value !== typeof initial) return [key, initial]
      const range = RANGES[key as keyof typeof RANGES]
      return [key, range ? Math.min(range.max, Math.max(range.min, value as number)) : value]
    })
    return Object.fromEntries(entries) as GraphSettings
  } catch {
    return DEFAULT_SETTINGS
  }
}

export function saveSettings(settings: GraphSettings): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(settings))
  } catch {
    // 保存できなくても、開いている間は使える
  }
}
