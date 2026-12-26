'use client'

/** サイドメニューの「会議別ドキュメント」。会議体 → 開いた会議 → その回の資料。 */

import { useEffect, useMemo, useRef, useState } from 'react'
import Link from 'next/link'
import { CalendarClock, ChevronDown, ChevronRight, FileText, Loader2, Search } from 'lucide-react'
import { FavoriteStar } from '@/components/sidebar/favorite-star'
import { listMeetingOccurrences, type MeetingOccurrence } from '@/lib/meeting-occurrences'
import { meetingDocumentApi, type GoogleTabs, type MeetingDocument } from '@/lib/meeting-documents'
import { SINGLE_MEETINGS, heldOn, meetingTree, type MeetingBranch } from '@/lib/meeting-tree'
import { listMeetings, type Meeting } from '@/lib/stakeholders'
import { cn } from '@/lib/utils'

export interface MeetingDocsData {
  meetings: Meeting[]
  occurrences: MeetingOccurrence[]
  docs: MeetingDocument[]
}
const EMPTY: MeetingDocsData = { meetings: [], occurrences: [], docs: [] }

/** 会議体・開いた会議・資料を読む。会議や資料が変わると 'meeting-docs-changed' で読み直す。 */
export function useMeetingDocsTree(projectId: string | null): MeetingDocsData {
  const [data, setData] = useState<MeetingDocsData>(EMPTY)

  useEffect(() => {
    setData(EMPTY)
    if (!projectId) return
    let latest = 0
    // どれかが読めなくても、読めたものは出す（読み直しに失敗したときは、前の一覧を残す）
    const load = async () => {
      const mine = ++latest
      const [meetings, occurrences, docs] = await Promise.allSettled([
        listMeetings(projectId),
        listMeetingOccurrences(projectId),
        meetingDocumentApi.list(projectId),
      ])
      if (mine !== latest) return
      setData((prev) => ({
        meetings: meetings.status === 'fulfilled' ? meetings.value : prev.meetings,
        occurrences: occurrences.status === 'fulfilled' ? occurrences.value : prev.occurrences,
        docs: docs.status === 'fulfilled' ? docs.value : prev.docs,
      }))
    }
    void load()
    const onChanged = () => void load()
    window.addEventListener('meeting-docs-changed', onChanged)
    return () => {
      latest = -1
      window.removeEventListener('meeting-docs-changed', onChanged)
    }
  }, [projectId])

  return data
}

type Current = { doc: string | null; occ: string | null; gtab: string | null }

const rowClass = (active: boolean) =>
  cn(
    'flex min-w-0 items-center gap-2 rounded-md px-2 py-1.5 text-xs transition-colors',
    'text-muted-foreground hover:bg-secondary hover:text-foreground',
    active && 'bg-primary/10 font-medium text-primary',
  )

function MeetingNode({
  branch,
  base,
  current,
  onNavigate,
}: {
  branch: MeetingBranch<Meeting, MeetingOccurrence, MeetingDocument>
  base: string
  current: Current
  onNavigate: () => void
}) {
  const { held, loose } = branch
  const name = branch.meeting?.name ?? SINGLE_MEETINGS
  const containsActive =
    loose.some((d) => d.id === current.doc) ||
    held.some((h) => h.occurrence.id === current.occ || h.docs.some((d) => d.id === current.doc))
  const [open, setOpen] = useState(containsActive)
  useEffect(() => {
    if (containsActive) setOpen(true)
  }, [containsActive])

  const leaf = (d: MeetingDocument) => (
    <MeetingDocLeaf
      key={d.id}
      doc={d}
      base={base}
      isActive={current.doc === d.id}
      currentGtab={current.doc === d.id ? current.gtab : null}
      onNavigate={onNavigate}
    />
  )

  return (
    <div>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        title={name}
        className="flex w-full items-center gap-1.5 rounded-md px-2 py-1 text-xs font-medium text-foreground/80 transition-colors hover:bg-secondary hover:text-foreground"
      >
        {open ? <ChevronDown className="h-3.5 w-3.5 flex-shrink-0" /> : <ChevronRight className="h-3.5 w-3.5 flex-shrink-0" />}
        <CalendarClock className="h-3.5 w-3.5 flex-shrink-0 text-primary/70" />
        <span className="truncate">{name}</span>
        <span className="ml-auto flex-shrink-0 text-[10px] tabular-nums text-muted-foreground">{held.length}回</span>
      </button>
      {open && (
        <div className="ml-2 mt-0.5 space-y-0.5 border-l border-border/60 pl-2">
          {held.length === 0 && loose.length === 0 && (
            <div className="px-2 py-1 text-[11px] text-muted-foreground">まだ開いていません</div>
          )}
          {held.map(({ occurrence, docs }) => (
            <div key={occurrence.id}>
              <Link
                href={`${base}?occ=${occurrence.id}`}
                onClick={onNavigate}
                title={occurrence.title || '（無題）'}
                aria-current={current.occ === occurrence.id ? 'page' : undefined}
                className={rowClass(current.occ === occurrence.id)}
              >
                <span className="w-9 flex-shrink-0 tabular-nums">{heldOn(occurrence.heldAt)}</span>
                <span className="truncate">{occurrence.title || '（無題）'}</span>
              </Link>
              {docs.length > 0 && <div className="ml-4 border-l border-border/60 pl-1">{docs.map(leaf)}</div>}
            </div>
          ))}
          {loose.map(leaf)}
        </div>
      )}
    </div>
  )
}

// 1ドキュメント行。GOOGLE_DOC は Google 側のタブ（Docsのタブ / Sheetsのシート）を
// 第3階層としてぶら下げる（?doc=<id>&gtab=<tabId|gid> で該当タブを開く）。
function MeetingDocLeaf({
  doc,
  base,
  isActive,
  currentGtab,
  onNavigate,
}: {
  doc: MeetingDocument
  base: string
  isActive: boolean
  currentGtab: string | null
  onNavigate: () => void
}) {
  const isGoogle = doc.kind === 'GOOGLE_DOC'
  const [open, setOpen] = useState(isActive)
  // キャッシュ未取得のドキュメントを展開したときの遅延取得結果（一覧の再取得を待たず即表示する）。
  const [fetched, setFetched] = useState<GoogleTabs | null>(null)
  const [loading, setLoading] = useState(false)
  const failedRef = useRef(false)
  // 多重取得ガードは ref で行う。state の loading を effect 依存に入れると
  // setLoading(true) 自身が前回 effect の cleanup（cancelled=true）を走らせ、
  // 取得結果が捨てられてスピナーが止まらなくなる。
  const inFlightRef = useRef(false)
  // 一覧（'meeting-docs-changed' で再取得される）を優先し、遅延取得の結果はその繋ぎに使う。
  const tabs = doc.googleTabs ?? fetched

  // 選択中ドキュメントはタブを自動展開（サイドメニューから今開いている場所を辿れるように）。
  useEffect(() => {
    if (isActive) setOpen(true)
  }, [isActive])

  // 展開時にキャッシュが無ければ一度だけ Google から取得（失敗してもリトライループしない）。
  useEffect(() => {
    if (!isGoogle || !open || tabs || inFlightRef.current || failedRef.current) return
    let cancelled = false
    inFlightRef.current = true
    setLoading(true)
    meetingDocumentApi
      .refreshGoogleTabs(doc.id)
      .then((updated) => {
        if (!cancelled) setFetched(updated.googleTabs ?? { kind: 'other', tabs: [] })
      })
      .catch(() => {
        // 未連携・共有漏れ等。サイドメニューでは黙って畳む（ページ側で案内される）。
        failedRef.current = true
        if (!cancelled) setFetched({ kind: 'other', tabs: [] })
      })
      .finally(() => {
        inFlightRef.current = false
        setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [isGoogle, open, tabs, doc.id])

  const hasTabs = isGoogle && !!tabs && tabs.kind !== 'other' && tabs.tabs.length > 0
  // キャッシュ取得前でも Google ドキュメントには展開ボタンを出す（開いた時に取得）。
  const showChevron = isGoogle && (hasTabs || !tabs)

  return (
    <div>
      <div
        className={cn(
          'flex items-center gap-1 rounded-md pr-1 transition-colors group',
          'text-muted-foreground hover:bg-secondary hover:text-foreground',
          isActive && 'bg-primary/10 font-medium text-primary',
        )}
      >
        <Link
          href={`${base}?doc=${doc.id}`}
          onClick={onNavigate}
          title={doc.title || '無題のドキュメント'}
          className="flex min-w-0 flex-1 items-center gap-2 px-2 py-1.5 text-xs"
        >
          {isGoogle ? (
            <span
              className="flex h-3.5 w-3.5 flex-shrink-0 items-center justify-center rounded-sm bg-blue-100 text-[8px] font-bold leading-none text-blue-600"
              title="Google ドキュメント"
            >
              G
            </span>
          ) : (
            <FileText className="h-3.5 w-3.5 flex-shrink-0 opacity-70" />
          )}
          <span className="truncate">{doc.title || '無題のドキュメント'}</span>
        </Link>
        <FavoriteStar
          item={{
            href: `${base}?doc=${doc.id}`,
            name: doc.title || '無題のドキュメント',
            kind: 'meetingDoc',
          }}
        />
        {showChevron && (
          <button
            onClick={() => setOpen((v) => !v)}
            title={open ? 'タブを閉じる' : 'タブを表示'}
            className="flex-shrink-0 rounded p-0.5 text-muted-foreground hover:bg-secondary/80 hover:text-foreground"
          >
            {loading ? (
              <Loader2 className="h-3 w-3 animate-spin" />
            ) : open ? (
              <ChevronDown className="h-3 w-3" />
            ) : (
              <ChevronRight className="h-3 w-3" />
            )}
          </button>
        )}
      </div>
      {open && hasTabs && (
        <GoogleTabList
          docId={doc.id}
          base={base}
          googleTabs={tabs}
          currentGtab={currentGtab}
          onNavigate={onNavigate}
        />
      )}
    </div>
  )
}

// タブが多いとき（シート数の多いスプレッドシート等）に検索ボックスを出す閾値。
const GOOGLE_TAB_SEARCH_MIN = 6

// Google タブの一覧（第3階層）。クリックで ?doc=&gtab= を開く。多数なら名前で絞り込み可能。
function GoogleTabList({
  docId,
  base,
  googleTabs,
  currentGtab,
  onNavigate,
}: {
  docId: string
  base: string
  googleTabs: GoogleTabs
  currentGtab: string | null
  onNavigate: () => void
}) {
  const [query, setQuery] = useState('')
  const sorted = useMemo(
    () => [...googleTabs.tabs].sort((a, b) => a.index - b.index),
    [googleTabs.tabs],
  )
  const q = query.trim().toLowerCase()
  const filtered = q ? sorted.filter((t) => t.title.toLowerCase().includes(q)) : sorted
  const isSheet = googleTabs.kind === 'spreadsheet'

  return (
    <div className="ml-4 mt-0.5 space-y-0.5 border-l border-border/60 pl-1.5">
      {sorted.length >= GOOGLE_TAB_SEARCH_MIN && (
        <div className="flex items-center gap-1 px-1 py-0.5">
          <Search className="h-3 w-3 flex-shrink-0 text-muted-foreground/70" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={isSheet ? 'シートを検索' : 'タブを検索'}
            className="w-full min-w-0 rounded border border-border/60 bg-background px-1.5 py-0.5 text-[11px] text-foreground placeholder:text-muted-foreground/60 focus:outline-none focus:ring-1 focus:ring-primary/40"
          />
        </div>
      )}
      {filtered.length === 0 ? (
        <div className="px-2 py-1 text-[11px] text-muted-foreground/70">
          （該当するタブがありません）
        </div>
      ) : (
        filtered.map((t) => {
          const tabActive = currentGtab === t.id
          return (
            <Link
              key={t.id}
              href={`${base}?doc=${docId}&gtab=${encodeURIComponent(t.id)}`}
              onClick={onNavigate}
              title={t.title || '（無題のタブ）'}
              // Docs のタブは入れ子（level）に応じてインデント。
              style={{ paddingLeft: `${8 + t.level * 12}px` }}
              className={cn(
                'block truncate rounded-md py-1 pr-2 text-[11px] transition-colors',
                'text-muted-foreground hover:bg-secondary hover:text-foreground',
                tabActive && 'bg-primary/10 font-medium text-primary',
              )}
            >
              {t.title || '（無題のタブ）'}
            </Link>
          )
        })
      )}
    </div>
  )
}

export function MeetingDocsTree({
  projectId,
  data,
  pathname,
  currentDoc,
  currentOcc,
  currentGtab,
  onNavigate,
}: {
  projectId: string
  data: MeetingDocsData
  pathname: string
  currentDoc: string | null
  currentOcc: string | null
  currentGtab: string | null
  onNavigate: () => void
}) {
  const branches = useMemo(() => meetingTree(data.meetings, data.occurrences, data.docs), [data])
  if (branches.length === 0) return null

  const base = `/dashboard/projects/${projectId}/meeting-documents`
  const current: Current =
    pathname === base ? { doc: currentDoc, occ: currentOcc, gtab: currentGtab } : { doc: null, occ: null, gtab: null }

  return (
    <div className="ml-2 space-y-0.5">
      <div className="flex items-center gap-1.5 px-3 pt-1 text-[11px] font-semibold tracking-wide text-gray-500">
        <CalendarClock className="h-3.5 w-3.5 text-primary/70" />
        会議別ドキュメント
      </div>
      <div className="ml-2 mt-1 max-h-[45vh] space-y-1 overflow-y-auto border-l border-border pl-2">
        {branches.map((b) => (
          <MeetingNode key={b.meeting?.id ?? 'single'} branch={b} base={base} current={current} onNavigate={onNavigate} />
        ))}
      </div>
    </div>
  )
}
