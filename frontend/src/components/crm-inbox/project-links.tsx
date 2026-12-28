'use client'

/** 1つのプロジェクトの CRM の欄（外部連携ページと、メンバーの CRM受信箱）。参画している人が、CRM のお客様・案件をこのプロジェクトに入れる。 */

import { useCallback, useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { Building2, ExternalLink, Inbox, Loader2, Plus } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { PickerShell } from '@/components/ui/pick-field'
import { KEPT_REASONS } from '@/lib/crm-inbox'
import {
  crmProjectApi, LINK_KINDS, settleProject,
  type CrmCandidate, type CrmLinkResult, type CrmProjectLink, type CrmProjectStatus,
} from '@/lib/crm-project'

const messageOf = (error: unknown) => (error instanceof Error ? error.message : 'うまくいきませんでした')

function KindTag({ kind }: { kind: CrmCandidate['kind'] }) {
  return <span className="shrink-0 rounded border border-gray-300 px-1.5 py-0.5 text-xs text-gray-700">{LINK_KINDS[kind]}</span>
}

function CrmPicker({ projectId, onPick, onClose }: { projectId: string; onPick: (item: CrmCandidate) => void; onClose: () => void }) {
  const [query, setQuery] = useState('')
  const [found, setFound] = useState<{ items: CrmCandidate[]; notice: string | null } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [searching, setSearching] = useState(true)
  const latest = useRef(0)

  useEffect(() => {
    const turn = (latest.current += 1)
    setSearching(true)
    const timer = setTimeout(() => {
      crmProjectApi.candidates(projectId, query)
        .then((next) => { if (turn === latest.current) { setFound(next); setError(null) } })
        .catch((err) => { if (turn === latest.current) setError(messageOf(err)) })
        .finally(() => { if (turn === latest.current) setSearching(false) })
    }, query ? 250 : 0)
    return () => clearTimeout(timer)
  }, [projectId, query])

  return (
    <PickerShell
      open
      onOpenChange={(open) => !open && onClose()}
      title="このプロジェクトに入れる、CRM のお客様・案件を選ぶ"
      query={query}
      onQuery={setQuery}
      placeholder="会社か案件の名前で探す"
      footer={searching ? <p className="mr-auto flex items-center gap-1.5 text-sm text-gray-500"><Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />探しています…</p> : undefined}
    >
      <p className="px-2 pb-2 text-xs text-gray-600">
        お客様を選ぶと、その会社のもの（別のプロジェクトに入れた案件を除く）がすべて入ります。入れたものは、このプロジェクトのメンバー全員が見られます。
      </p>
      {(error ?? found?.notice) && <p className="mx-2 mb-2 rounded border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">{error ?? found?.notice}</p>}
      {found?.items.map((item) => (
        <button
          key={`${item.kind}:${item.externalId}`}
          type="button"
          role="option"
          aria-selected={item.place === 'here'}
          disabled={item.locked || item.place === 'here'}
          onClick={() => onPick(item)}
          className="flex w-full items-center gap-2 rounded-md px-2 py-2 text-left text-sm hover:bg-gray-100 disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:bg-transparent"
        >
          <KindTag kind={item.kind} />
          <span className="min-w-0 flex-1">
            <span className="block break-words text-gray-900">
              {item.name}
              {item.kind === 'deal' && <span className="ml-1.5 text-xs text-gray-500">#{item.externalId}</span>}
            </span>
            {(item.customer || item.sub) && <span className="block break-words text-xs text-gray-500">{[item.customer, item.sub].filter(Boolean).join('・')}</span>}
          </span>
          {item.place && (
            <span className="max-w-[40%] shrink-0 break-words text-right text-xs text-gray-600">
              {item.place === 'here' ? '入っています' : item.project ? `「${item.project}」に入っています` : '別のプロジェクトに入っています'}
            </span>
          )}
        </button>
      ))}
      {found && !searching && !error && found.items.length === 0 && !found.notice && (
        <p className="px-2 py-6 text-center text-sm text-gray-500">{query.trim() ? '当てはまるものがありません' : '選べるものがありません'}</p>
      )}
    </PickerShell>
  )
}

type Asking = { kind: 'move'; item: CrmCandidate } | { kind: 'remove'; link: CrmProjectLink }

export function CrmProjectLinks({
  projectId, listed,
}: {
  projectId: string
  /** いくつものプロジェクトを並べるとき。1つを動かすとほかの欄も変わるので、読むのは並べる側がまとめて行う。 */
  listed?: {
    name: string
    status: CrmProjectStatus
    reload: () => Promise<void>
    /** 最後に操作した欄か。ほかの欄の操作で中身が変わると前の知らせは合わなくなるので、終わった知らせはこの欄だけに出す。 */
    latest: boolean
    onAct: () => void
  }
}) {
  const [own, setOwn] = useState<CrmProjectStatus | null>(null)
  const status = listed?.status ?? own
  const [picking, setPicking] = useState(false)
  const [asking, setAsking] = useState<Asking | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [done, setDone] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [kept, setKept] = useState<CrmLinkResult['kept']>([])

  const readOwn = useCallback(() => crmProjectApi.status(projectId).then(setOwn, (err) => setError(messageOf(err))), [projectId])
  const load = listed?.reload ?? readOwn
  const alone = !listed
  useEffect(() => { if (alone) void readOwn() }, [alone, readOwn])

  const run = async (label: string, action: () => Promise<CrmLinkResult>, success: string): Promise<CrmLinkResult | null> => {
    listed?.onAct()
    setBusy(label)
    setError(null)
    setDone(null)
    try {
      const result = await settleProject(projectId, action())
      setKept(result.kept)
      setDone(`${success}${result.unfinished > 0 ? `（あと${result.unfinished}件は、画面を開き直すと続きます）` : ''}`)
      return result
    } catch (err) {
      setError(messageOf(err))
      return null
    } finally {
      await load()
      setBusy(null)
    }
  }
  const past = async (kind: CrmCandidate['kind'], id: string, before = '') => {
    listed?.onAct()
    try {
      await crmProjectApi.past(projectId, kind, id)
      setDone(`${before}この1年の分を取り寄せています。しばらくすると、チャット履歴と実会議に出ます。`)
    } catch (err) {
      setError(`過去の分は取り寄せられませんでした：${messageOf(err)}`)
    }
  }
  const put = async (item: CrmCandidate) => {
    const text = `「${item.name}」を入れました。`
    const result = await run('入れています', () => crmProjectApi.link(projectId, item), text)
    if (result?.id) await past(item.kind, result.id, text)
  }
  const pick = (item: CrmCandidate) => {
    setPicking(false)
    if (item.place === 'elsewhere') setAsking({ kind: 'move', item })
    else void put(item)
  }
  const confirmed = () => {
    const now = asking
    setAsking(null)
    if (now?.kind === 'move') void put(now.item)
    if (now?.kind === 'remove') void run('外しています', () => crmProjectApi.unlink(projectId, now.link), `「${now.link.name}」を外しました。`)
  }

  // 前に途中で止まったものがあれば、開いたときに一度だけ続ける
  const resumed = useRef(false)
  useEffect(() => {
    if (!status?.unfinished || busy || resumed.current) return
    resumed.current = true
    settleProject(projectId, crmProjectApi.resume(projectId)).then(load, () => {})
  }, [status, busy, projectId, load])

  const notice = listed && !listed.latest ? null : done
  return (
    <section id={listed ? undefined : 'crm'} aria-label={listed ? `${listed.name} の CRM` : 'CRM の連携'} className="scroll-mt-20 rounded-lg border border-gray-200 bg-white px-5 py-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 max-w-2xl">
          {listed ? (
            <h2 className="break-words text-sm font-semibold text-gray-900">
              <Link href={`/dashboard/projects/${projectId}/integrations#crm`} className="hover:underline">{listed.name}</Link>
            </h2>
          ) : (
            <>
              <h2 className="flex items-center gap-2 text-sm font-semibold text-gray-900">
                <Inbox className="h-4 w-4 text-gray-600" aria-hidden="true" />
                CRM
              </h2>
              <p className="mt-1 text-sm text-gray-600">
                CRM のお客様か案件を入れると、これまでとこれからのチャットが「チャット履歴」に、議事録が「実会議」に出ます。
              </p>
            </>
          )}
        </div>
        <div className="flex flex-wrap gap-2">
          {!listed && status && (status.admin || (status.connected && !status.blocked)) && (
            <Button variant="outline" size="sm" asChild>
              <Link href={`/dashboard/companies/${status.organizationId}/crm-inbox`}>CRM受信箱を開く</Link>
            </Button>
          )}
          {status?.connected && !status.blocked && (
            <Button size="sm" disabled={busy !== null} onClick={() => setPicking(true)}>
              <Plus className="mr-1 h-4 w-4" aria-hidden="true" />
              お客様・案件を入れる
            </Button>
          )}
        </div>
      </div>

      {status && !status.connected && <p className="mt-3 text-sm text-gray-700">CRM とまだつながっていません。会社の管理者が「CRM受信箱」でつなぎます。</p>}
      {status?.connected && status.blocked && <p className="mt-3 rounded border border-gray-200 bg-gray-50 px-3 py-2 text-sm text-gray-700">{status.blocked}</p>}
      {error && <p role="alert" className="mt-3 rounded border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">{error}</p>}
      {(busy || notice) && (
        <p role="status" className="mt-3 flex items-center gap-2 text-sm text-gray-800">
          {busy && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
          {busy ? `${busy}…` : notice}
        </p>
      )}
      {kept.length > 0 && (
        <div className="mt-3 rounded border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
          <p>次の会議は、元のプロジェクトにも残しました。要らなければ、元のプロジェクトで消してください。</p>
          <ul className="mt-1 list-disc pl-5">
            {kept.map((meeting) => (
              <li key={meeting.threadId}>{meeting.title}（{meeting.project.name}：{meeting.reasons.map((reason) => KEPT_REASONS[reason]).join('・')}）</li>
            ))}
          </ul>
        </div>
      )}

      {listed && listed.status.links.length === 0 && !busy && <p className="mt-2 text-sm text-gray-600">まだ何も入っていません。</p>}
      {status && status.links.length > 0 && (
        <ul className="mt-3 divide-y divide-gray-100 rounded-md border border-gray-200">
          {status.links.map((link) => (
            <li key={`${link.kind}:${link.id}`} className="flex flex-wrap items-center gap-x-3 gap-y-1.5 px-3 py-2 text-sm">
              <KindTag kind={link.kind} />
              <span className="min-w-40 flex-1">
                <span className="font-medium text-gray-900">{link.name}</span>
                {link.kind === 'deal' && <span className="ml-1.5 text-xs text-gray-500">#{link.externalId}</span>}
                {link.customer && <span className="mt-0.5 flex items-center gap-1 text-xs text-gray-600"><Building2 className="h-3 w-3" aria-hidden="true" />{link.customer}</span>}
              </span>
              <span className="text-xs text-gray-600">{link.chats + link.meetings === 0 ? 'まだ届いていません' : `会議 ${link.meetings}件・部屋 ${link.chats}つ`}</span>
              <span className="flex flex-wrap gap-1">
                {link.url && (
                  <Button variant="ghost" size="sm" asChild>
                    <a href={link.url} target="_blank" rel="noopener noreferrer">
                      CRMで開く
                      <ExternalLink className="ml-1 h-3.5 w-3.5" aria-hidden="true" />
                    </a>
                  </Button>
                )}
                {!status.blocked && (
                  <>
                    <Button variant="ghost" size="sm" disabled={busy !== null} onClick={() => { setError(null); void past(link.kind, link.id) }}>過去の分を取り寄せる</Button>
                    <Button variant="ghost" size="sm" disabled={busy !== null} aria-label={`${link.name}を外す`} onClick={() => setAsking({ kind: 'remove', link })}>外す</Button>
                  </>
                )}
              </span>
            </li>
          ))}
        </ul>
      )}
      {!!status?.byHand && <p className="mt-2 text-xs text-gray-600">ほかに、会社の管理者が1つずつ選んで入れたものが {status.byHand}件あります。</p>}

      {picking && <CrmPicker projectId={projectId} onPick={pick} onClose={() => setPicking(false)} />}
      <Dialog open={asking !== null} onOpenChange={(open) => !open && setAsking(null)}>
        <DialogContent size="sm">
          <DialogHeader>
            <DialogTitle>{asking?.kind === 'move' ? `「${asking.item.name}」を、このプロジェクトに移しますか？` : asking && `「${asking.link.name}」を外しますか？`}</DialogTitle>
            <DialogDescription>
              {asking?.kind === 'move'
                ? `いまは「${asking.item.project ?? '別のプロジェクト'}」に入っています。移すと、そちらからはチャットと議事録が外れます。`
                : 'このプロジェクトに入っていたチャットと議事録も外れます。CRM のほうは変わりません。もう一度入れれば戻ります。'}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setAsking(null)}>やめる</Button>
            <Button onClick={confirmed}>{asking?.kind === 'move' ? '移す' : '外す'}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  )
}
