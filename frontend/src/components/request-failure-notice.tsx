'use client'

import { useEffect, useState, useSyncExternalStore } from 'react'
import { AlertCircle, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { onRequestFailures, requestFailures, type RequestFailure } from '@/lib/request-errors'

const SHOW_FOR = 30_000
const NONE: RequestFailure[] = []
const DID: Record<string, string> = { GET: '読み込み', POST: '追加・実行', PUT: '保存', PATCH: '保存', DELETE: '削除' }

const time = (at: string) => new Date(at).toLocaleString('ja-JP', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit' })
const details = (failure: RequestFailure): Array<[string, string]> => [
  ['時刻', time(failure.at)],
  ['したこと', `${DID[failure.method] ?? '通信'}（${failure.method} ${failure.path}）`],
  ['サーバーの返事', failure.status === null ? `届く前か途中で切れました（${failure.raw}）` : `${failure.status}${failure.raw ? `（${failure.raw}）` : ''}`],
  ['かかった時間', `${failure.seconds}秒${failure.tries > 1 ? `・${failure.tries}回試しました` : ''}`],
]
const asText = (failures: RequestFailure[]) =>
  failures.map((failure) => [failure.message, ...details(failure).map(([label, value]) => `${label}：${value}`)].join('\n')).join('\n\n')

/**
 * 通信に失敗したことを画面の下に短く出し、「くわしく」で理由と技術的な内容を見せる。
 * 画面ごとのエラーの出し方はまちまちで、出さない所もあるため、どの画面でも同じ場所で確かめられるようにする。
 */
export function RequestFailureNotice() {
  const failures = useSyncExternalStore(onRequestFailures, requestFailures, () => NONE)
  const [closedUpTo, setClosedUpTo] = useState(0)
  const [open, setOpen] = useState(false)
  const [copied, setCopied] = useState<'ok' | 'failed' | null>(null)
  const latest = failures[0]?.id ?? 0

  useEffect(() => {
    if (open || latest === 0) return
    const timer = setTimeout(() => setClosedUpTo(latest), SHOW_FOR)
    return () => clearTimeout(timer)
  }, [latest, open])

  const fresh = failures.filter((failure) => failure.id > closedUpTo)
  if (fresh.length === 0) return null

  const close = () => {
    setOpen(false)
    setCopied(null)
    setClosedUpTo(latest)
  }
  const copy = () => navigator.clipboard.writeText(asText(fresh)).then(() => setCopied('ok'), () => setCopied('failed'))

  return (
    <>
      {!open && (
        <div
          role="status"
          className="fixed inset-x-4 bottom-[calc(1rem+var(--safe-bottom))] z-[90] mx-auto flex w-fit max-w-full items-center gap-2 rounded-md border border-red-200 bg-white py-1.5 pl-3 pr-1.5 text-sm text-gray-900 shadow-lg"
        >
          <AlertCircle className="h-4 w-4 shrink-0 text-red-600" aria-hidden="true" />
          <span>{fresh.length > 1 ? `通信エラーが${fresh.length}件あります` : '通信エラーがあります'}</span>
          <Button variant="outline" size="sm" onClick={() => setOpen(true)}>くわしく</Button>
          <button type="button" onClick={close} aria-label="通信エラーの知らせを閉じる" className="rounded p-1.5 text-gray-500 hover:bg-gray-100 hover:text-gray-900">
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      )}
      <Dialog open={open} onOpenChange={(next) => !next && close()}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>通信エラーのくわしい内容</DialogTitle>
            <DialogDescription>新しい順です。解決しないときは、「内容をコピー」して管理者に送ってください。鍵やパスワードは入っていません。</DialogDescription>
          </DialogHeader>
          <ul className="divide-y divide-gray-200">
            {fresh.map((failure) => (
              <li key={failure.id} className="space-y-2 py-3 first:pt-0">
                <p className="text-sm font-medium text-gray-900">{failure.message}</p>
                <dl className="grid grid-cols-[6.5rem_minmax(0,1fr)] gap-x-3 gap-y-1 text-xs">
                  {details(failure).map(([label, value]) => (
                    <div key={label} className="contents">
                      <dt className="text-gray-500">{label}</dt>
                      <dd className="break-words text-gray-800">{value}</dd>
                    </div>
                  ))}
                </dl>
              </li>
            ))}
          </ul>
          <DialogFooter className="gap-2 sm:items-center">
            {copied === 'failed' && <p className="text-xs text-red-700">コピーできませんでした。文字を選んでコピーしてください。</p>}
            <Button variant="outline" onClick={() => void copy()}>{copied === 'ok' ? 'コピーしました' : '内容をコピー'}</Button>
            <Button onClick={close}>閉じる</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}
