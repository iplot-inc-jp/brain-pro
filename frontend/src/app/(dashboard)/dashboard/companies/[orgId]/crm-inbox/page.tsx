'use client'

/**
 * CRM受信箱。CRM から届いたチャットの部屋と会議を、案件ごとにプロジェクトへ振り分ける。
 * 受け口・鍵と全体の振り分けは会社の管理者、メンバーは参画しているプロジェクトへの割り振りだけ（MemberView）。
 */

import { BarSearch, BarTabs, BarTools } from '@/components/ui/page-bar-tools';
import { useCallback, useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { useParams } from 'next/navigation'
import { Loader2, Pause, Play, Trash2, X } from 'lucide-react'
import { CompanyHeader } from '@/components/company/company-header'
import { ApiKeyLine } from '@/components/crm-inbox/api-key'
import { KeysDialog, SetupPanel, StatusLine } from '@/components/crm-inbox/connection'
import { MemberView } from '@/components/crm-inbox/member-view'
import { PreviewDialog } from '@/components/crm-inbox/preview-dialog'
import { ProjectColumn } from '@/components/crm-inbox/project-column'
import { sameItem, SortTree } from '@/components/crm-inbox/sort-tree'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { HeaderMenuAction } from '@/components/ui/header-menu'
import { HowToPanel } from '@/components/ui/how-to-panel'
import { PickField, type PickOption } from '@/components/ui/pick-field'
import {
  applyChanges, changesBack, changesTo, crmInboxApi, describeItems, KEPT_REASONS, runToEnd,
  type CrmAssignResult, type CrmChange, type CrmConnectionStatus, type CrmInboxRow, type CrmInboxState, type CrmInboxTree, type CrmItem, type CrmConnectionKeys,
  type KeptMeeting,
} from '@/lib/crm-inbox'
import { ApiError } from '@/lib/api'

const UNASSIGN = 'unassign'
const FILTERS: Array<{ state: CrmInboxState; label: string }> = [
  { state: 'unassigned', label: '未割当' },
  { state: 'all', label: 'すべて' },
  { state: 'ignored', label: '取込対象外' },
]
const EMPTY: Record<CrmInboxState, string> = {
  unassigned: '未割当のものはありません。割当先を見直すときは「すべて」を開きます。',
  all: 'まだ届いていません。CRM から届くと、ここに表示されます。',
  ignored: '「取込対象外」にしたものはありません。',
}
const CONFIRM = {
  rotate: {
    title: 'URL とキーを再発行しますか？',
    body: '現在の URL とキーは、すぐに使えなくなります。新しいものを CRM に貼り直すまで届きません。受信箱の内容と割当は維持されます。',
    action: '再発行',
  },
  renew: {
    title: 'URL とキーを新規発行しますか？',
    body: 'この受信URLは保存されていないため、表示できません。新規発行すると、すぐに URL とキーが表示されます。以前のものは使えなくなるため、CRM に貼り付け済みの場合は貼り替えてください。',
    action: '新規発行',
  },
  remove: {
    title: '受信設定を削除しますか？',
    body: '受信箱に届いたものと割当も削除され、元に戻せません。プロジェクトに追加済みのチャットと会議は残ります。',
    action: '削除',
  },
}
/** 終わったことの1行と、元に戻すための変更。 */
interface Done {
  text: string
  back?: CrmChange[]
}
const MEMBER_STEPS = [
  '参画しているプロジェクトの「顧客・案件を追加」を押して、CRM の顧客か案件を選択します。',
  '選択できるのは、あなたが CRM で閲覧できるものだけです。CRM と同じメールアドレスの Google アカウントでログインしてください。',
  '追加すると、過去と今後のチャットが「チャット履歴」に、議事録が「実会議」に表示されます。そのプロジェクトのメンバー全員が閲覧できます。',
  '別のプロジェクトに追加済みのものは、そのプロジェクトのメンバーでもある場合だけ移動できます。',
  '間違えた場合は「解除」を押します。CRM 側は変わりません。',
  'CRM との連携設定（URL とキー）は会社に1つで、会社の管理者が行います。',
]
const messageOf = (error: unknown) => (error instanceof Error ? error.message : '失敗しました')

export default function CrmInboxPageView() {
  const orgId = useParams()?.orgId as string
  const [status, setStatus] = useState<CrmConnectionStatus | null>(null)
  const [denied, setDenied] = useState<string | null>(null)
  /** 会社の管理者ではない人。 */
  const [member, setMember] = useState(false)
  const [tree, setTree] = useState<CrmInboxTree | null>(null)
  const [version, setVersion] = useState(0)
  const [projects, setProjects] = useState<PickOption[]>([])
  const [filter, setFilter] = useState<CrmInboxState>('unassigned')
  const [query, setQuery] = useState('')
  /** いま出している一覧の条件（打っている途中の言葉では、中身を読まない）。 */
  const [shown, setShown] = useState<{ state: CrmInboxState; q: string }>({ state: 'unassigned', q: '' })
  const [selected, setSelected] = useState<CrmItem[]>([])
  const [dragging, setDragging] = useState<CrmItem[]>([])
  const [opened, setOpened] = useState<CrmInboxRow | null>(null)
  const [keys, setKeys] = useState<CrmConnectionKeys | null>(null)
  const [confirming, setConfirming] = useState<keyof typeof CONFIRM | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [done, setDone] = useState<Done | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [stuck, setStuck] = useState(0)
  const [kept, setKept] = useState<KeptMeeting[]>([])
  const latest = useRef(0)
  const notices = useRef<HTMLDivElement>(null)

  useEffect(() => {
    // 「元に戻す」があるときは、次の操作をするか閉じるまで出しておく
    if (!done || done.back) return
    const timer = setTimeout(() => setDone(null), 6000)
    return () => clearTimeout(timer)
  }, [done])
  // 読んでほしい知らせは、一覧の下のほうにいても見えるところまで戻す
  useEffect(() => {
    if (error || kept.length > 0) notices.current?.scrollIntoView?.({ block: 'start', behavior: 'smooth' })
  }, [error, kept])

  /** 古い応答は捨てる。開いている案件の中身も読み直す。 */
  const load = useCallback(async (): Promise<CrmInboxTree | null> => {
    const turn = (latest.current += 1)
    const next = await crmInboxApi.tree(orgId, { state: filter, q: query })
    if (turn !== latest.current) return null
    setTree(next)
    setShown({ state: filter, q: query })
    setVersion((last) => last + 1)
    return next
  }, [orgId, filter, query])

  const loadStatus = useCallback(() => crmInboxApi.status(orgId).then(setStatus), [orgId])

  useEffect(() => {
    loadStatus().then(
      () => crmInboxApi.projects(orgId).then(
        (list) => setProjects(list.map(({ id, name }) => ({ value: id, label: name }))),
        () => setError('プロジェクト一覧を取得できませんでした。画面を開き直してください。'),
      ),
      (err) => (err instanceof ApiError && err.status === 403 ? setMember(true) : setDenied(messageOf(err))),
    )
  }, [orgId, loadStatus])

  /** 割り当てなどの操作。写し終わるまで続け、結果を出して読み直す。 */
  const run = useCallback(async (
    label: string,
    action: (onLeft: (left: number) => void) => Promise<CrmAssignResult>,
    success?: (result: CrmAssignResult) => Done,
  ) => {
    setBusy(label)
    setError(null)
    setDone(null)
    setKept([])
    try {
      const result = await action((left) => setBusy(`${label}（残り${left}件）`))
      setKept(result.kept)
      setStuck(result.unfinished)
      setSelected([])
      if (success) setDone(success(result))
    } catch (err) {
      setError(messageOf(err))
    }
    await load().catch((err) => setError(messageOf(err)))
    setBusy(null)
  }, [load])
  const resume = useCallback(
    (success?: () => Done) => run('続きを割当中', (onLeft) => runToEnd(orgId, crmInboxApi.resume(orgId), onLeft), success),
    [orgId, run],
  )

  const connected = status?.connected ?? false
  const resumed = useRef(false)
  useEffect(() => {
    if (!connected) return
    const timer = setTimeout(() => {
      load().then((loaded) => {
        // 前に途中で止まったものがあれば、開いたときに一度だけ続ける
        if (!loaded?.unfinished || resumed.current) return
        resumed.current = true
        void resume()
      }, (err) => setError(messageOf(err)))
    }, query ? 250 : 0)
    return () => clearTimeout(timer)
  }, [connected, load, query, resume])

  // CRM の画面でテスト送信をして戻ってきたときに、届いた時刻が出るようにする
  useEffect(() => {
    if (!connected) return
    const refresh = () => void loadStatus().catch(() => {})
    window.addEventListener('focus', refresh)
    return () => window.removeEventListener('focus', refresh)
  }, [connected, loadStatus])

  const connection = async (label: string, action: () => Promise<unknown>) => {
    setBusy(label)
    setError(null)
    try {
      await action()
      await loadStatus()
    } catch (err) {
      setError(messageOf(err))
    } finally {
      setBusy(null)
    }
  }
  const showKeys = (label: string, action: () => Promise<CrmConnectionKeys | null>) => connection(label, async () => setKeys(await action()))
  const showCurrentKeys = () => showKeys('取得中', async () => {
    try {
      return await crmInboxApi.keys(orgId)
    } catch (err) {
      // URL を残していない頃の受け口。表示はできないので、その場で作れるようにする
      if (!(err instanceof ApiError) || err.status !== 409) throw err
      setConfirming('renew')
      return null
    }
  })
  const setActive = (active: boolean) => connection(active ? '再開処理中' : '停止処理中', () => crmInboxApi.setActive(orgId, active))
  const confirmed = () => {
    const kind = confirming
    setConfirming(null)
    if (kind === 'rotate' || kind === 'renew') void showKeys('再発行中', () => crmInboxApi.rotate(orgId))
    if (kind === 'remove') void connection('削除中', async () => {
      await crmInboxApi.remove(orgId)
      setTree(null)
      setSelected([])
    })
  }

  const projectName = (id: string) => projects.find((project) => project.value === id)?.label ?? 'プロジェクト'
  const change = (label: string, changes: CrmChange[], success: (result: CrmAssignResult) => Done) =>
    void run(label, (onLeft) => applyChanges(orgId, changes, onLeft), success)
  const move = (items: CrmItem[], projectId: string | null) =>
    change('割当中', changesTo(items, projectId), ({ changed }) => {
      // お客様や案件を動かしたときは、いくつ移ったかが行から分からないので添える
      const moved = items.every((item) => item.kind === 'thread') ? '' : changed > 0 ? `（${changed}件を移動しました）` : '（移動したものはありません）'
      const text = projectId ? `${describeItems(items)}を「${projectName(projectId)}」に割り当てました${moved}` : `${describeItems(items)}の割当を解除しました${moved}`
      return { text, back: changesBack(items) }
    })
  const ignore = (rows: CrmInboxRow[], ignored: boolean) => {
    const ids = rows.map((row) => row.id)
    const what = describeItems(rows.map((row) => ({ kind: 'thread', id: row.id, row })))
    change(ignored ? '除外中' : '復元中', [{ kind: 'ignore', ids, ignored }], () => ({
      text: ignored ? `${what}を「取込対象外」にしました` : `${what}を取込対象に戻しました`,
      back: [{ kind: 'ignore', ids, ignored: !ignored }],
    }))
  }
  const undo = (back: CrmChange[]) => change('元に戻しています', back, () => ({ text: '元に戻しました' }))
  /** 印を付けた行をつかんだら、印を付けたものをすべて運ぶ。 */
  const drag = (item: CrmItem | null) => {
    const items = !item ? [] : selected.some((other) => sameItem(other, item)) ? selected : [item]
    // つかんだ瞬間に画面を変えると、ブラウザが運ぶのをやめてしまう
    setTimeout(() => setDragging(items))
  }
  const rows = selected.flatMap((item) => (item.kind === 'thread' ? item.row : []))
  const changeView = (update: () => void) => {
    setSelected([])
    update()
  }

  if (member) {
    return (
      <div className="space-y-4 pb-16">
        <CompanyHeader
          orgId={orgId}
          current="crm"
          help="CRM の顧客・案件を、参画しているプロジェクトに割り当てます。"
          actions={<HowToPanel steps={MEMBER_STEPS} />}
        />
        <MemberView key={orgId} orgId={orgId} />
      </div>
    )
  }
  return (
    <div className="space-y-4 pb-16">
      <CompanyHeader
        orgId={orgId}
        current="crm"
        help="CRM から届いたチャットと議事録を、案件ごとにプロジェクトへ振り分けます。"
        actions={
          <>
            <HowToPanel
              steps={[
                'CRM に貼り付ける URL とキーは、「URL とキーを表示」で確認でき、「URL とキーを再発行」で更新できます。CRM で「すべての顧客」を選択すると、会社単位で一括して届きます。',
                'CRM から届いたチャットの部屋と会議が、顧客・案件ごとに並びます。割り当てるまで、どのプロジェクトにも表示されません。',
                '案件の行を右のプロジェクトへドラッグするか、行の欄で選択して割り当てます（スマホでは欄から選択）。受信済みの分も、今後届く分も対象です。',
                '細かい単位の設定が優先されます。部屋や会議の個別の割当 → 案件のプロジェクト → 顧客の既定、の順です。',
                '割り当てたチャットは「チャット履歴」、議事録は「実会議」に表示されます。名前を押すと内容を確認できます。',
                '不要なものは「取込対象外」にします。後から戻せます。',
                '「CRM の APIキー」を1つ登録すると、プロジェクトのメンバーも、この画面かプロジェクトの「外部連携」で、自分の案件を追加できます。',
              ]}
            />
            {connected && (
              <>
                {status?.active
                  ? <HeaderMenuAction label="受信を停止" icon={Pause} onSelect={() => void setActive(false)} />
                  : <HeaderMenuAction label="受信を再開" icon={Play} onSelect={() => void setActive(true)} />}
                <HeaderMenuAction label="受信設定を削除" icon={Trash2} onSelect={() => setConfirming('remove')} />
              </>
            )}
          </>
        }
      />

      {denied && <p role="alert" className="rounded-lg border border-gray-200 bg-white p-5 text-sm text-gray-800">{denied}</p>}
      <div ref={notices} className="scroll-mt-20" />
      {error && <p role="alert" className="rounded border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">{error}</p>}
      {!status && !denied && <Loader2 className="mx-auto my-16 h-7 w-7 animate-spin text-blue-600" aria-label="読込中" />}
      {status && !connected && <SetupPanel busy={busy !== null} onCreate={() => void showKeys('作成中', () => crmInboxApi.create(orgId))} />}

      {status && connected && (
        <>
          <StatusLine
            status={status}
            busy={busy !== null}
            onRestart={() => void setActive(true)}
            onShowKeys={() => void showCurrentKeys()}
            onRotate={() => setConfirming('rotate')}
          />
          <BarTools>
            <BarTabs
              label="絞込"
              value={filter}
              onChange={(state) => changeView(() => setFilter(state))}
              items={FILTERS.map(({ state, label }) => ({ value: state, label, count: state === 'unassigned' ? tree?.unassigned || undefined : undefined }))}
            />
            <BarSearch
              label="顧客・案件・部屋の名前か案件の ID で検索"
              value={query}
              onChange={(next) => changeView(() => setQuery(next))}
            />
          </BarTools>
          <ApiKeyLine orgId={orgId} status={status} onChanged={() => void loadStatus().catch(() => {})} />

          {!busy && stuck > 0 && (
            <p className="flex flex-wrap items-center gap-2 rounded border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
              {stuck}件をまだ割り当てられていません。届いたものは失われていません。
              <Button variant="outline" size="sm" onClick={() => void resume(() => ({ text: 'すべて割り当てました' }))}>続行</Button>
            </p>
          )}
          {kept.length > 0 && (
            <div role="status" aria-label="元のプロジェクトにも残した会議" className="rounded border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
              <p className="font-medium">次の会議は、元のプロジェクトにも残しました。不要な場合は、元のプロジェクトで削除してください。</p>
              <ul className="mt-1 list-disc pl-5">
                {kept.map((meeting) => (
                  <li key={meeting.threadId}>
                    {meeting.title}（
                    <Link href={`/dashboard/projects/${meeting.project.id}/meeting-occurrences`} className="underline">{meeting.project.name}</Link>
                    ：{meeting.reasons.map((reason) => KEPT_REASONS[reason]).join('・')}）
                  </li>
                ))}
              </ul>
            </div>
          )}

          {!tree ? (
            <Loader2 className="mx-auto my-16 h-7 w-7 animate-spin text-blue-600" aria-label="読込中" />
          ) : (
            <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_17rem] xl:grid-cols-[minmax(0,1fr)_22rem]">
              <div className="min-w-0 space-y-3">
                {selected.length > 0 && (
                  <div className="sticky top-[calc(3.8rem+var(--safe-top))] z-10 flex flex-wrap items-center gap-2 rounded-md border border-blue-200 lg:top-14 bg-blue-50 px-3 py-2 text-sm">
                    <span className="font-medium text-gray-900">{describeItems(selected)}を選択中</span>
                    <div className="w-64 max-w-full">
                      <PickField
                        label="選択したものの割当先"
                        options={[...projects, { value: UNASSIGN, label: '個別の割当を解除（案件・顧客の既定に従う）' }]}
                        value=""
                        placeholder="割当先を選択"
                        disabled={busy !== null}
                        onChange={(value) => move(selected, value === UNASSIGN ? null : value)}
                      />
                    </div>
                    {filter !== 'ignored' && rows.length === selected.length && (
                      <Button variant="outline" size="sm" disabled={busy !== null} onClick={() => ignore(rows, true)}>取込対象外</Button>
                    )}
                    <Button variant="ghost" size="sm" onClick={() => setSelected([])}>選択を解除</Button>
                  </div>
                )}
                {tree.customers.length === 0 ? (
                  <p className="rounded-lg border border-gray-200 bg-white px-4 py-10 text-center text-sm text-gray-600">
                    {shown.q.trim() ? '該当するものがありません。' : EMPTY[shown.state]}
                  </p>
                ) : (
                  <SortTree
                    orgId={orgId}
                    customers={tree.customers}
                    state={shown.state}
                    q={shown.q}
                    version={version}
                    projects={projects}
                    selected={selected}
                    onSelect={setSelected}
                    busy={busy !== null}
                    actions={{ move, ignore, open: setOpened, drag }}
                  />
                )}
              </div>
              <ProjectColumn
                projects={projects}
                destinations={tree.destinations}
                dragging={dragging}
                onDrop={(projectId) => {
                  setDragging([])
                  move(dragging, projectId)
                }}
              />
            </div>
          )}
        </>
      )}

      {/* 長い一覧の下のほうで操作しても見えるように、画面の下に出す */}
      {(busy || done) && (
        <div className="fixed inset-x-4 bottom-4 z-20 mx-auto flex w-fit max-w-full items-center gap-3 rounded-md bg-gray-900 px-4 py-2 text-sm text-white shadow-lg">
          {busy && <Loader2 className="h-4 w-4 shrink-0 animate-spin" aria-hidden="true" />}
          <p aria-live="polite" className="min-w-0 break-words">{busy ?? done?.text}</p>
          {!busy && done?.back && (
            <>
              <button type="button" onClick={() => undo(done.back ?? [])} className="shrink-0 rounded border border-white/60 px-2 py-0.5 hover:bg-white/10">元に戻す</button>
              <button type="button" onClick={() => setDone(null)} aria-label="閉じる" className="shrink-0 rounded p-0.5 hover:bg-white/10">
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </>
          )}
        </div>
      )}

      <KeysDialog keys={keys} onClose={() => setKeys(null)} />
      <PreviewDialog
        orgId={orgId}
        row={opened}
        projects={projects}
        busy={busy !== null}
        onClose={() => setOpened(null)}
        onAssign={(row, projectId) => {
          setOpened(null)
          move([{ kind: 'thread', id: row.id, row }], projectId)
        }}
      />
      <Dialog open={confirming !== null} onOpenChange={(open) => !open && setConfirming(null)}>
        <DialogContent size="sm">
          <DialogHeader>
            <DialogTitle>{confirming && CONFIRM[confirming].title}</DialogTitle>
            <DialogDescription>{confirming && CONFIRM[confirming].body}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirming(null)}>キャンセル</Button>
            <Button onClick={confirmed}>{confirming && CONFIRM[confirming].action}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
