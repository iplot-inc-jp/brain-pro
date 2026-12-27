'use client'

/** CRM受信箱の受け口。作る前の案内、URL と鍵を見せる画面、状態の1行。 */

import { useState } from 'react'
import { AlertCircle, Check, Copy, KeyRound, Loader2, RefreshCw } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { fullReceiverUrl, shortDate, type CrmConnectionKeys, type CrmConnectionStatus } from '@/lib/crm-inbox'

const STEPS = [
  '「受け口を作る」を押すと、URL と署名の鍵が出ます。',
  'CRM の「設定・管理」→「外部連携」に、その2つを貼って保存します。',
  '「テスト送信」を押すと、この画面に「届いた時刻」が出ます。',
]

export function SetupPanel({ busy, onCreate }: { busy: boolean; onCreate: () => void }) {
  return (
    <section className="max-w-2xl rounded-lg border border-gray-200 bg-white p-5">
      <h2 className="text-base font-semibold text-gray-900">CRM とつなぐ</h2>
      <p className="mt-1 text-sm text-gray-600">CRM のチャットと議事録がここに届き、プロジェクトへ割り当てられるようになります。</p>
      <ol className="mt-4 list-decimal space-y-1.5 pl-5 text-sm text-gray-800">
        {STEPS.map((step) => (
          <li key={step}>{step}</li>
        ))}
      </ol>
      <Button className="mt-5" onClick={onCreate} disabled={busy}>
        {busy && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" aria-hidden="true" />}
        受け口を作る
      </Button>
    </section>
  )
}

function CopyRow({ label, value, hint }: { label: string; value: string; hint: string }) {
  const [state, setState] = useState<'idle' | 'copied' | 'failed'>('idle')
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value)
      setState('copied')
      setTimeout(() => setState('idle'), 1500)
    } catch {
      setState('failed')
    }
  }
  return (
    <div>
      <p className="text-sm font-medium text-gray-900">
        {label}
        <span className="ml-2 text-xs font-normal text-gray-500">{hint}</span>
      </p>
      <div className="mt-1 flex items-start gap-2">
        <code className="min-w-0 flex-1 select-all break-all rounded border border-gray-200 bg-gray-50 px-2.5 py-1.5 text-sm">{value}</code>
        <Button type="button" variant="outline" size="sm" onClick={() => void copy()} aria-label={`${label}をコピー`}>
          {state === 'copied' ? <Check className="mr-1 h-4 w-4" aria-hidden="true" /> : <Copy className="mr-1 h-4 w-4" aria-hidden="true" />}
          {state === 'copied' ? 'コピーしました' : 'コピー'}
        </Button>
      </div>
      {state === 'failed' && <p className="mt-1 text-xs text-red-700">コピーできませんでした。文字を選んでコピーしてください。</p>}
    </div>
  )
}

export function KeysDialog({ keys, onClose }: { keys: CrmConnectionKeys | null; onClose: () => void }) {
  return (
    <Dialog open={keys !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>CRM に貼る URL と鍵</DialogTitle>
          <DialogDescription>CRM の「設定・管理」→「外部連携」に貼って保存します。この画面は「URL と鍵を表示」からいつでも開けます。</DialogDescription>
        </DialogHeader>
        {keys && (
          <div className="space-y-4">
            <CopyRow label="URL" value={fullReceiverUrl(keys.receiverUrl)} hint="CRM の「URL」の欄へ" />
            <CopyRow label="署名の鍵" value={keys.secret} hint="CRM の「署名の鍵」の欄へ" />
            <p className="text-xs text-gray-600">この2つを知っている人は、受信箱に書き込めます。CRM のほかには渡さないでください。</p>
          </div>
        )}
        <DialogFooter>
          <Button onClick={onClose}>閉じる</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

export function StatusLine({
  status,
  busy,
  onRestart,
  onShowKeys,
  onRotate,
}: {
  status: CrmConnectionStatus
  busy: boolean
  onRestart: () => void
  onShowKeys: () => void
  onRotate: () => void
}) {
  return (
    <div className="space-y-1 text-sm">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
        <p className="text-gray-600">
          {status.lastReceivedAt
            ? `最後に届いた時刻：${shortDate(status.lastReceivedAt)}`
            : 'まだ何も届いていません。CRM の「設定・管理」→「外部連携」に URL と鍵を貼って保存し、「テスト送信」を押してください。'}
        </p>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" size="sm" onClick={onShowKeys} disabled={busy}>
            <KeyRound className="mr-1 h-4 w-4" aria-hidden="true" />
            URL と鍵を表示
          </Button>
          <Button variant="outline" size="sm" onClick={onRotate} disabled={busy}>
            <RefreshCw className="mr-1 h-4 w-4" aria-hidden="true" />
            URL と鍵を作り直す
          </Button>
        </div>
      </div>
      {!status.active && (
        <p className="flex flex-wrap items-center gap-2 text-amber-800">
          受け取りを止めています。
          <Button variant="outline" size="sm" onClick={onRestart} disabled={busy}>
            再開する
          </Button>
        </p>
      )}
      {status.active && status.lastError && (
        <p className="flex items-start gap-1.5 text-amber-800">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          受け取れなかったものがあります：{status.lastError}
        </p>
      )}
    </div>
  )
}
