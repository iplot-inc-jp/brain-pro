'use client'

// ナレッジグラフ（可視化）ページ。
//   GET /api/projects/:id/knowledge/graph → buildScene で点と線にして、図（KnowledgeGraphCanvas）に出す。
//   フィルタ（タグ/種別/文書表示）と見え方の設定は、このブラウザに保存する。ラベル検索は GET /knowledge/search。
//   ノード/文書ドラッグ → PATCH 位置で永続化（楽観更新）。固定の解除は、位置を null にする。
//   ノード/文書クリック → 右パネル（NodeDetailPanel）。
//
// graph API の実体は `{ nodes, edges, documents }`（backend KnowledgeGraphOutput）。
// lib/knowledge.ts の KnowledgeGraph も `edges`（KnowledgeEdge）で揃えてあるが、
// このページは token 付き raw fetch の慣習に合わせて従来どおり直接 fetch する。

import { useState, useEffect, useCallback, useMemo, useRef } from 'react'
import { useParams } from 'next/navigation'
import { usePageHistory } from '@/components/history/page-history'
import Link from 'next/link'
import { CanvasPage, CanvasToolbar, ToolButton } from '@/components/ui/canvas-page'
import { HowToPanel } from '@/components/ui/how-to-panel'
import { Input } from '@/components/ui/input'
import { useReadOnly } from '@/components/read-only-context'
import {
  Brain,
  Loader2,
  RefreshCw,
  Search,
  FileStack,
  X,
} from 'lucide-react'
import { FULL_SCREEN_CLASS, useFullScreen } from '@/components/ui/full-screen'
import type { KnowledgeGraph } from '@/lib/knowledge'
import { KnowledgeGraphCanvas } from '@/components/knowledge/KnowledgeGraphCanvas'
import { GraphUpdate } from '@/components/knowledge/GraphUpdate'
import { NodeDetailPanel } from '@/components/knowledge/NodeDetailPanel'
import { presentEntityKinds } from '@/components/knowledge/knowledge-graph-colors'
import { buildScene, toSaved, type LocalView, type Point } from '@/components/knowledge/knowledge-graph-scene'
import { loadSettings, saveSettings, type GraphSettings } from '@/components/knowledge/knowledge-graph-settings'

const API_URL = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:5021'

function authHeaders(): Record<string, string> {
  const h: Record<string, string> = { 'Content-Type': 'application/json' }
  const t =
    typeof window !== 'undefined' ? localStorage.getItem('accessToken') : null
  if (t) h['Authorization'] = `Bearer ${t}`
  return h
}

async function fetchGraph(projectId: string): Promise<KnowledgeGraph> {
  const res = await fetch(`${API_URL}/api/projects/${projectId}/knowledge/graph`, {
    headers: authHeaders(),
  })
  if (!res.ok) throw new Error('ナレッジグラフの取得に失敗しました')
  return res.json() as Promise<KnowledgeGraph>
}

async function searchKnowledge(
  projectId: string,
  q: string,
): Promise<Pick<KnowledgeGraph, 'nodes' | 'documents'>> {
  const params = new URLSearchParams({ q })
  const res = await fetch(
    `${API_URL}/api/projects/${projectId}/knowledge/search?${params.toString()}`,
    { headers: authHeaders() },
  )
  if (!res.ok) throw new Error('ナレッジ検索に失敗しました')
  return res.json()
}

/** 位置を保存する。at が null なら、固定を解除する */
async function patchPosition(kind: 'nodes' | 'documents', id: string, at: Point | null): Promise<void> {
  const url = kind === 'nodes' ? `knowledge-nodes/${id}` : `knowledge-documents/${id}/position`
  const res = await fetch(`${API_URL}/api/${url}`, {
    method: 'PATCH',
    headers: authHeaders(),
    body: JSON.stringify({ positionX: at?.x ?? null, positionY: at?.y ?? null }),
  })
  if (!res.ok) throw new Error(kind === 'nodes' ? 'ノード位置の保存に失敗しました' : '文書位置の保存に失敗しました')
}

const EMPTY: KnowledgeGraph = { nodes: [], edges: [], documents: [], mentions: [] }

export default function KnowledgeGraphPage() {
  const params = useParams()
  const projectId = params.projectId as string
  const { canEdit } = useReadOnly()

  const [graph, setGraph] = useState(EMPTY)
  const { nodes, documents } = graph
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  // 選択（ノード or 文書のどちらか）。
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [local, setLocal] = useState<LocalView | null>(null)

  // 表示の絞り込みと見え方。
  const [settings, setSettings] = useState(loadSettings)
  const changeSettings = useCallback((patch: Partial<GraphSettings>) => setSettings((prev) => ({ ...prev, ...patch })), [])
  useEffect(() => saveSettings(settings), [settings])
  const { showDocuments } = settings

  // 検索。
  const [searchInput, setSearchInput] = useState('')
  const [highlightIds, setHighlightIds] = useState<Set<string>>(new Set())
  // 検索ヒットの文書 id（showDocuments 時の強調/減光・件数表示に使う）。
  const [highlightDocIds, setHighlightDocIds] = useState<Set<string>>(new Set())
  const [searching, setSearching] = useState(false)

  const [fitSignal, setFitSignal] = useState(0)
  const fullScreen = useFullScreen(() => setFitSignal((n) => n + 1))

  const load = useCallback(async ({ fit = true } = {}) => {
    setLoading(fit)
    setError(null)
    try {
      const g = await fetchGraph(projectId)
      setGraph({ ...g, mentions: g.mentions ?? [] })
      // 再取得のたびに全体表示し直す。
      if (fit) setFitSignal((s) => s + 1)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'ナレッジグラフの取得に失敗しました')
    } finally {
      setLoading(false)
    }
  }, [projectId])

  useEffect(() => {
    load()
  }, [load])
  usePageHistory({ refresh: () => load({ fit: false }) })

  const nodeById = useMemo(
    () => new Map(nodes.map((n) => [n.id, n] as const)),
    [nodes],
  )

  const kinds = useMemo(() => presentEntityKinds(nodes), [nodes])

  const scene = useMemo(
    () => buildScene({ ...graph, relations: graph.edges }, settings, local),
    // 図に出すものに関わる設定だけを見る（線の太さなどを変えても、作り直さない）
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [graph, local, settings.showTags, settings.showEntities, settings.showDocuments, settings.showOrphans, settings.excludedKinds],
  )
  const hits = useMemo(() => new Set([...Array.from(highlightIds), ...Array.from(highlightDocIds)]), [highlightIds, highlightDocIds])

  // 検索（デバウンス）。
  const searchTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  useEffect(() => {
    if (searchTimer.current) clearTimeout(searchTimer.current)
    const q = searchInput.trim()
    if (q === '') {
      setHighlightIds(new Set())
      setHighlightDocIds(new Set())
      setSearching(false)
      return
    }
    setSearching(true)
    searchTimer.current = setTimeout(async () => {
      try {
        const res = await searchKnowledge(projectId, q)
        setHighlightIds(new Set(res.nodes.map((n) => n.id)))
        setHighlightDocIds(new Set(res.documents.map((d) => d.id)))
      } catch {
        setHighlightIds(new Set())
        setHighlightDocIds(new Set())
      } finally {
        setSearching(false)
      }
    }, 350)
    return () => {
      if (searchTimer.current) clearTimeout(searchTimer.current)
    }
  }, [searchInput, projectId])

  // ===== 位置の保存と解除。先に図へ反映し、失敗したら戻してエラーを出す =====
  const place = useCallback(
    async (id: string, at: Point | null): Promise<boolean> => {
      const kind = nodeById.has(id) ? 'nodes' : 'documents'
      const before = graph[kind].find((item) => item.id === id)
      if (!before) return false
      const put = (positionX: number | null, positionY: number | null) =>
        setGraph((g) => ({ ...g, [kind]: g[kind].map((item) => (item.id === id ? { ...item, positionX, positionY } : item)) }))
      put(at?.x ?? null, at?.y ?? null)
      try {
        await patchPosition(kind, id, at)
        return true
      } catch (e) {
        put(before.positionX, before.positionY)
        setError(e instanceof Error ? e.message : '位置の保存に失敗しました')
        return false
      }
    },
    [graph, nodeById],
  )
  const releaseAll = async () => {
    // 続けて保存すると、操作履歴では1つの操作にまとまる
    for (const dot of scene.dots) if (dot.fixed && !(await place(dot.id, null))) break
  }

  const selectedNode = selectedId ? nodeById.get(selectedId) ?? null : null
  const selectedDocument = selectedId ? documents.find((d) => d.id === selectedId) ?? null : null
  const selectedItem = selectedNode ?? selectedDocument

  const isEmpty = !loading && nodes.length === 0 && documents.length === 0

  return (
    <CanvasPage
      title="ナレッジグラフ"
      help="取り込んだ文書から抽出したタグ・実体（人・組織・システムなど）と、その関係の図です。"
      backHref={`/dashboard/projects/${projectId}`}
      backLabel="プロジェクトへ戻る"
      actions={
        <HowToPanel
          title="ナレッジグラフの使い方"
          steps={[
            '点がタグ・実体・文書、線がその関係です。つながりが多いほど、点が大きくなります。',
            '点にマウスを載せると、つながる相手だけが明るくなります。押すと、説明・出典の文書・関係する相手が表示されます。',
            '点をダブルクリックするか、詳細の「周辺を表示」を押すと、その周辺だけを表示します。範囲は1〜3段階です。',
            '点をドラッグすると、置いた位置に固定され、自動保存されます。固定した点は中心が抜けています。解除は、詳細の「固定を解除」です。',
            '名前で検索するには、上の検索欄に入力します。該当しないものは淡色で表示されます。',
            '右上の「表示設定」で、種類の表示・非表示、名前を出す倍率、線の長さなどを変更できます。',
            '移動は2本指のスクロールか背景のドラッグ、拡大・縮小は右下のバーか、⌘（Ctrl）を押しながらのスクロールです。',
            '後から追加した文書があると、右上に「グラフを更新」が表示されます。押すと、AIが文書を読み取り、図に反映します。',
          ]}
        />
      }
      notice={
        error ? (
          <div role="alert" className="flex shrink-0 items-center gap-2 border-b border-red-200 bg-red-50 px-3 py-1.5 text-xs text-red-700">
            <span className="min-w-0 flex-1">{error}</span>
            <button type="button" aria-label="通知を閉じる" title="閉じる" onClick={() => setError(null)} className="shrink-0 rounded p-0.5 hover:bg-red-100">
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        ) : null
      }
    >
      <div className={`flex flex-col ${fullScreen.on ? FULL_SCREEN_CLASS : 'h-full'}`}>
        <CanvasToolbar inline={fullScreen.on}>
          {!isEmpty && (
            <div className="relative">
              <Search className="absolute left-2 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-500" aria-hidden="true" />
              <Input
                aria-label="ラベル検索"
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                placeholder="ラベル検索…"
                className="h-8 w-44 pl-8 pr-7 text-sm sm:w-56"
              />
              {searching && (
                <Loader2 className="absolute right-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 animate-spin text-gray-500" />
              )}
              {searchInput && !searching && (
                <button
                  onClick={() => setSearchInput('')}
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-gray-500 hover:text-gray-900"
                  aria-label="検索クリア"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          )}
          {/* 検索ヒット件数（ノード＋文書）。文書は showDocuments で初めて図に出る。 */}
          {searchInput.trim() !== '' && !searching && (
            <span className="whitespace-nowrap px-1 text-xs text-gray-600">
              ノード {highlightIds.size} 件
              {highlightDocIds.size > 0 && (
                <>
                  {' / '}
                  文書 {highlightDocIds.size} 件
                  {!showDocuments && (
                    <button onClick={() => changeSettings({ showDocuments: true })} className="ml-1 text-blue-700 hover:underline">
                      （文書を表示）
                    </button>
                  )}
                </>
              )}
            </span>
          )}
          {canEdit && <GraphUpdate projectId={projectId} version={fitSignal} onUpdated={load} />}
          <ToolButton icon={RefreshCw} label="再読み込み" onClick={() => void load()} title="最新の内容を再読み込み" />
        </CanvasToolbar>

        {loading && nodes.length + documents.length === 0 ? (
          <div className="flex min-h-0 flex-1 items-center justify-center gap-2 text-sm text-gray-600">
            <Loader2 className="h-5 w-5 animate-spin" />
            読込中…
          </div>
        ) : isEmpty ? (
          <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-3 p-6 text-center text-sm">
            <Brain className="h-10 w-10 text-gray-300" />
            <p className="text-gray-600">まだナレッジがありません。先に文書を取り込んでください。</p>
            <Link
              href={`/dashboard/projects/${projectId}/knowledge/ingestion`}
              className="inline-flex items-center gap-1.5 text-blue-700 hover:underline"
            >
              <FileStack className="h-4 w-4" />
              取込ダッシュボードへ
            </Link>
          </div>
        ) : (
          <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
            <div className="min-h-0 min-w-0 flex-1">
              <KnowledgeGraphCanvas
                scene={scene}
                settings={settings}
                onSettings={changeSettings}
                kinds={kinds}
                hits={hits}
                selectedId={selectedId}
                onSelect={setSelectedId}
                local={local}
                onLocal={setLocal}
                onMoved={(id, at) => void place(id, toSaved(at))}
                onReleaseAll={() => void releaseAll()}
                readOnly={!canEdit}
                fitSignal={fitSignal}
                fullScreen={fullScreen}
              />
            </div>

            {selectedItem && (
              <NodeDetailPanel
                selectedNode={selectedNode}
                selectedDocument={selectedDocument}
                nodeById={nodeById}
                onSelectNode={setSelectedId}
                onSelectDocument={(id) => {
                  changeSettings({ showDocuments: true })
                  setSelectedId(id)
                }}
                onClose={() => setSelectedId(null)}
                actions={{
                  onLocal: () => setLocal({ id: selectedItem.id, steps: local?.steps ?? 1 }),
                  onRelease: canEdit && selectedItem.positionX !== null ? () => void place(selectedItem.id, null) : undefined,
                }}
              />
            )}
          </div>
        )}
      </div>
    </CanvasPage>
  )
}
