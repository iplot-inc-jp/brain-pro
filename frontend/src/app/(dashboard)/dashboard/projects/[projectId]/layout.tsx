'use client'

import { useParams, usePathname } from 'next/navigation'
import { ClientSideSuspense } from '@liveblocks/react'
import { useProjectAccess } from '@/hooks/use-project-access'
import { ReadOnlyProvider, ReadOnlyBanner } from '@/components/read-only-context'
import { RoomProvider, roomIdForProject } from '@/lib/liveblocks.config'
import { PageStrip } from '@/components/presence/PageStrip'
import { WhoIsOnline } from '@/components/presence/WhoIsOnline'
import { LiveCursors } from '@/components/presence/LiveCursors'
import { PresencePageSync } from '@/components/presence/PresencePageSync'
import { RoomConnectionGuard } from '@/components/presence/RoomConnectionGuard'
import { PageHistoryBody, PageHistoryControls, PageHistoryProvider } from '@/components/history/page-history'
import { RagSummaryAction } from '@/components/rag/RagSummaryAction'

/**
 * プロジェクト配下（/dashboard/projects/[projectId]/...）共通レイアウト。
 *
 * - my-access から実効権限を取得し ReadOnlyContext で配下に供給する（閲覧専用バナー）。
 * - Liveblocks RoomProvider（room=project:{projectId}）で全サブページにプレゼンスを付与。
 *   オンライン表示（WhoIsOnline）とライブカーソル（LiveCursors）を1回だけ設置する。
 *   トークン取得に失敗（秘密鍵未設定/401）してもページは通常表示される（グレースフルデグレード）。
 * - 右上に「戻す・やり直す・操作履歴」を出し、⌘Z をどのページでも効かせる。
 */
export default function ProjectScopedLayout({
  children,
}: {
  children: React.ReactNode
}) {
  const params = useParams()
  const projectId = (params?.projectId as string) ?? null
  const pathname = usePathname()
  const { level, canEdit, loading } = useProjectAccess(projectId)

  const body = (
    <>
      <ReadOnlyBanner />
      {children}
    </>
  )

  if (!projectId) {
    return <ReadOnlyProvider value={{ canEdit, level, loading }}>{body}</ReadOnlyProvider>
  }

  return (
    <ReadOnlyProvider value={{ canEdit, level, loading }}>
      <PageHistoryProvider projectId={projectId} canEdit={canEdit}>
        <RoomProvider
          id={roomIdForProject(projectId)}
          initialPresence={{ page: pathname, cursor: null, space: 'screen' }}
        >
          {/* タブ非表示/アイドル時に切断して Liveblocks の「毎分課金」を抑える。 */}
          <RoomConnectionGuard />
          <ClientSideSuspense fallback={null}>
            {() => (
              <>
                <PresencePageSync />
                <LiveCursors />
              </>
            )}
          </ClientSideSuspense>
          <PageStrip>
            <PageHistoryControls />
            <RagSummaryAction projectId={projectId} pathname={pathname} />
            <ClientSideSuspense fallback={null}>{() => <WhoIsOnline />}</ClientSideSuspense>
          </PageStrip>
          <PageHistoryBody>{body}</PageHistoryBody>
        </RoomProvider>
      </PageHistoryProvider>
    </ReadOnlyProvider>
  )
}
