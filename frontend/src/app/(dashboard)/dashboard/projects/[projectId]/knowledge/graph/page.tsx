'use client'

// ナレッジグラフ（可視化）ページ。
//   GET /api/projects/:id/knowledge/graph → 決定的レイアウト → 自作 SVG キャンバスで描画。
//   フィルタ（タグ/種別/文書表示）＋ラベル検索（GET /knowledge/search）。
//   ノード/文書ドラッグ → PATCH 位置で永続化（楽観更新）。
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
  Tag as TagIcon,
  Box,
  FileText,
  X,
} from 'lucide-react'
import { FULL_SCREEN_CLASS, useFullScreen } from '@/components/ui/full-screen'
import { cn } from '@/lib/utils'
import type {
  KnowledgeNode,
  KnowledgeRelation,
  KnowledgeDocument,
} from '@/lib/knowledge'
import {
  KnowledgeGraphCanvas,
  type CanvasMention,
} from '@/components/knowledge/KnowledgeGraphCanvas'
import { GraphUpdate } from '@/components/knowledge/GraphUpdate'
import { NodeDetailPanel } from '@/components/knowledge/NodeDetailPanel'
import { computeKnowledgeGraphLayout } from '@/components/knowledge/knowledge-graph-layout'
import {
  ENTITY_KIND_COLOR,
  ENTITY_KIND_LABEL,
  TAG_COLOR,
  presentEntityKinds,
} from '@/components/knowledge/knowledge-graph-colors'

const API_URL = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:5021'

// graph API の実体（edges）に合わせたレスポンス型。
interface GraphEdge {
  id: string
  projectId: string
  fromNodeId: string
  toNodeId: string
  label: string | null
  type: string | null
  confidence: number | null
  sourceDocumentId: string | null
}
interface GraphResponse {
  nodes: KnowledgeNode[]
  edges: GraphEdge[]
  documents: KnowledgeDocument[]
  mentions: CanvasMention[]
}

function authHeaders(): Record<string, string> {
  const h: Record<string, string> = { 'Content-Type': 'application/json' }
  const t =
    typeof window !== 'undefined' ? localStorage.getItem('accessToken') : null
  if (t) h['Authorization'] = `Bearer ${t}`
  return h
}

async function fetchGraph(projectId: string): Promise<GraphResponse> {
  const res = await fetch(`${API_URL}/api/projects/${projectId}/knowledge/graph`, {
    headers: authHeaders(),
  })
  if (!res.ok) throw new Error('ナレッジグラフの取得に失敗しました')
  return res.json() as Promise<GraphResponse>
}

async function searchKnowledge(
  projectId: string,
  q: string,
): Promise<{ nodes: KnowledgeNode[]; documents: KnowledgeDocument[] }> {
  const params = new URLSearchParams({ q })
  const res = await fetch(
    `${API_URL}/api/projects/${projectId}/knowledge/search?${params.toString()}`,
    { headers: authHeaders() },
  )
  if (!res.ok) throw new Error('ナレッジ検索に失敗しました')
  return res.json()
}

async function patchNodePosition(
  id: string,
  positionX: number,
  positionY: number,
): Promise<void> {
  const res = await fetch(`${API_URL}/api/knowledge-nodes/${id}`, {
    method: 'PATCH',
    headers: authHeaders(),
    body: JSON.stringify({ positionX, positionY }),
  })
  if (!res.ok) throw new Error('ノード位置の保存に失敗しました')
}

async function patchDocumentPosition(
  id: string,
  positionX: number,
  positionY: number,
): Promise<void> {
  const res = await fetch(`${API_URL}/api/knowledge-documents/${id}/position`, {
    method: 'PATCH',
    headers: authHeaders(),
    body: JSON.stringify({ positionX, positionY }),
  })
  if (!res.ok) throw new Error('文書位置の保存に失敗しました')
}

/** GraphEdge → canvas が受ける KnowledgeRelation 形（createdAt を補完）。 */
function toRelation(e: GraphEdge): KnowledgeRelation {
  return { ...e, createdAt: '' }
}

export default function KnowledgeGraphPage() {
  const params = useParams()
  const projectId = params.projectId as string
  const { canEdit } = useReadOnly()

  const [nodes, setNodes] = useState<KnowledgeNode[]>([])
  const [relations, setRelations] = useState<KnowledgeRelation[]>([])
  const [documents, setDocuments] = useState<KnowledgeDocument[]>([])
  const [mentions, setMentions] = useState<CanvasMention[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  // 選択（ノード or 文書のどちらか）。
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null)
  const [selectedDocumentId, setSelectedDocumentId] = useState<string | null>(null)

  // 表示トグル・フィルタ。
  const [showTags, setShowTags] = useState(true)
  const [showEntities, setShowEntities] = useState(true)
  const [showDocuments, setShowDocuments] = useState(false)
  // 除外する entityKind（クリックで OFF）。
  const [excludedKinds, setExcludedKinds] = useState<Set<string>>(new Set())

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
      setNodes(g.nodes)
      setRelations(g.edges.map(toRelation))
      setDocuments(g.documents)
      setMentions(g.mentions ?? [])
      // 再取得のたびに全体表示し直す（初回 fit は canvas 内、以降はこのシグナルで）。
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

  // ノードの可視判定（タグ/実体トグル＋ kind 除外）。
  const isNodeVisible = useCallback(
    (n: KnowledgeNode): boolean => {
      if (n.type === 'TAG') return showTags
      if (!showEntities) return false
      const kind = n.entityKind ?? 'OTHER'
      return !excludedKinds.has(kind)
    },
    [showTags, showEntities, excludedKinds],
  )

  // レイアウト（決定的。positionX/Y があるものは尊重）。
  const layout = useMemo(
    () =>
      computeKnowledgeGraphLayout(
        {
          nodes: nodes.map((n) => ({
            id: n.id,
            type: n.type,
            label: n.label,
            positionX: n.positionX,
            positionY: n.positionY,
            mentionCount: n.mentionCount,
          })),
          edges: relations.map((r) => ({
            id: r.id,
            fromNodeId: r.fromNodeId,
            toNodeId: r.toNodeId,
          })),
          documents: documents.map((d) => ({
            id: d.id,
            positionX: d.positionX,
            positionY: d.positionY,
          })),
        },
        { mentions },
      ),
    [nodes, relations, documents, mentions],
  )

  const toggleKind = (kind: string) => {
    setExcludedKinds((prev) => {
      const next = new Set(prev)
      if (next.has(kind)) next.delete(kind)
      else next.add(kind)
      return next
    })
  }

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

  // ===== ドラッグ確定 → 楽観更新＋PATCH（失敗時はロールバック＋エラー表示） =====
  const handleNodeMoved = useCallback(
    (id: string, x: number, y: number) => {
      // ロールバック用に直前位置を控える。
      let prevPos: { x: number | null; y: number | null } | null = null
      setNodes((prev) =>
        prev.map((n) => {
          if (n.id !== id) return n
          prevPos = { x: n.positionX, y: n.positionY }
          return { ...n, positionX: x, positionY: y }
        }),
      )
      void patchNodePosition(id, x, y).catch((e) => {
        // 楽観更新を巻き戻し、ユーザーにエラーを表示（黙殺しない）。
        setNodes((prev) =>
          prev.map((n) =>
            n.id === id && prevPos
              ? { ...n, positionX: prevPos.x, positionY: prevPos.y }
              : n,
          ),
        )
        setError(e instanceof Error ? e.message : 'ノード位置の保存に失敗しました')
      })
    },
    [],
  )

  const handleDocumentMoved = useCallback(
    (id: string, x: number, y: number) => {
      let prevPos: { x: number | null; y: number | null } | null = null
      setDocuments((prev) =>
        prev.map((d) => {
          if (d.id !== id) return d
          prevPos = { x: d.positionX, y: d.positionY }
          return { ...d, positionX: x, positionY: y }
        }),
      )
      void patchDocumentPosition(id, x, y).catch((e) => {
        setDocuments((prev) =>
          prev.map((d) =>
            d.id === id && prevPos
              ? { ...d, positionX: prevPos.x, positionY: prevPos.y }
              : d,
          ),
        )
        setError(e instanceof Error ? e.message : '文書位置の保存に失敗しました')
      })
    },
    [],
  )

  const selectedNode = selectedNodeId ? nodeById.get(selectedNodeId) ?? null : null
  const selectedDocument = selectedDocumentId
    ? documents.find((d) => d.id === selectedDocumentId) ?? null
    : null

  const isEmpty = !loading && nodes.length === 0 && documents.length === 0

  // 凡例を兼ねた絞り込み。押すと、その種類を隠す・出す
  const legend = (
    <div
      role="group"
      aria-label="表示する種類"
      className="pointer-events-auto flex max-w-full flex-wrap items-center gap-1 rounded-lg border border-gray-200 bg-white/95 p-1 shadow-sm"
    >
      <FilterChip
        active={showTags}
        onClick={() => setShowTags((v) => !v)}
        color={TAG_COLOR}
        icon={<TagIcon className="h-3.5 w-3.5" />}
        label="タグ"
      />
      <FilterChip
        active={showDocuments}
        onClick={() => setShowDocuments((v) => !v)}
        color="#64748b"
        icon={<FileText className="h-3.5 w-3.5" />}
        label="文書"
      />
      <FilterChip
        active={showEntities}
        onClick={() => setShowEntities((v) => !v)}
        color="#334155"
        icon={<Box className="h-3.5 w-3.5" />}
        label="実体"
      />
      {/* 実体の種類（実体を出しているときだけ） */}
      {showEntities && kinds.length > 0 && (
        <>
          <span aria-hidden="true" className="mx-0.5 h-5 w-px bg-gray-200" />
          {kinds.map((kind) => (
            <FilterChip
              key={kind}
              active={!excludedKinds.has(kind)}
              onClick={() => toggleKind(kind)}
              color={ENTITY_KIND_COLOR[kind] ?? '#64748b'}
              label={ENTITY_KIND_LABEL[kind] ?? kind}
            />
          ))}
        </>
      )}
    </div>
  )

  return (
    <CanvasPage
      title="ナレッジグラフ"
      help="取り込んだ文書から取り出したタグ・実体（人・組織・システムなど）と、そのつながりを図にしたものです。"
      backHref={`/dashboard/projects/${projectId}`}
      backLabel="プロジェクトへ戻る"
      actions={
        <HowToPanel
          title="ナレッジグラフの使い方"
          steps={[
            'タグや実体を押すと、説明・出典の文書・つながりのある相手が横に出ます。',
            '名前で探すには、上の検索欄に入れます。当てはまらないものは薄くなります。',
            '左下の「タグ」「文書」「実体」と種類の名前を押すと、その種類を隠したり出したりできます。',
            'ドラッグすると位置を変えられます（位置は自動で保存）。',
            '2本指のスクロールか背景のドラッグで動かし、右下のバーか、⌘（Ctrl）を押しながらのスクロールで拡大・縮小します。',
            'あとから足した文書があると、右上に「グラフを更新」が出ます。押すと、AIが文書を読んで図につなぎます。',
          ]}
        />
      }
      notice={
        error ? (
          <div role="alert" className="flex shrink-0 items-center gap-2 border-b border-red-200 bg-red-50 px-3 py-1.5 text-xs text-red-700">
            <span className="min-w-0 flex-1">{error}</span>
            <button type="button" aria-label="お知らせを閉じる" title="閉じる" onClick={() => setError(null)} className="shrink-0 rounded p-0.5 hover:bg-red-100">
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
                    <button onClick={() => setShowDocuments(true)} className="ml-1 text-blue-700 hover:underline">
                      （文書を表示）
                    </button>
                  )}
                </>
              )}
            </span>
          )}
          {canEdit && <GraphUpdate projectId={projectId} version={fitSignal} onUpdated={load} />}
          <ToolButton icon={RefreshCw} label="読み直す" onClick={() => void load()} title="最新の内容を読み直す" />
        </CanvasToolbar>

        {loading ? (
          <div className="flex min-h-0 flex-1 items-center justify-center gap-2 text-sm text-gray-600">
            <Loader2 className="h-5 w-5 animate-spin" />
            読み込み中…
          </div>
        ) : isEmpty ? (
          <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-3 p-6 text-center text-sm">
            <Brain className="h-10 w-10 text-gray-300" />
            <p className="text-gray-600">まだナレッジがありません。まずは取り込みで文書を読み込んでください。</p>
            <Link
              href={`/dashboard/projects/${projectId}/knowledge/ingestion`}
              className="inline-flex items-center gap-1.5 text-blue-700 hover:underline"
            >
              <FileStack className="h-4 w-4" />
              取り込みダッシュボードへ
            </Link>
          </div>
        ) : (
          <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
            <div className="min-h-0 min-w-0 flex-1">
              <KnowledgeGraphCanvas
                nodes={nodes}
                relations={relations}
                documents={documents}
                layout={layout}
                mentions={mentions}
                showDocuments={showDocuments}
                highlightNodeIds={highlightIds}
                highlightDocumentIds={highlightDocIds}
                isNodeVisible={isNodeVisible}
                selectedNodeId={selectedNodeId}
                selectedDocumentId={selectedDocumentId}
                onSelectNode={setSelectedNodeId}
                onSelectDocument={setSelectedDocumentId}
                onNodeMoved={handleNodeMoved}
                onDocumentMoved={handleDocumentMoved}
                readOnly={!canEdit}
                fullScreen={fullScreen}
                legend={legend}
                fitSignal={fitSignal}
              />
            </div>

            {(selectedNode || selectedDocument) && (
              <NodeDetailPanel
                selectedNode={selectedNode}
                selectedDocument={selectedDocument}
                nodeById={nodeById}
                onSelectNode={(id) => {
                  setSelectedDocumentId(null)
                  setSelectedNodeId(id)
                }}
                onSelectDocument={(id) => {
                  setSelectedNodeId(null)
                  setShowDocuments(true)
                  setSelectedDocumentId(id)
                }}
                onClose={() => {
                  setSelectedNodeId(null)
                  setSelectedDocumentId(null)
                }}
              />
            )}
          </div>
        )}
      </div>
    </CanvasPage>
  )
}

function FilterChip({
  active,
  onClick,
  color,
  icon,
  label,
}: {
  active: boolean
  onClick: () => void
  color: string
  icon?: React.ReactNode
  label: string
}) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={cn(
        'inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs font-medium transition-colors',
        active
          ? 'border-transparent text-white'
          : 'border-border bg-white text-muted-foreground hover:bg-secondary',
      )}
      style={active ? { background: color } : undefined}
    >
      {icon}
      {!icon && (
        <span
          className="h-2.5 w-2.5 rounded-full"
          style={{ background: active ? '#ffffff' : color }}
        />
      )}
      {label}
    </button>
  )
}
