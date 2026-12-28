'use client'

import Link from 'next/link'
import { usePathname, useSearchParams } from 'next/navigation'
import { activeNavHrefs, matchesNavHref } from '@/lib/nav-active'
import { cn } from '@/lib/utils'
import {
  Database,
  GitBranch,
  Users,
  Settings,
  LogOut,
  FolderOpen,
  Menu,
  PanelLeftClose,
  PanelLeft,
  FileText,
  Grid3X3,
  Home,
  Inbox,
  ChevronRight,
  ChevronDown,
  Zap,
  Network,
  Share2,
  GitCompare,
  Layers,
  Plug,
  Building2,
  UserCog,
  ClipboardList,
  Presentation,
  Target,
  ListTodo,
  GanttChartSquare,
  CalendarClock,
  Map as MapIcon,
  MonitorSmartphone,
  ShieldAlert,
  FileSpreadsheet,
  History,
  ArrowLeftRight,
  Server,
  Lock,
  BookMarked,
  Compass,
  Boxes,
  Table2,
  TableProperties,
  BarChart3,
  Goal,
  Gauge,
  Activity,
  ListChecks,
  Image as ImageIcon,
  SlidersHorizontal,
  Star,
  Kanban,
  MapPin,
  NotebookText,
  type LucideIcon,
  Gavel,
  MessageCircleQuestion,
} from 'lucide-react'
import { useState, useMemo, useEffect } from 'react'
import { CompanySwitcher } from '@/components/company/CompanySwitcher'
import { DfdTree } from '@/components/dfd/dfd-tree'
import { MeetingDocsTree, useMeetingDocsTree } from '@/components/meetings/meeting-docs-tree'
import { FavoriteStar } from '@/components/sidebar/favorite-star'
import { backToLogin, watchSessionExpiry } from '@/lib/session'
import {
  buildKnowledgeNavigation,
  type ProjectNavigationChild,
  type ProjectNavigationItem,
} from '@/lib/knowledge-navigation'
import { useSectionInView } from '@/lib/use-section-in-view'
import {
  SidebarFavoritesContext,
  useSidebarFavorites,
  useSidebarFavoritesState,
  visibleFavorites,
  type SidebarFavorite,
} from '@/lib/sidebar-favorites'

const API_URL = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:5021'

// プロジェクトIDを抽出する関数
function extractProjectId(pathname: string): string | null {
  const match = pathname.match(/\/dashboard\/projects\/([^/]+)/)
  return match ? match[1] : null
}

// 認証ヘッダーを生成
function authHeaders(): Record<string, string> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' }
  const token = typeof window !== 'undefined' ? localStorage.getItem('accessToken') : null
  if (token) headers['Authorization'] = `Bearer ${token}`
  return headers
}

// プロジェクト名を取得するhook
function useProjectName(projectId: string | null) {
  const [projectName, setProjectName] = useState<string | null>(null)

  useEffect(() => {
    if (!projectId) {
      setProjectName(null)
      return
    }

    const fetchProject = async () => {
      try {
        const res = await fetch(`${API_URL}/api/projects/${projectId}`, {
          headers: authHeaders(),
        })
        if (res.ok) {
          const data = await res.json()
          setProjectName(data.name)
        }
      } catch (err) {
        console.error('Failed to fetch project:', err)
      }
    }

    fetchProject()
    // プロジェクト設定で名前を変えたら取り直す
    window.addEventListener('brain-pro:project-updated', fetchProject)
    return () => window.removeEventListener('brain-pro:project-updated', fetchProject)
  }, [projectId])

  return projectName
}

// 作業中にログインが切れたかを見張るhook
function useSessionExpired() {
  const [expired, setExpired] = useState(false)
  useEffect(() => watchSessionExpiry(() => setExpired(true)), [])
  return expired
}

// 現在のユーザー情報を一度だけ取得するhook（RBACナビゲーション制御用）
function useCurrentUser() {
  const [isSuperAdmin, setIsSuperAdmin] = useState(false)

  useEffect(() => {
    let cancelled = false

    const fetchMe = async () => {
      try {
        const res = await fetch(`${API_URL}/api/auth/me`, {
          headers: authHeaders(),
        })
        if (!cancelled && res.status === 401) {
          // 開いた時点でログインが切れている（まだ何も入力していない）ので、そのままログイン画面へ
          backToLogin()
          return
        }
        if (!cancelled && res.ok) {
          const data = await res.json()
          setIsSuperAdmin(Boolean(data?.isSuperAdmin))
        }
      } catch (err) {
        console.error('Failed to fetch current user:', err)
      }
    }

    fetchMe()

    return () => {
      cancelled = true
    }
  }, [])

  return { isSuperAdmin }
}

// 業務フローツリー用の型
// 領域（SubProject）は parentId で 領域→サブ領域 の入れ子を持つ。
type SubProject = {
  id: string
  name: string
  parentId?: string | null
  order?: number
}

type BusinessFlow = {
  id: string
  name: string
  kind: 'ASIS' | 'TOBE'
  subProjectId?: string | null
}

// 領域（SubProject）・フローを取得するhook（projectId変更時のみ）
function useFlowTree(projectId: string | null) {
  const [subProjects, setSubProjects] = useState<SubProject[]>([])
  const [flows, setFlows] = useState<BusinessFlow[]>([])

  useEffect(() => {
    if (!projectId) {
      setSubProjects([])
      setFlows([])
      return
    }

    let cancelled = false

    const fetchTree = async () => {
      try {
        const [subRes, flowRes] = await Promise.all([
          fetch(`${API_URL}/api/projects/${projectId}/sub-projects`, {
            headers: authHeaders(),
          }),
          fetch(`${API_URL}/api/business-flows/project/${projectId}/all`, {
            headers: authHeaders(),
          }),
        ])

        if (!cancelled && subRes.ok) {
          const subData = await subRes.json()
          setSubProjects(Array.isArray(subData) ? subData : [])
        }
        if (!cancelled && flowRes.ok) {
          const flowData = await flowRes.json()
          setFlows(Array.isArray(flowData) ? flowData : [])
        }
      } catch (err) {
        console.error('Failed to fetch flow tree:', err)
      }
    }

    fetchTree()

    return () => {
      cancelled = true
    }
  }, [projectId])

  return { subProjects, flows }
}

// フローの子タブ（メニューダウン）。flows/[flowId] の ?tab= と一致させる。
const FLOW_LEAF_TABS = [
  { tab: 'flow', name: 'フロー図' },
  { tab: 'definition', name: '個別定義' },
  { tab: 'cruoa', name: '情報の地図' },
] as const

// フロー1本のサイドメニュー項目。名前リンク＋右端シェブロンで子タブの開閉。
// アクティブなフローのみ初期展開し、各子タブは ?tab= へ deep-link する
// （ページ内タブと双方向同期。useTabParam 参照）。
function FlowLeaf({
  flow,
  projectId,
  pathname,
  onNavigate,
}: {
  flow: BusinessFlow
  projectId: string
  pathname: string
  onNavigate: () => void
}) {
  const href = `/dashboard/projects/${projectId}/flows/${flow.id}`
  const isActive = pathname === href
  const searchParams = useSearchParams()
  const currentTab = isActive ? searchParams.get('tab') ?? 'flow' : null
  const [open, setOpen] = useState(isActive)

  return (
    <div>
      <div
        className={cn(
          'flex items-center gap-1 pr-1 rounded-md transition-colors group',
          'text-muted-foreground hover:text-foreground hover:bg-secondary',
          isActive && 'text-primary font-medium bg-primary/10'
        )}
      >
        <Link
          href={href}
          onClick={onNavigate}
          title={flow.name}
          className="flex items-center gap-2 flex-1 min-w-0 px-2 py-1.5 text-xs"
        >
          <GitBranch className="h-3.5 w-3.5 flex-shrink-0 opacity-70" />
          <span className="truncate">{flow.name}</span>
        </Link>
        <FavoriteStar item={{ href, name: flow.name, kind: 'flow' }} />
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          title={open ? 'タブを閉じる' : 'タブを開く'}
          aria-expanded={open}
          className="p-0.5 rounded text-muted-foreground hover:text-foreground hover:bg-secondary/80 flex-shrink-0"
        >
          {open ? (
            <ChevronDown className="h-3.5 w-3.5" />
          ) : (
            <ChevronRight className="h-3.5 w-3.5" />
          )}
        </button>
      </div>
      {open && (
        <div className="ml-5 pl-2 mt-0.5 space-y-0.5 border-l border-border/60">
          {FLOW_LEAF_TABS.map((t) => {
            const tabHref = t.tab === 'flow' ? href : `${href}?tab=${t.tab}`
            const tabActive = currentTab === t.tab
            return (
              <Link
                key={t.tab}
                href={tabHref}
                onClick={onNavigate}
                title={t.name}
                className={cn(
                  'block px-3 py-1 rounded-md text-[11px] transition-colors',
                  'text-muted-foreground hover:text-foreground hover:bg-secondary',
                  tabActive && 'text-primary font-medium bg-primary/10'
                )}
              >
                {t.name}
              </Link>
            )
          })}
        </div>
      )}
    </div>
  )
}

// ASIS/TOBE サブグループ
function FlowKindGroup({
  label,
  flows,
  projectId,
  pathname,
  onNavigate,
}: {
  label: 'ASIS' | 'TOBE'
  flows: BusinessFlow[]
  projectId: string
  pathname: string
  onNavigate: () => void
}) {
  const [open, setOpen] = useState(true)
  if (flows.length === 0) return null

  return (
    <div>
      <button
        onClick={() => setOpen((v) => !v)}
        className="flex items-center gap-1 w-full px-2 py-1 text-xs font-semibold text-muted-foreground hover:text-foreground transition-colors"
      >
        {open ? (
          <ChevronDown className="h-3 w-3 flex-shrink-0" />
        ) : (
          <ChevronRight className="h-3 w-3 flex-shrink-0" />
        )}
        <span
          className={cn(
            'tracking-wide',
            label === 'ASIS' ? 'text-amber-600' : 'text-emerald-600'
          )}
        >
          {label}
        </span>
        <span className="ml-1 text-[10px] text-muted-foreground/70">({flows.length})</span>
      </button>
      {open && (
        <div className="space-y-0.5 pl-3">
          {flows.map((flow) => (
            <FlowLeaf
              key={flow.id}
              flow={flow}
              projectId={projectId}
              pathname={pathname}
              onNavigate={onNavigate}
            />
          ))}
        </div>
      )}
    </div>
  )
}

// 領域（SubProject）ノード（入れ子サブ領域 → 配下の ASIS/TOBE フロー）
// parentId による 領域→サブ領域 の入れ子をそのまま描画する。
function SubProjectNode({
  subProject,
  childSubProjectsByParent,
  flowsBySubProject,
  projectId,
  pathname,
  onNavigate,
}: {
  subProject: SubProject
  childSubProjectsByParent: Map<string | null, SubProject[]>
  flowsBySubProject: Map<string | null, BusinessFlow[]>
  projectId: string
  pathname: string
  onNavigate: () => void
}) {
  const childSubProjects = childSubProjectsByParent.get(subProject.id) ?? []
  const ownFlows = flowsBySubProject.get(subProject.id) ?? []

  // 配下（自領域 + 子孫サブ領域）に現在開いているフローがあれば初期展開
  const containsActive = useMemo(() => {
    const matches = (flows: BusinessFlow[]) =>
      flows.some((f) => pathname === `/dashboard/projects/${projectId}/flows/${f.id}`)
    if (matches(ownFlows)) return true
    const stack = [...childSubProjects]
    const seen = new Set<string>() // 循環(parentId ループ)で無限ループしないよう防止
    while (stack.length) {
      const c = stack.pop()!
      if (seen.has(c.id)) continue
      seen.add(c.id)
      if (matches(flowsBySubProject.get(c.id) ?? [])) return true
      stack.push(...(childSubProjectsByParent.get(c.id) ?? []))
    }
    return false
  }, [ownFlows, childSubProjects, childSubProjectsByParent, flowsBySubProject, pathname, projectId])

  const [open, setOpen] = useState(containsActive)

  // フローもサブ領域も無い空の領域は表示しない
  if (childSubProjects.length === 0 && ownFlows.length === 0) return null

  const totalCount = (() => {
    let n = ownFlows.length
    const stack = [...childSubProjects]
    const seen = new Set<string>() // 循環(parentId ループ)で無限ループしないよう防止
    while (stack.length) {
      const c = stack.pop()!
      if (seen.has(c.id)) continue
      seen.add(c.id)
      n += (flowsBySubProject.get(c.id) ?? []).length
      stack.push(...(childSubProjectsByParent.get(c.id) ?? []))
    }
    return n
  })()

  const asisFlows = ownFlows.filter((f) => f.kind === 'ASIS')
  const tobeFlows = ownFlows.filter((f) => f.kind === 'TOBE')

  return (
    <div>
      <button
        onClick={() => setOpen((v) => !v)}
        title={subProject.name}
        className={cn(
          'flex items-center gap-1.5 w-full px-2 py-1.5 rounded-md text-xs font-medium transition-colors',
          'text-foreground/80 hover:text-foreground hover:bg-secondary'
        )}
      >
        {open ? (
          <ChevronDown className="h-3.5 w-3.5 flex-shrink-0" />
        ) : (
          <ChevronRight className="h-3.5 w-3.5 flex-shrink-0" />
        )}
        <Layers className="h-3.5 w-3.5 flex-shrink-0 text-primary/70" />
        <span className="truncate">{subProject.name}</span>
        <span className="ml-auto text-[10px] text-muted-foreground/70">{totalCount}</span>
      </button>
      {open && (
        <div className="pl-3 mt-0.5 space-y-0.5 border-l border-border/60 ml-2">
          {/* 子領域（サブ領域・入れ子） */}
          {childSubProjects.map((child) => (
            <SubProjectNode
              key={child.id}
              subProject={child}
              childSubProjectsByParent={childSubProjectsByParent}
              flowsBySubProject={flowsBySubProject}
              projectId={projectId}
              pathname={pathname}
              onNavigate={onNavigate}
            />
          ))}
          {/* この領域直下のフロー（ASIS/TOBE 構造） */}
          <FlowKindGroup
            label="ASIS"
            flows={asisFlows}
            projectId={projectId}
            pathname={pathname}
            onNavigate={onNavigate}
          />
          <FlowKindGroup
            label="TOBE"
            flows={tobeFlows}
            projectId={projectId}
            pathname={pathname}
            onNavigate={onNavigate}
          />
        </div>
      )}
    </div>
  )
}

// 領域なし（領域未割当）のフローノード（ASIS/TOBE 構造）
function UnassignedNode({
  flows,
  projectId,
  pathname,
  onNavigate,
}: {
  flows: BusinessFlow[]
  projectId: string
  pathname: string
  onNavigate: () => void
}) {
  const containsActive = flows.some(
    (f) => pathname === `/dashboard/projects/${projectId}/flows/${f.id}`
  )
  const [open, setOpen] = useState(containsActive)

  if (flows.length === 0) return null

  const asisFlows = flows.filter((f) => f.kind === 'ASIS')
  const tobeFlows = flows.filter((f) => f.kind === 'TOBE')

  return (
    <div>
      <button
        onClick={() => setOpen((v) => !v)}
        title="領域なし"
        className={cn(
          'flex items-center gap-1.5 w-full px-2 py-1.5 rounded-md text-xs font-medium transition-colors',
          'text-foreground/80 hover:text-foreground hover:bg-secondary'
        )}
      >
        {open ? (
          <ChevronDown className="h-3.5 w-3.5 flex-shrink-0" />
        ) : (
          <ChevronRight className="h-3.5 w-3.5 flex-shrink-0" />
        )}
        <Layers className="h-3.5 w-3.5 flex-shrink-0 text-muted-foreground/60" />
        <span className="truncate">領域なし</span>
        <span className="ml-auto text-[10px] text-muted-foreground/70">{flows.length}</span>
      </button>
      {open && (
        <div className="pl-3 mt-0.5 space-y-0.5 border-l border-border/60 ml-2">
          <FlowKindGroup
            label="ASIS"
            flows={asisFlows}
            projectId={projectId}
            pathname={pathname}
            onNavigate={onNavigate}
          />
          <FlowKindGroup
            label="TOBE"
            flows={tobeFlows}
            projectId={projectId}
            pathname={pathname}
            onNavigate={onNavigate}
          />
        </div>
      )}
    </div>
  )
}

// 業務フローツリー全体（領域 → サブ領域 → ASIS/TOBE → フロー）
function FlowTree({
  projectId,
  subProjects,
  flows,
  pathname,
  onNavigate,
}: {
  projectId: string
  subProjects: SubProject[]
  flows: BusinessFlow[]
  pathname: string
  onNavigate: () => void
}) {
  if (flows.length === 0 && subProjects.length === 0) return null

  // 領域の親子インデックス（孤児はルート扱い）
  const validSubProjectIds = new Set(subProjects.map((s) => s.id))
  const childSubProjectsByParent = new Map<string | null, SubProject[]>()
  for (const s of subProjects) {
    const parent = s.parentId && validSubProjectIds.has(s.parentId) ? s.parentId : null
    const list = childSubProjectsByParent.get(parent) ?? []
    list.push(s)
    childSubProjectsByParent.set(parent, list)
  }
  const sortSubProjects = (a: SubProject, b: SubProject) =>
    (a.order ?? 0) - (b.order ?? 0) || a.name.localeCompare(b.name, 'ja')
  childSubProjectsByParent.forEach((list) => list.sort(sortSubProjects))

  // 領域IDごとのフロー（無効な領域参照は領域なし扱い）
  const flowsBySubProject = new Map<string | null, BusinessFlow[]>()
  for (const flow of flows) {
    const sid =
      flow.subProjectId && validSubProjectIds.has(flow.subProjectId) ? flow.subProjectId : null
    const list = flowsBySubProject.get(sid) ?? []
    list.push(flow)
    flowsBySubProject.set(sid, list)
  }

  const rootSubProjects = childSubProjectsByParent.get(null) ?? []
  const unassignedFlows = flowsBySubProject.get(null) ?? []

  return (
    <div className="mt-1 ml-2 pl-2 border-l border-border space-y-1 max-h-[40vh] overflow-y-auto">
      {/* 領域層（領域 → サブ領域 → ASIS/TOBE → フロー） */}
      {rootSubProjects.map((sp) => (
        <SubProjectNode
          key={sp.id}
          subProject={sp}
          childSubProjectsByParent={childSubProjectsByParent}
          flowsBySubProject={flowsBySubProject}
          projectId={projectId}
          pathname={pathname}
          onNavigate={onNavigate}
        />
      ))}

      {/* 領域未割当のフロー（領域なし） */}
      <UnassignedNode
        flows={unassignedFlows}
        projectId={projectId}
        pathname={pathname}
        onNavigate={onNavigate}
      />
    </div>
  )
}

// ====== サイドメニューお気に入り（ユーザー単位） ======

// お気に入り行が指す先の最新情報（名前・アイコン）。href で引く。
type FavoriteTarget = { name: string; icon: LucideIcon }

// kind ごとのフォールバックアイコン（対象がナビ定義・取得済み一覧から引けないとき用）。
function favoriteFallbackIcon(kind: SidebarFavorite['kind']): LucideIcon {
  if (kind === 'flow') return GitBranch
  return FileText
}

// お気に入りセクション（展開サイドバー最上部）。
// 開いているプロジェクトのお気に入り＋プロジェクト非依存項目だけを表示する。
function FavoritesSection({
  projectId,
  targetsByHref,
  isFavActive,
  onNavigate,
}: {
  projectId: string | null
  targetsByHref: Map<string, FavoriteTarget>
  isFavActive: (href: string) => boolean
  onNavigate: () => void
}) {
  const { favorites, loaded } = useSidebarFavorites()
  const visible = visibleFavorites(favorites, projectId)
  if (!loaded || visible.length === 0) return null

  return (
    <div className="pb-2 mb-1 border-b border-border/60 space-y-0.5">
      <div className="flex items-center gap-1.5 px-3 pb-1 text-[11px] font-semibold tracking-wide text-gray-400">
        <Star className="h-3.5 w-3.5 text-amber-400 fill-current" />
        お気に入り
      </div>
      {visible.map((f) => {
        const target = targetsByHref.get(f.href)
        const Icon = target?.icon ?? favoriteFallbackIcon(f.kind)
        const name = target?.name ?? f.name
        return (
          <div
            key={f.href}
            className={cn('sidebar-link group pr-1.5', isFavActive(f.href) && 'active')}
          >
            <Link
              href={f.href}
              onClick={onNavigate}
              title={name}
              className="flex items-center gap-3 flex-1 min-w-0"
            >
              <Icon className="h-5 w-5 flex-shrink-0" />
              <span className="min-w-0 break-words text-sm leading-snug">{name}</span>
            </Link>
            <FavoriteStar item={f} />
          </div>
        )
      })}
    </div>
  )
}

// 縮小表示のお気に入り（最上部にアイコンで並べ、下を線で区切る）。
function CollapsedFavorites({
  projectId,
  targetsByHref,
  isFavActive,
  onNavigate,
}: {
  projectId: string | null
  targetsByHref: Map<string, FavoriteTarget>
  isFavActive: (href: string) => boolean
  onNavigate: () => void
}) {
  const { favorites, loaded } = useSidebarFavorites()
  const visible = visibleFavorites(favorites, projectId)
  if (!loaded || visible.length === 0) return null

  return (
    <div>
      <div className="space-y-0.5">
        {visible.map((f) => {
          const target = targetsByHref.get(f.href)
          return (
            <CollapsedNavLink
              key={f.href}
              item={{
                name: target?.name ?? f.name,
                href: f.href,
                icon: target?.icon ?? favoriteFallbackIcon(f.kind),
              }}
              isActive={isFavActive(f.href)}
              onNavigate={onNavigate}
            />
          )
        })}
      </div>
      <div className="h-px bg-border my-1.5" />
    </div>
  )
}

// ====== 縮小（アイコンのみ）サイドバー用ヘルパー ======

// 縮小時にアイコン下へ表示する短縮ラベル（全名は title 属性で補完）
const COLLAPSED_SHORT_LABELS: Record<string, string> = {
  'ダッシュボード': 'ホーム',
  '帳票一覧（input/output）': '帳票一覧',
  '業務定義シート': '業務定義',
  'データカタログ': 'カタログ',
  'オブジェクト関係性マップ': 'オブジェクト',
  'ステークホルダーマネジメント': 'ステーク…',
  'リスクマネジメント': 'リスク…',
  '背景・目的': '背景',
  '変更履歴': '履歴',
  'GAP（課題）': 'GAP',
  'ページ別スクリーンショット': 'スクショ',
}

function collapsedLabel(name: string): string {
  const mapped = COLLAPSED_SHORT_LABELS[name]
  if (mapped) return mapped
  // 未登録の長い名前は 5 文字 + … に短縮（全名は title で確認できる）
  return name.length > 6 ? `${name.slice(0, 5)}…` : name
}

// 縮小時のグループ小見出し（2〜3文字程度）
const COLLAPSED_GROUP_LABELS: Record<string, string> = {
  'ナレッジ': '知識',
  '共通マスタ': 'マスタ',
  '現状把握': '現状',
  '現状システム把握': '現シス',
  '課題・打ち手': '課題',
}

// 縮小時のナビ項目（アイコン＋その下に小さな名前の縦積み）
function CollapsedNavLink({
  item,
  isActive,
  onNavigate,
}: {
  item: { name: string; href: string; icon: LucideIcon }
  isActive: boolean
  onNavigate: () => void
}) {
  return (
    <Link
      href={item.href}
      onClick={onNavigate}
      title={item.name}
      className={cn(
        'w-full flex flex-col items-center gap-0.5 py-2 px-0.5 rounded-lg transition-colors',
        'text-muted-foreground hover:text-foreground hover:bg-secondary',
        isActive && 'text-primary font-medium bg-primary/10'
      )}
    >
      <item.icon className="h-5 w-5 flex-shrink-0" />
      <span className="w-full text-[9px] leading-tight text-center truncate">
        {collapsedLabel(item.name)}
      </span>
    </Link>
  )
}

// 縮小時のグループ区切り（薄い線＋短い小見出し）
function CollapsedGroupDivider({ label }: { label: string }) {
  return (
    <div className="flex items-center gap-1 pt-3 pb-1" title={label}>
      <div className="h-px flex-1 bg-border" />
      <span className="text-[9px] font-semibold tracking-wide text-muted-foreground/70 whitespace-nowrap">
        {COLLAPSED_GROUP_LABELS[label] ?? label}
      </span>
      <div className="h-px flex-1 bg-border" />
    </div>
  )
}

// ====== ナビ項目（ページ内タブを子に持てる）======

// 子（ページ内タブ）。href は親の href + ?tab=<tab>。
type NavItem = ProjectNavigationItem

// 展開サイドバーのナビ項目。
// - children を持たない場合は従来どおり単純な Link。
// - children（ページ内タブ）を持つ場合は、親行（ページ名リンク＋シェブロン）の下に
//   子リンク（?tab=<tab> へ遷移）を折りたためる「メニューダウン」として描画する。
function ProjectNavItem({
  item,
  isActive,
  currentTab,
  onNavigate,
}: {
  item: NavItem
  isActive: boolean
  // 現在の ?tab=（未指定なら null）。親ページがアクティブなときの子ハイライト判定に使う。
  currentTab: string | null
  onNavigate: () => void
}) {
  const hasChildren = !!item.children && item.children.length > 0
  // 親ページがアクティブなら初期展開。
  const [open, setOpen] = useState(isActive)
  // 別ページから遷移してアクティブになったら自動展開（手動で閉じた状態は遷移までは維持）。
  useEffect(() => {
    if (isActive) setOpen(true)
  }, [isActive])
  const [inView, chooseSection] = useSectionInView(isActive ? (item.children ?? []).flatMap((child) => child.hash ?? []) : [])

  if (!hasChildren) {
    return (
      <div className={cn('sidebar-link ml-2 pr-1.5 group', isActive && 'active')}>
        <Link
          href={item.href}
          onClick={onNavigate}
          title={item.name}
          className="flex items-center gap-3 flex-1 min-w-0"
        >
          <item.icon className="h-5 w-5 flex-shrink-0" />
          <span className="min-w-0 break-words text-sm leading-snug">{item.name}</span>
        </Link>
        <FavoriteStar item={{ href: item.href, name: item.name, kind: 'page' }} />
        {isActive && <ChevronRight className="h-4 w-4 text-primary" />}
      </div>
    )
  }

  // 既定（先頭）タブ。?tab= 未指定で親がアクティブなときは先頭タブを選択中とみなす。
  const defaultTab = item.children![0].tab
  const activeTab = isActive ? (currentTab ?? defaultTab) : null
  const isChildActive = (child: ProjectNavigationChild) => (child.hash ? inView === child.hash : !!activeTab && activeTab === child.tab)

  return (
    <div>
      {/* 親行: ページ名はリンク（既定タブへ）、右端シェブロンで子（タブか、ページの中の場所）の開閉 */}
      <div className={cn('sidebar-link ml-2 pr-1.5 group', isActive && 'active')}>
        <Link
          href={item.href}
          onClick={onNavigate}
          title={item.name}
          className="flex items-center gap-3 flex-1 min-w-0"
        >
          <item.icon className="h-5 w-5 flex-shrink-0" />
          <span className="min-w-0 break-words text-sm leading-snug">{item.name}</span>
        </Link>
        <FavoriteStar item={{ href: item.href, name: item.name, kind: 'page' }} />
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          title={open ? '折りたたむ' : '展開'}
          aria-label={`${item.name}を${open ? '折りたたむ' : '展開'}`}
          aria-expanded={open}
          className="p-0.5 rounded-md text-muted-foreground hover:text-foreground hover:bg-secondary transition-colors flex-shrink-0"
        >
          {open ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
        </button>
      </div>
      {open && (
        <div className="ml-6 pl-2 mt-0.5 space-y-0.5 border-l border-border/60">
          {item.children!.map((child) => {
            const childActive = isChildActive(child)
            return (
              <Link
                key={child.tab ?? child.hash}
                href={child.hash ? `${item.href}#${child.hash}` : `${item.href}?tab=${child.tab}`}
                aria-current={childActive ? 'true' : undefined}
                onClick={() => {
                  if (child.hash) chooseSection(child.hash)
                  onNavigate()
                }}
                title={child.name}
                className={cn(
                  'flex items-center gap-2 px-3 py-1.5 rounded-md text-xs transition-colors',
                  'text-muted-foreground hover:text-foreground hover:bg-secondary',
                  childActive && 'text-primary font-medium bg-primary/10',
                )}
              >
                <span className="truncate">{child.name}</span>
              </Link>
            )
          })}
        </div>
      )}
    </div>
  )
}

export default function DashboardLayout({
  children,
}: {
  children: React.ReactNode
}) {
  const pathname = usePathname()
  const searchParams = useSearchParams()
  const [sidebarOpen, setSidebarOpen] = useState(false)
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false)

  const projectId = useMemo(() => extractProjectId(pathname), [pathname])
  const projectName = useProjectName(projectId)
  const { subProjects, flows } = useFlowTree(projectId)
  const meetingDocs = useMeetingDocsTree(projectId)
  const sessionExpired = useSessionExpired()
  const { isSuperAdmin } = useCurrentUser()
  // お気に入り（ユーザー単位・UserSetting.settings に保存）。context で各行の星へ配る。
  const favoritesState = useSidebarFavoritesState()

  // プロジェクト非依存のトップナビ（フラット）
  // ガイド（全体マニュアル）はプロジェクトに依存しない汎用マニュアルなので、
  // トップレベル（/dashboard/guide）に置きトップナビへ常設する。
  const baseNav = useMemo(() => {
    const nav = [
      { name: 'ダッシュボード', href: '/dashboard', icon: Home },
      { name: 'ガイド', href: '/dashboard/guide', icon: Compass },
      { name: '会社', href: '/dashboard/organizations', icon: Building2 },
      { name: 'プロジェクト', href: '/dashboard/projects', icon: FolderOpen },
      { name: '取込バッチ', href: '/dashboard/batches', icon: Inbox },
    ]

    // すべての管理者のみ「会社管理（全社）」を表示
    if (isSuperAdmin) {
      nav.push({ name: '会社管理', href: '/dashboard/companies', icon: Building2 })
    }

    return nav
  }, [isSuperAdmin])

  // プロジェクト依存のナビ（ステージごとにグループ化した構造）
  const projectGroups = useMemo(() => {
    if (!projectId) return []
    const base = `/dashboard/projects/${projectId}`
    const knowledgeNavigation = buildKnowledgeNavigation(projectId)
    return [
      knowledgeNavigation.background,
      knowledgeNavigation.knowledge,
      {
        label: '共通マスタ',
        items: [
          { name: '領域', href: `${base}/domains`, icon: Layers },
          { name: '帳票一覧（input/output）', href: `${base}/io-types`, icon: ArrowLeftRight },
          { name: 'システム', href: `${base}/systems`, icon: Server },
          { name: '制約条件', href: `${base}/constraints`, icon: Lock },
          { name: '一次データ所在', href: `${base}/data-source-locations`, icon: MapPin },
          { name: '用語集・用語対応表', href: `${base}/glossary`, icon: BookMarked },
          { name: 'ロール', href: `${base}/roles`, icon: UserCog },
          { name: '会議マスタ', href: `${base}/meetings`, icon: CalendarClock },
          { name: '実会議（議事録）', href: `${base}/meeting-occurrences`, icon: FileText },
          { name: 'ミーティングドキュメント', href: `${base}/meeting-documents`, icon: FileText },
        ],
      },
      {
        label: '現状把握',
        items: [
          { name: 'ASIS管理', href: `${base}/asis`, icon: ClipboardList },
          { name: '業務イメージボード', href: `${base}/image-board`, icon: Presentation },
          { name: '業務定義シート', href: `${base}/business-definition`, icon: FileSpreadsheet },
          { name: '業務一覧', href: `${base}/business-list`, icon: ListChecks },
        ],
      },
      {
        label: '現状システム把握',
        items: [
          { name: '外部連携', href: `${base}/integrations`, icon: Plug },
          { name: 'ページ別スクリーンショット', href: `${base}/page-screenshots`, icon: ImageIcon },
          { name: 'DFD', href: `${base}/dfd`, icon: Share2 },
          { name: 'オブジェクト関係性マップ', href: `${base}/object-map`, icon: Boxes },
          { name: 'ER図', href: `${base}/er-diagram`, icon: Table2 },
          { name: 'データカタログ', href: `${base}/catalog`, icon: Database },
        ],
      },
      {
        label: '課題・打ち手',
        items: [
          { name: '課題ツリー', href: `${base}/issue-trees`, icon: Network },
          {
            name: 'GAP（課題）',
            href: `${base}/gap-items`,
            icon: GitCompare,
            children: [
              { name: 'GAP一覧', tab: 'list' },
              { name: '分析', tab: 'analysis' },
              { name: '課題一覧 / 対応表', tab: 'ledger' },
            ],
          },
        ],
      },
      {
        label: '設計',
        items: [
          { name: 'TOBE管理', href: `${base}/tobe`, icon: Target },
          { name: 'ロードマップ', href: `${base}/roadmap`, icon: MapIcon },
          { name: '要求定義', href: `${base}/requirements`, icon: FileText },
          { name: '画面一覧', href: `${base}/screens`, icon: MonitorSmartphone },
          { name: 'CRUD表', href: `${base}/crud-matrix`, icon: Grid3X3 },
          { name: '俯瞰思考', href: `${base}/overview-matrix`, icon: TableProperties },
          { name: '業務KPI', href: `${base}/business-kpi`, icon: Goal },
          { name: 'AI精度指標', href: `${base}/ai-accuracy`, icon: Gauge },
        ],
      },
      {
        label: '推進',
        items: [
          {
            name: 'ステークホルダーマネジメント',
            href: `${base}/stakeholder-management`,
            icon: Users,
            children: [
              { name: 'ステークホルダー', tab: 'stakeholders' },
              { name: '関心事', tab: 'interests' },
              { name: '会議・報告', tab: 'meetings' },
              { name: '導入状況', tab: 'adoption' },
            ],
          },
          { name: 'リスクマネジメント', href: `${base}/risk-management`, icon: ShieldAlert },
          { name: '確認事項・ご意見', href: `${base}/inquiries`, icon: MessageCircleQuestion },
          { name: '決定の記録', href: `${base}/decisions`, icon: Gavel },
          { name: 'タスク管理', href: `${base}/tasks`, icon: ListTodo },
          { name: '看板', href: `${base}/tasks?view=board`, icon: Kanban },
          { name: 'アジャイル', href: `${base}/tasks/agile`, icon: Layers },
          { name: 'WBS/ガント', href: `${base}/tasks/gantt`, icon: GanttChartSquare },
          { name: '変更履歴', href: `${base}/history`, icon: History },
          { name: '日次ダイジェスト', href: `${base}/daily-digests`, icon: NotebookText },
        ],
      },
      {
        label: '設定',
        items: [
          { name: '処理状況', href: `${base}/jobs`, icon: Activity },
          { name: 'AI使用量', href: `${base}/ai-usage`, icon: BarChart3 },
          { name: 'AIモデルとプロンプト', href: `${base}/rag/settings`, icon: SlidersHorizontal },
          {
            name: '設定',
            href: `${base}/settings`,
            icon: Settings,
            children: [
              { name: '一般', tab: 'general' },
              { name: 'ロール', tab: 'roles' },
            ],
          },
          { name: 'メンバー権限', href: `${base}/members`, icon: Users },
        ],
      },
    ]
  }, [projectId])

  // アカウント（最下部、フラット）
  const accountNav = useMemo(
    () => [{ name: 'アカウント', href: '/dashboard/settings', icon: Settings }],
    [],
  )

  // アクティブ判定。同じメニューの中では、いちばん細かく当てはまる項目だけを選択中にする。
  const navGroups = [
    baseNav.map((i) => i.href),
    accountNav.map((i) => i.href),
    projectGroups.flatMap((g) => g.items.map((i) => i.href)),
  ]
  const navHrefs = new Set(navGroups.flat())
  const activeHrefs = new Set(
    navGroups.flatMap((hrefs) => activeNavHrefs(hrefs, pathname, searchParams)),
  )
  // メニューに無いお気に入り（個別のフローや ?doc= 付き）は、その href だけで判定する。
  const isLinkActive = (href: string) =>
    navHrefs.has(href) ? activeHrefs.has(href) : matchesNavHref(href, pathname, searchParams)

  // お気に入り行の表示用に、現在把握している遷移先（ナビ項目・フロー・会議ドキュメント）を
  // href で引けるようにしておく。登録後に対象の名前が変わっても最新名・アイコンで表示するため。
  const favoriteTargetsByHref = useMemo(() => {
    const map = new Map<string, { name: string; icon: LucideIcon }>()
    for (const item of baseNav) map.set(item.href, { name: item.name, icon: item.icon })
    for (const item of accountNav) map.set(item.href, { name: item.name, icon: item.icon })
    for (const group of projectGroups) {
      for (const item of group.items) map.set(item.href, { name: item.name, icon: item.icon })
    }
    if (projectId) {
      for (const f of flows) {
        map.set(`/dashboard/projects/${projectId}/flows/${f.id}`, {
          name: f.name,
          icon: GitBranch,
        })
      }
      const docBase = `/dashboard/projects/${projectId}/meeting-documents`
      for (const d of meetingDocs.docs) {
        map.set(`${docBase}?doc=${d.id}`, {
          name: d.title || '無題のドキュメント',
          icon: FileText,
        })
      }
    }
    return map
  }, [baseNav, accountNav, projectGroups, projectId, flows, meetingDocs.docs])

  return (
    <SidebarFavoritesContext.Provider value={favoritesState}>
    <div className="min-h-screen bg-background">
      {/* Mobile header（safe-area: ノッチ分を上に足す） */}
      <div className="lg:hidden fixed top-0 left-0 right-0 z-40 bg-card/95 backdrop-blur-sm border-b border-border px-4 pb-3 pt-[calc(0.75rem+var(--safe-top))]">
        <div className="flex items-center justify-between">
          <Link href="/dashboard" className="flex items-center gap-2">
            <div className="w-8 h-8 rounded-lg bg-primary/20 flex items-center justify-center border border-primary/30">
              <Database className="h-4 w-4 text-primary" />
            </div>
            <span className="font-mono font-semibold text-foreground">Brain Pro</span>
          </Link>
          <button
            onClick={() => setSidebarOpen(!sidebarOpen)}
            className="p-2 rounded-lg text-muted-foreground hover:text-foreground hover:bg-secondary transition-colors"
          >
            <Menu className="h-5 w-5" />
          </button>
        </div>
      </div>

      {/* Sidebar */}
      <aside
        className={cn(
          'fixed inset-y-0 left-0 z-50 bg-card border-r border-border transform transition-all duration-200 ease-in-out',
          // safe-area: ドロワー内の先頭・末尾がノッチ／ホームバーに隠れないようにする
          'pt-[var(--safe-top)] pb-[var(--safe-bottom)]',
          sidebarOpen ? 'translate-x-0' : '-translate-x-full',
          'lg:translate-x-0',
          sidebarCollapsed ? 'lg:w-20' : 'lg:w-64',
          'w-64'
        )}
      >
        {/* ===== 展開表示（モバイルは常にこちら。lg は非縮小時のみ） ===== */}
        <div className={cn('flex flex-col h-full', sidebarCollapsed && 'lg:hidden')}>
          {/* Logo（プロジェクトを開いている間は左上をプロジェクト名にする） */}
          <div className="flex items-center justify-between px-4 py-4 border-b border-border">
            <Link
              href={projectId ? `/dashboard/projects/${projectId}` : '/dashboard'}
              title={projectId ? projectName || 'プロジェクト' : 'Brain Pro'}
              className="flex min-w-0 flex-1 items-center gap-3"
            >
              <div className="w-9 h-9 flex-shrink-0 rounded-lg bg-primary/20 flex items-center justify-center border border-primary/30 glow-cyan">
                <Database className="h-5 w-5 text-primary" />
              </div>
              <span className="truncate font-mono text-lg font-semibold text-foreground">
                {projectId ? projectName || 'プロジェクト' : 'Brain Pro'}
              </span>
            </Link>
            <button
              onClick={() => setSidebarCollapsed(true)}
              title="メニューを縮小"
              className="ml-1 hidden lg:flex p-1.5 rounded-lg text-muted-foreground hover:text-foreground hover:bg-secondary transition-colors flex-shrink-0"
            >
              <PanelLeftClose className="h-4 w-4" />
            </button>
          </div>
          <CompanySwitcher />

          {/* Navigation */}
          <nav className="flex-1 px-3 py-4 space-y-1 overflow-y-auto">
            {/* お気に入り（ユーザー単位・最上部）。開いているプロジェクト＋共通項目のみ */}
            <FavoritesSection
              projectId={projectId}
              targetsByHref={favoriteTargetsByHref}
              isFavActive={isLinkActive}
              onNavigate={() => setSidebarOpen(false)}
            />

            {/* プロジェクト非依存のトップナビ（フラット・ガイド含む） */}
            {baseNav.map((item) => {
              const isActive = isLinkActive(item.href)
              return (
                <div
                  key={item.name}
                  className={cn('sidebar-link group pr-1.5', isActive && 'active')}
                >
                  <Link
                    href={item.href}
                    onClick={() => setSidebarOpen(false)}
                    title={item.name}
                    className="flex items-center gap-3 flex-1 min-w-0"
                  >
                    <item.icon className="h-5 w-5 flex-shrink-0" />
                    <span className="min-w-0 break-words text-sm leading-snug">{item.name}</span>
                  </Link>
                  <FavoriteStar item={{ href: item.href, name: item.name, kind: 'page' }} />
                  {isActive && <ChevronRight className="h-4 w-4 text-primary" />}
                </div>
              )
            })}

            {/* プロジェクト名は左上ロゴ位置に表示するため、ここでの重複ヘッダーは廃止。
                プロジェクトを開いている間の区切りとして薄い境界線だけ残す。 */}
            {projectId && <div className="pt-2 mb-1 border-t border-border/60" />}

            {/* ステージごとにグループ化したプロジェクトナビ
                （業務フローブラウザは「現状把握」グループ配下に階層表示する。下記参照） */}
            {projectId &&
              projectGroups.map((group) => (
                <div key={group.label} className="space-y-0.5">
                  {/* グループ見出し */}
                  <div className="text-[11px] font-semibold text-gray-400 tracking-wide px-3 pt-3">
                    {group.label}
                  </div>
                  {group.items.map((item) => item.href === `/dashboard/projects/${projectId}/dfd` ? (
                    <DfdTree
                      key={item.name}
                      projectId={projectId}
                      item={item}
                      active={isLinkActive(item.href)}
                      flowId={searchParams.get('flow')}
                      diagramId={searchParams.get('diagram')}
                      onNavigate={() => setSidebarOpen(false)}
                    />
                  ) : (
                    <ProjectNavItem
                      key={item.name}
                      item={item}
                      isActive={isLinkActive(item.href)}
                      currentTab={searchParams.get('tab')}
                      onNavigate={() => setSidebarOpen(false)}
                    />
                  ))}
                  {/* 業務フローブラウザ（領域 → サブ領域 → ASIS/TOBE → フロー）は
                      ASIS/TOBE 業務フローの一覧なので「現状把握」グループ配下に階層表示する。
                      以前はサイドメニュー最上部に浮いていたのをここへ移動。 */}
                  {group.label === '現状把握' && projectId && (
                    <div className="ml-2 space-y-0.5">
                      <Link
                        href={`/dashboard/projects/${projectId}/flows`}
                        title="業務フロー"
                        onClick={() => setSidebarOpen(false)}
                        className={cn(
                          'flex items-center gap-1.5 rounded px-3 py-1 text-[11px] font-semibold tracking-wide text-gray-500 hover:bg-gray-100',
                          pathname === `/dashboard/projects/${projectId}/flows` && 'bg-primary/10 text-primary',
                        )}
                      >
                        <GitBranch className="h-3.5 w-3.5 text-primary/70" />
                        業務フロー
                      </Link>
                      <FlowTree
                        projectId={projectId}
                        subProjects={subProjects}
                        flows={flows}
                        pathname={pathname}
                        onNavigate={() => setSidebarOpen(false)}
                      />
                    </div>
                  )}
                  {/* 会議別ドキュメント（ミーティングドキュメント項目の下にぶら下げる）。
                      ミーティングドキュメントは「共通マスタ」グループの最後の項目なので、ここに描画する。 */}
                  {group.label === '共通マスタ' && projectId && (
                    <MeetingDocsTree
                      projectId={projectId}
                      data={meetingDocs}
                      pathname={pathname}
                      currentDoc={searchParams.get('doc')}
                      currentOcc={searchParams.get('occ')}
                      currentGtab={searchParams.get('gtab')}
                      onNavigate={() => setSidebarOpen(false)}
                    />
                  )}
                </div>
              ))}

            {/* アカウント（最下部、フラット） */}
            <div className="pt-3 mt-1">
              {accountNav.map((item) => {
                const isActive = isLinkActive(item.href)
                return (
                  <div
                    key={item.name}
                    className={cn('sidebar-link group pr-1.5', isActive && 'active')}
                  >
                    <Link
                      href={item.href}
                      onClick={() => setSidebarOpen(false)}
                      title={item.name}
                      className="flex items-center gap-3 flex-1 min-w-0"
                    >
                      <item.icon className="h-5 w-5 flex-shrink-0" />
                      <span className="min-w-0 break-words text-sm leading-snug">{item.name}</span>
                    </Link>
                    <FavoriteStar item={{ href: item.href, name: item.name, kind: 'page' }} />
                    {isActive && <ChevronRight className="h-4 w-4 text-primary" />}
                  </div>
                )
              })}
            </div>

            {/* Hint when no project selected */}
            {!projectId && (
              <div className="pt-6 px-1">
                <div className="p-3 rounded-lg bg-primary/5 border border-primary/20">
                  <div className="flex items-start gap-2">
                    <Zap className="h-4 w-4 text-primary mt-0.5" />
                    <p className="text-xs text-muted-foreground leading-relaxed">
                      プロジェクトを選択すると、データカタログ・業務フロー・ロール管理メニューが表示されます
                    </p>
                  </div>
                </div>
              </div>
            )}
          </nav>

          {/* User section */}
          <div className="px-3 py-4 border-t border-border">
            <button
              onClick={backToLogin}
              className="sidebar-link w-full justify-start text-red-400 hover:text-red-300 hover:bg-red-500/10"
            >
              <LogOut className="h-5 w-5 flex-shrink-0" />
              <span className="text-sm">ログアウト</span>
            </button>
          </div>
        </div>

        {/* ===== 縮小（アイコンのみ）表示: lg かつ縮小時のみ ===== */}
        <div className={cn('hidden h-full flex-col', sidebarCollapsed && 'lg:flex')}>
          {/* 縮小カラム全体をスクロール（スクロールバーは細く、アイコンに重ねない） */}
          <div className="sidebar-scroll flex-1 min-h-0 overflow-y-auto">
            {/* ヘッダー（ロゴ＋展開トグル）: sticky でアイコン列と重ならない */}
            <div className="sticky top-0 z-10 bg-card border-b border-border flex flex-col items-center gap-1 px-1.5 py-3">
              <Link href="/dashboard" title="ダッシュボード">
                <div className="w-9 h-9 rounded-lg bg-primary/20 flex items-center justify-center border border-primary/30 glow-cyan">
                  <Database className="h-5 w-5 text-primary" />
                </div>
              </Link>
              <button
                onClick={() => setSidebarCollapsed(false)}
                title="メニューを展開"
                className="p-1.5 rounded-lg text-muted-foreground hover:text-foreground hover:bg-secondary transition-colors"
              >
                <PanelLeft className="h-4 w-4" />
              </button>
            </div>

            {/* アイコン列（アイコン＋その下に名前） */}
            <nav className="px-1.5 py-2 space-y-0.5">
              {/* お気に入り（最上部） */}
              <CollapsedFavorites
                projectId={projectId}
                targetsByHref={favoriteTargetsByHref}
                isFavActive={isLinkActive}
                onNavigate={() => setSidebarOpen(false)}
              />

              {/* プロジェクト非依存のトップナビ（ガイド含む） */}
              {baseNav.map((item) => (
                <CollapsedNavLink
                  key={item.name}
                  item={item}
                  isActive={isLinkActive(item.href)}
                  onNavigate={() => setSidebarOpen(false)}
                />
              ))}

              {/* プロジェクト依存ナビ（グループは薄い線＋小見出しで区切る。
                  FlowTree は縮小時は描画しない（領域はグループ内アイコンから辿れる） */}
              {projectId &&
                projectGroups.map((group) => (
                  <div key={group.label}>
                    <CollapsedGroupDivider label={group.label} />
                    <div className="space-y-0.5">
                      {group.items.map((item) => (
                        <CollapsedNavLink
                          key={item.name}
                          item={item}
                          isActive={isLinkActive(item.href)}
                          onNavigate={() => setSidebarOpen(false)}
                        />
                      ))}
                    </div>
                  </div>
                ))}

              {/* アカウント（最下部、フラット） */}
              <div className="pt-2 mt-2 border-t border-border space-y-0.5">
                {accountNav.map((item) => (
                  <CollapsedNavLink
                    key={item.name}
                    item={item}
                    isActive={isLinkActive(item.href)}
                    onNavigate={() => setSidebarOpen(false)}
                  />
                ))}
              </div>
            </nav>
          </div>

          {/* ログアウト（最下部固定） */}
          <div className="px-1.5 py-2 border-t border-border">
            <button
              onClick={backToLogin}
              title="ログアウト"
              className="w-full flex flex-col items-center gap-0.5 py-2 px-0.5 rounded-lg text-red-400 hover:text-red-300 hover:bg-red-500/10 transition-colors"
            >
              <LogOut className="h-5 w-5 flex-shrink-0" />
              <span className="w-full text-[9px] leading-tight text-center truncate">ログアウト</span>
            </button>
          </div>
        </div>
      </aside>

      {/* Mobile overlay */}
      {sidebarOpen && (
        <div
          className="fixed inset-0 z-40 bg-black/50 backdrop-blur-sm lg:hidden"
          onClick={() => setSidebarOpen(false)}
        />
      )}

      {/* ログイン切れの案内。入力中の内容を控えられるよう、勝手には画面を移さない */}
      {sessionExpired && (
        <div
          role="alert"
          className="fixed inset-x-0 bottom-0 z-[100] flex flex-wrap items-center justify-center gap-3 border-t border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800 pb-[calc(0.75rem+var(--safe-bottom))]"
        >
          <span>ログインの有効期限が切れたため、以降の変更は保存されません。入力中の内容を控えてから、再ログインしてください。</span>
          <button onClick={backToLogin} className="rounded-md bg-red-600 px-3 py-1.5 font-medium text-white hover:bg-red-700">
            再ログイン
          </button>
        </div>
      )}

      {/* Main content（モバイルはヘッダー高 3.5rem + ノッチ分だけ下げる） */}
      <main className={cn(
        "min-h-screen pt-[calc(3.5rem+var(--safe-top))] lg:pt-0 transition-all duration-200",
        sidebarCollapsed ? 'lg:pl-20' : 'lg:pl-64',
        // 右側のパネル（SidePanel）を開いている間は、その分だけ狭める
        'lg:pr-[var(--side-panel,0px)]'
      )}>
        {/* 図のページ（CanvasPage）は余白なしで画面いっぱいに出す */}
        {/* 閲覧専用の印と、右上の小物は、上の帯（data-page-bar / data-canvas-page）と同じ高さに並べる */}
        <div className="p-4 pb-[calc(1rem+var(--safe-bottom))] lg:px-6 has-[[data-canvas-page]]:!p-0 [&:has([data-canvas-page],[data-page-bar])_[data-read-only-banner]]:hidden [&:has([data-canvas-page],[data-page-bar])_[data-rag-label]]:hidden lg:[&:has([data-canvas-page],[data-page-bar])_[data-page-strip]]:top-2.5">{children}</div>
      </main>
    </div>
    </SidebarFavoritesContext.Provider>
  )
}
