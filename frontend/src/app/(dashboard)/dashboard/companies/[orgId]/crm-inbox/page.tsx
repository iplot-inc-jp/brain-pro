'use client'

/** CRM受信箱。CRM から届いたチャットの部屋と会議を、プロジェクトへ割り当てる（会社の管理者だけ）。 */

import { useCallback, useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { useParams } from 'next/navigation'
import { KeyRound, Loader2, Pause, Play, Search, Trash2 } from 'lucide-react'
import { IssuedKeysDialog, SetupPanel, StatusLine } from '@/components/crm-inbox/connection'
import { PreviewDialog } from '@/components/crm-inbox/preview-dialog'
import { ThreadList } from '@/components/crm-inbox/thread-list'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { HeaderMenuAction } from '@/components/ui/header-menu'
import { HowToPanel } from '@/components/ui/how-to-panel'
import { Input } from '@/components/ui/input'
import { PageHeader } from '@/components/ui/page-header'
import { PickField, type PickOption } from '@/components/ui/pick-field'
import {
  crmInboxApi, KEPT_REASONS, runToEnd, threadTitle,
  type CrmAssignResult, type CrmConnectionStatus, type CrmInboxPage, type CrmInboxRow, type CrmInboxState, type IssuedCrmConnection, type KeptMeeting,
} from '@/lib/crm-inbox'
import { cn } from '@/lib/utils'

const PAGE = 50
const UNASSIGN = 'unassign'
const FILTERS: Array<{ state: CrmInboxState; label: string }> = [
  { state: 'unassigned', label: '未割り当て' },
  { state: 'all', label: 'すべて' },
  { state: 'ignored', label: '取り込まない' },
]
const EMPTY: Record<CrmInboxState, string> = {
  unassigned: '未割り当てのものはありません。',
  all: 'まだ届いていません。CRM から届くと、ここに並びます。',
  ignored: '「取り込まない」にしたものはありません。',
}
const CONFIRM = {
  rotate: {
    title: 'URL と鍵を作り直しますか？',
    body: '今の URL と鍵は、すぐに使えなくなります。新しいものを CRM に貼り直すまで届きません。受信箱の中身と割り当てはそのままです。',
    action: '作り直す',
  },
  remove: {
    title: '受け口を消しますか？',
    body: '受信箱に届いたものと割り当ても消え、元に戻せません。プロジェクトに入れたチャットと会議は残ります。',
    action: '消す',
  },
}
const messageOf = (error: unknown) => (error instanceof Error ? error.message : 'うまくいきませんでした')

export default function CrmInboxPageView() {
  const orgId = useParams()?.orgId as string
  const [status, setStatus] = useState<CrmConnectionStatus | null>(null)
  const [denied, setDenied] = useState<string | null>(null)
  const [page, setPage] = useState<CrmInboxPage | null>(null)
  const [projects, setProjects] = useState<PickOption[]>([])
  const [filter, setFilter] = useState<CrmInboxState>('unassigned')
  const [query, setQuery] = useState('')
  const [selected, setSelected] = useState<string[]>([])
  const [opened, setOpened] = useState<CrmInboxRow | null>(null)
  const [issued, setIssued] = useState<IssuedCrmConnection | null>(null)
  const [confirming, setConfirming] = useState<keyof typeof CONFIRM | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [done, setDone] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [stuck, setStuck] = useState(0)
  const [kept, setKept] = useState<KeptMeeting[]>([])
  const latest = useRef(0)
  const notices = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!done) return
    const timer = setTimeout(() => setDone(null), 6000)
    return () => clearTimeout(timer)
  }, [done])
  // 読んでほしい知らせは、一覧の下のほうにいても見えるところまで戻す
  useEffect(() => {
    if (error || kept.length > 0) notices.current?.scrollIntoView?.({ block: 'start', behavior: 'smooth' })
  }, [error, kept])

  /** offset = 0 なら読み直し、それより大きければ続きを足す。古い応答は捨てる。 */
  const load = useCallback(async (offset = 0): Promise<CrmInboxPage | null> => {
    const turn = (latest.current += 1)
    const next = await crmInboxApi.list(orgId, { state: filter, q: query, offset, limit: PAGE })
    if (turn !== latest.current) return null
    setPage((prev) => {
      if (offset === 0 || !prev) return next
      const known = new Set(prev.threads.map((row) => row.id))
      const names = new Set(prev.companies.map((company) => company.id))
      return {
        ...next,
        threads: [...prev.threads, ...next.threads.filter((row) => !known.has(row.id))],
        companies: [...prev.companies, ...next.companies.filter((company) => !names.has(company.id))],
      }
    })
    return next
  }, [orgId, filter, query])

  const loadStatus = useCallback(() => crmInboxApi.status(orgId).then(setStatus), [orgId])

  useEffect(() => {
    loadStatus().catch((err) => setDenied(messageOf(err)))
    crmInboxApi.projects(orgId).then(
      (list) => setProjects(list.map(({ id, name }) => ({ value: id, label: name }))),
      () => setError('プロジェクトの一覧を読み込めませんでした。画面を開き直してください。'),
    )
  }, [orgId, loadStatus])

  /** 割り当てなどの操作。写し終わるまで続け、結果を出して読み直す。 */
  const run = useCallback(async (label: string, first: () => Promise<CrmAssignResult>, success: string | null) => {
    setBusy(label)
    setError(null)
    setDone(null)
    setKept([])
    try {
      const result = await runToEnd(orgId, first(), (left) => setBusy(`${label}（残り${left}件）`))
      setKept(result.kept)
      setStuck(result.unfinished)
      setSelected([])
      if (result.unfinished === 0) setDone(success)
    } catch (err) {
      setError(messageOf(err))
    } finally {
      setBusy(null)
    }
    await load().catch((err) => setError(messageOf(err)))
  }, [orgId, load])

  const connected = status?.connected ?? false
  const resumed = useRef(false)
  useEffect(() => {
    if (!connected) return
    const timer = setTimeout(() => {
      load().then((loaded) => {
        // 前に途中で止まったものがあれば、開いたときに一度だけ続ける
        if (!loaded?.unfinished || resumed.current) return
        resumed.current = true
        void run('続きを入れています', () => crmInboxApi.resume(orgId), null)
      }, (err) => setError(messageOf(err)))
    }, query ? 250 : 0)
    return () => clearTimeout(timer)
  }, [connected, load, query, run, orgId])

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
  const issue = (label: string, action: () => Promise<IssuedCrmConnection>) => connection(label, async () => setIssued(await action()))
  const setActive = (active: boolean) => connection(active ? '再開しています' : '止めています', () => crmInboxApi.setActive(orgId, active))
  const confirmed = () => {
    const kind = confirming
    setConfirming(null)
    if (kind === 'rotate') void issue('作り直しています', () => crmInboxApi.rotate(orgId))
    if (kind === 'remove') void connection('消しています', async () => {
      await crmInboxApi.remove(orgId)
      setPage(null)
      setSelected([])
    })
  }

  const nameOf = (rows: CrmInboxRow[]) => (rows.length === 1 ? `「${threadTitle(rows[0])}」` : `${rows.length}件`)
  const projectName = (id: string) => projects.find((project) => project.value === id)?.label ?? 'プロジェクト'
  const assign = (rows: CrmInboxRow[], projectId: string | null) =>
    void run(
      '割り当てています',
      () => crmInboxApi.assign(orgId, rows.map((row) => row.id), projectId),
      projectId ? `${nameOf(rows)}を「${projectName(projectId)}」に入れました` : `${nameOf(rows)}の割り当てを、お客様の既定に合わせました`,
    )
  const ignore = (rows: CrmInboxRow[], ignored: boolean) =>
    void run(
      ignored ? '外しています' : '戻しています',
      () => crmInboxApi.ignore(orgId, rows.map((row) => row.id), ignored),
      ignored ? `${nameOf(rows)}を「取り込まない」にしました` : `${nameOf(rows)}を取り込みに戻しました`,
    )
  const chosen = (page?.threads ?? []).filter((row) => selected.includes(row.id))
  const changeView = (change: () => void) => {
    setSelected([])
    change()
  }

  return (
    <div className="space-y-4">
      <PageHeader
        title="CRM受信箱"
        description="CRM から届いたチャットと議事録を、プロジェクトへ割り当てます。"
        backHref={`/dashboard/companies/${orgId}`}
        backLabel="会社のページへ"
        actions={
          <>
            <HowToPanel
              steps={[
                'CRM から届いたチャットの部屋と会議が、お客様ごとに並びます。割り当てるまで、どのプロジェクトにも出ません。',
                '「届け先のプロジェクト」で選ぶと、それまでに届いた分も入ります。チャットは「チャット履歴」、議事録は「実会議」に出ます。',
                '「このお客様の既定」を決めると、個別に選んでいないものと、これから届くものがそのプロジェクトに入ります。',
                '名前を押すと中身を確かめられます。要らないものは「取り込まない」にします。あとで戻せます。',
              ]}
            />
            {connected && (
              <>
                <HeaderMenuAction label="URL と鍵を作り直す" icon={KeyRound} onSelect={() => setConfirming('rotate')} />
                {status?.active
                  ? <HeaderMenuAction label="受け取りを止める" icon={Pause} onSelect={() => void setActive(false)} />
                  : <HeaderMenuAction label="受け取りを再開する" icon={Play} onSelect={() => void setActive(true)} />}
                <HeaderMenuAction label="受け口を消す" icon={Trash2} onSelect={() => setConfirming('remove')} />
              </>
            )}
          </>
        }
      />

      {denied && <p role="alert" className="rounded-lg border border-gray-200 bg-white p-5 text-sm text-gray-800">{denied}</p>}
      <div ref={notices} className="scroll-mt-20" />
      {error && <p role="alert" className="rounded border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">{error}</p>}
      {!status && !denied && <Loader2 className="mx-auto my-16 h-7 w-7 animate-spin text-blue-600" aria-label="読み込み中" />}
      {status && !connected && <SetupPanel busy={busy !== null} onCreate={() => void issue('作っています', () => crmInboxApi.create(orgId))} />}

      {status && connected && (
        <>
          <StatusLine status={status} busy={busy !== null} onRestart={() => void setActive(true)} />

          <div className="flex flex-wrap items-center gap-2">
            <div role="radiogroup" aria-label="絞り込み" className="flex rounded-md border border-gray-300 bg-white p-0.5">
              {FILTERS.map(({ state, label }) => (
                <button
                  key={state}
                  type="button"
                  role="radio"
                  aria-checked={filter === state}
                  onClick={() => changeView(() => setFilter(state))}
                  className={cn('whitespace-nowrap rounded px-3 py-1 text-sm', filter === state ? 'bg-gray-900 text-white' : 'text-gray-700 hover:bg-gray-100')}
                >
                  {label}
                  {state === 'unassigned' && !!page?.unassigned && ` ${page.unassigned}`}
                </button>
              ))}
            </div>
            <div className="relative min-w-52 flex-1 sm:max-w-sm">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" aria-hidden="true" />
              <Input
                type="search"
                value={query}
                onChange={(event) => changeView(() => setQuery(event.target.value))}
                placeholder="お客様・部屋・会議の名前で探す"
                aria-label="お客様・部屋・会議の名前で探す"
                className="pl-8"
              />
            </div>
          </div>

          {!busy && stuck > 0 && (
            <p className="flex flex-wrap items-center gap-2 rounded border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
              {stuck}件をまだ入れられていません。届いたものは無くなっていません。
              <Button variant="outline" size="sm" onClick={() => void run('続きを入れています', () => crmInboxApi.resume(orgId), 'すべて入れました')}>続ける</Button>
            </p>
          )}
          {kept.length > 0 && (
            <div role="status" aria-label="元のプロジェクトにも残した会議" className="rounded border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
              <p className="font-medium">次の会議は、元のプロジェクトにも残しました。要らなければ、元のプロジェクトで消してください。</p>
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

          {chosen.length > 0 && (
            <div className="sticky top-0 z-10 flex flex-wrap items-center gap-2 rounded-md border border-blue-200 bg-blue-50 px-3 py-2 text-sm">
              <span className="font-medium text-gray-900">{chosen.length}件を選択中</span>
              <div className="w-64 max-w-full">
                <PickField
                  label={`選んだ${chosen.length}件の届け先`}
                  options={[...projects, { value: UNASSIGN, label: '割り当てを外す（お客様の既定に従う）' }]}
                  value=""
                  placeholder="届け先を選ぶ"
                  disabled={busy !== null}
                  onChange={(value) => assign(chosen, value === UNASSIGN ? null : value)}
                />
              </div>
              {filter !== 'ignored' && <Button variant="outline" size="sm" disabled={busy !== null} onClick={() => ignore(chosen, true)}>取り込まない</Button>}
              <Button variant="ghost" size="sm" onClick={() => setSelected([])}>選択をやめる</Button>
            </div>
          )}

          {!page ? (
            <Loader2 className="mx-auto my-16 h-7 w-7 animate-spin text-blue-600" aria-label="読み込み中" />
          ) : page.threads.length === 0 ? (
            <p className="rounded-lg border border-gray-200 bg-white px-4 py-10 text-center text-sm text-gray-600">
              {query.trim() ? '当てはまるものがありません。' : EMPTY[filter]}
            </p>
          ) : (
            <>
              <ThreadList
                threads={page.threads}
                companies={page.companies}
                projects={projects}
                selected={selected}
                onSelect={setSelected}
                busy={busy !== null}
                actions={{
                  assign,
                  ignore,
                  open: setOpened,
                  setDefault: (company, projectId) =>
                    void run('割り当てています', () => crmInboxApi.setDefault(orgId, company.id, projectId),
                      projectId ? `「${company.name}」の既定を「${projectName(projectId)}」にしました` : `「${company.name}」の既定をなくしました`),
                }}
              />
              {page.total > page.threads.length && (
                <div className="text-center">
                  <Button variant="outline" size="sm" disabled={busy !== null} onClick={() => void load(page.threads.length).catch((err) => setError(messageOf(err)))}>
                    さらに読み込む（残り{page.total - page.threads.length}件）
                  </Button>
                </div>
              )}
            </>
          )}
        </>
      )}

      {/* 長い一覧の下のほうで操作しても見えるように、画面の下に出す */}
      {(busy || done) && (
        <p aria-live="polite" className="fixed inset-x-4 bottom-4 z-20 mx-auto flex w-fit max-w-full items-center gap-2 rounded-md bg-gray-900 px-4 py-2 text-sm text-white shadow-lg">
          {busy && <Loader2 className="h-4 w-4 shrink-0 animate-spin" aria-hidden="true" />}
          {busy ?? done}
        </p>
      )}

      <IssuedKeysDialog issued={issued} onClose={() => setIssued(null)} />
      <PreviewDialog
        orgId={orgId}
        row={opened}
        projects={projects}
        busy={busy !== null}
        onClose={() => setOpened(null)}
        onAssign={(row, projectId) => {
          setOpened(null)
          assign([row], projectId)
        }}
      />
      <Dialog open={confirming !== null} onOpenChange={(open) => !open && setConfirming(null)}>
        <DialogContent size="sm">
          <DialogHeader>
            <DialogTitle>{confirming && CONFIRM[confirming].title}</DialogTitle>
            <DialogDescription>{confirming && CONFIRM[confirming].body}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirming(null)}>やめる</Button>
            <Button onClick={confirmed}>{confirming && CONFIRM[confirming].action}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
