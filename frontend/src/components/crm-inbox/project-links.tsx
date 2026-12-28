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

const messageOf = (error: unknown) => (error instanceof Error ? error.message : '処理に失敗しました')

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
      title="追加する CRM の顧客・案件を選択"
      query={query}
      onQuery={setQuery}
      placeholder="会社名・案件名で検索"
      footer={searching ? <p className="mr-auto flex items-center gap-1.5 text-sm text-gray-500"><Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />検索中…</p> : undefined}
    >
      <p className="px-2 pb-2 text-xs text-gray-600">
        顧客を選択すると、その会社のデータ（別のプロジェクトに追加した案件を除く）がすべて追加されます。追加したデータは、このプロジェクトのメンバー全員が閲覧できます。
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
              {item.place === 'here' ? '追加済み' : item.project ? `「${item.project}」に追加済み` : '別のプロジェクトに追加済み'}
            </span>
          )}
        </button>
      ))}
      {found && !searching && !error && found.items.length === 0 && !found.notice && (
        <p className="px-2 py-6 text-center text-sm text-gray-500">{query.trim() ? '該当する項目がありません' : '選択できる項目がありません'}</p>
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
      setDone(`${success}${result.unfinished > 0 ? `（残り${result.unfinished}件は、画面を再読み込みすると続行されます）` : ''}`)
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
      setDone(`${before}過去1年分を取得しています。しばらくすると、チャット履歴と実会議に表示されます。`)
    } catch (err) {
      setError(`過去分を取得できませんでした：${messageOf(err)}`)
    }
  }
  const put = async (item: CrmCandidate) => {
    const text = `「${item.name}」を追加しました。`
    const result = await run('追加中', () => crmProjectApi.link(projectId, item), text)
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
    if (now?.kind === 'remove') void run('解除中', () => crmProjectApi.unlink(projectId, now.link), `「${now.link.name}」の紐付けを解除しました。`)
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
    <section id={listed ? undefined : 'crm'} aria-label={listed ? `${listed.name} の CRM` : 'CRM 連携'} className="scroll-mt-20 rounded-lg border border-gray-200 bg-white px-5 py-4">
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
                CRM の顧客・案件を追加すると、過去と今後のチャットが「チャット履歴」に、議事録が「実会議」に表示されます。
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
              顧客・案件を追加
            </Button>
          )}
        </div>
      </div>

      {status && !status.connected && <p className="mt-3 text-sm text-gray-700">CRM と未連携です。会社の管理者が「CRM受信箱」で設定します。</p>}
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
          <p>次の会議は、元のプロジェクトにも残しました。不要な場合は、元のプロジェクトで削除してください。</p>
          <ul className="mt-1 list-disc pl-5">
            {kept.map((meeting) => (
              <li key={meeting.threadId}>{meeting.title}（{meeting.project.name}：{meeting.reasons.map((reason) => KEPT_REASONS[reason]).join('・')}）</li>
            ))}
          </ul>
        </div>
      )}

      {listed && listed.status.links.length === 0 && !busy && <p className="mt-2 text-sm text-gray-600">顧客・案件はまだありません。</p>}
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
              <span className="text-xs text-gray-600">{link.chats + link.meetings === 0 ? '未受信' : `会議 ${link.meetings}件・部屋 ${link.chats}件`}</span>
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
                    <Button variant="ghost" size="sm" disabled={busy !== null} onClick={() => { setError(null); void past(link.kind, link.id) }}>過去分を取得</Button>
                    <Button variant="ghost" size="sm" disabled={busy !== null} aria-label={`${link.name}の紐付けを解除`} onClick={() => setAsking({ kind: 'remove', link })}>解除</Button>
                  </>
                )}
              </span>
            </li>
          ))}
        </ul>
      )}
      {!!status?.byHand && <p className="mt-2 text-xs text-gray-600">他に、会社の管理者が個別に追加したデータが {status.byHand}件あります。</p>}

      {picking && <CrmPicker projectId={projectId} onPick={pick} onClose={() => setPicking(false)} />}
      <Dialog open={asking !== null} onOpenChange={(open) => !open && setAsking(null)}>
        <DialogContent size="sm">
          <DialogHeader>
            <DialogTitle>{asking?.kind === 'move' ? `「${asking.item.name}」を、このプロジェクトに移動しますか？` : asking && `「${asking.link.name}」の紐付けを解除しますか？`}</DialogTitle>
            <DialogDescription>
              {asking?.kind === 'move'
                ? `現在は「${asking.item.project ?? '別のプロジェクト'}」に追加されています。移動すると、移動元からチャットと議事録が除外されます。`
                : 'このプロジェクトのチャットと議事録も除外されます。CRM 側のデータは変わりません。再度追加すると元に戻ります。'}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setAsking(null)}>キャンセル</Button>
            <Button onClick={confirmed}>{asking?.kind === 'move' ? '移動' : '解除'}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  )
}
