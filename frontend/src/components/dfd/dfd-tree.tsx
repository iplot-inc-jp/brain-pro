'use client'

/** サイドメニューの「DFD」。開くと、このプロジェクトの図がフォルダのように並ぶ。 */

import { useCallback, useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { ChevronDown, ChevronRight, Folder, Loader2, RotateCw, Share2 } from 'lucide-react'
import { FavoriteStar } from '@/components/sidebar/favorite-star'
import { dfdApi, dfdName, type DfdSummary } from '@/lib/dfd'
import { cn } from '@/lib/utils'
import type { ProjectNavigationItem } from '@/lib/knowledge-navigation'

const LIST_EVENT = 'dfd-list'

/** DFDの画面で図を読み直した・足した・消したことを、サイドメニューに知らせる。 */
export const tellDfdList = (projectId: string, diagrams: DfdSummary[]) =>
  window.dispatchEvent(new CustomEvent(LIST_EVENT, { detail: { projectId, diagrams } }))

const iconButton = 'flex-shrink-0 rounded-md p-0.5 text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground'

export function DfdTree({
  projectId,
  item,
  active,
  flowId,
  diagramId,
  onNavigate,
}: {
  projectId: string
  item: ProjectNavigationItem
  /** DFDの画面を見ているか */
  active: boolean
  /** いま見ている図（?flow= / ?diagram=）。どちらも無ければ全体の図 */
  flowId: string | null
  diagramId: string | null
  onNavigate: () => void
}) {
  const [open, setOpen] = useState(active)
  const [flowsOpen, setFlowsOpen] = useState(active && !!flowId)
  const [diagrams, setDiagrams] = useState<DfdSummary[] | null>(null)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    if (active) setOpen(true)
    if (active && flowId) setFlowsOpen(true)
  }, [active, flowId])

  useEffect(() => setDiagrams(null), [projectId])

  const load = useCallback(async () => {
    setFailed(false)
    try {
      setDiagrams(await dfdApi.list(projectId))
    } catch {
      setFailed(true)
    }
  }, [projectId])
  useEffect(() => {
    if (open) void load()
  }, [open, load])

  // メニューは長いので、DFDを見ているときは、図の並びが見える所まで動かす
  const root = useRef<HTMLDivElement>(null)
  const loaded = diagrams !== null
  const openedHere = useRef(active)
  useEffect(() => {
    if (!active || !loaded) return
    // 画面を開いた直後は、上のメニューが後から増えて下へずれるので、余裕を持って真ん中に置く
    root.current?.scrollIntoView?.({ block: openedHere.current ? 'center' : 'nearest' })
    openedHere.current = false
  }, [active, loaded])

  useEffect(() => {
    const onList = (e: Event) => {
      const { detail } = e as CustomEvent<{ projectId: string; diagrams: DfdSummary[] }>
      if (detail.projectId === projectId) setDiagrams(detail.diagrams)
    }
    window.addEventListener(LIST_EVENT, onList)
    return () => window.removeEventListener(LIST_EVENT, onList)
  }, [projectId])

  const row = (key: string, name: string, href: string, current: boolean) => (
    <Link
      key={key}
      href={href}
      onClick={onNavigate}
      title={name}
      aria-current={current ? 'page' : undefined}
      className={cn(
        'flex min-w-0 items-center gap-2 rounded-md px-2 py-1.5 text-xs text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground',
        current && 'bg-primary/10 font-medium text-primary',
      )}
    >
      <Share2 className="h-3.5 w-3.5 flex-shrink-0" aria-hidden="true" />
      <span className="truncate">{name}</span>
    </Link>
  )
  const extras = diagrams?.filter((d) => d.kind === 'EXTRA') ?? []
  const byFlow = diagrams?.filter((d) => d.kind === 'FLOW' && d.flowId) ?? []

  return (
    <div ref={root}>
      <div className={cn('sidebar-link group ml-2 pr-1.5', active && 'active')}>
        <Link href={item.href} onClick={onNavigate} title={item.name} className="flex min-w-0 flex-1 items-center gap-3">
          <item.icon className="h-5 w-5 flex-shrink-0" />
          <span className="truncate text-sm">{item.name}</span>
        </Link>
        <FavoriteStar item={{ href: item.href, name: item.name, kind: 'page' }} />
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          aria-expanded={open}
          aria-label={open ? 'DFDの図を閉じる' : 'DFDの図を開く'}
          title={open ? '図の一覧を閉じる' : '図の一覧を開く'}
          className={iconButton}
        >
          {open ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
        </button>
      </div>
      {open && (
        <div className="ml-6 mt-0.5 max-h-[45vh] space-y-0.5 overflow-y-auto border-l border-border/60 pl-2">
          {row('main', 'プロジェクト全体', item.href, active && !flowId && !diagramId)}
          {extras.map((d) => row(d.id, dfdName(d), `${item.href}?diagram=${d.id}`, active && diagramId === d.id))}
          {byFlow.length > 0 && (
            <div>
              <button
                type="button"
                onClick={() => setFlowsOpen((v) => !v)}
                aria-expanded={flowsOpen}
                className="flex w-full min-w-0 items-center gap-1.5 rounded-md px-2 py-1.5 text-left text-xs text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
              >
                {flowsOpen ? <ChevronDown className="h-3.5 w-3.5 flex-shrink-0" /> : <ChevronRight className="h-3.5 w-3.5 flex-shrink-0" />}
                <Folder className="h-3.5 w-3.5 flex-shrink-0" aria-hidden="true" />
                <span className="truncate">業務フローごとの図</span>
                <span className="ml-auto text-[10px] text-muted-foreground/70">{byFlow.length}</span>
              </button>
              {flowsOpen && (
                <div className="ml-3 space-y-0.5 border-l border-border/60 pl-1.5">
                  {byFlow.map((d) => row(d.id, dfdName(d), `${item.href}?flow=${encodeURIComponent(d.flowId!)}`, active && flowId === d.flowId))}
                </div>
              )}
            </div>
          )}
          {failed ? (
            <button type="button" onClick={() => void load()} className="flex items-center gap-1.5 px-2 py-1.5 text-xs text-rose-700 hover:underline">
              <RotateCw className="h-3.5 w-3.5" />
              図の一覧を読めませんでした。もう一度読む
            </button>
          ) : (
            diagrams === null && <Loader2 aria-label="図の一覧を読み込み中" className="mx-2 my-1.5 h-3.5 w-3.5 animate-spin text-muted-foreground" />
          )}
        </div>
      )}
    </div>
  )
}
