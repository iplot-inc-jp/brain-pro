'use client'

/** CRM を読む鍵（会社に1つ）。プロジェクトのメンバーが、自分の画面でお客様・案件を選べるようにする。 */

import { useState } from 'react'
import { AlertCircle, Loader2, SearchCheck } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { crmInboxApi, type CrmConnectionStatus } from '@/lib/crm-inbox'

const messageOf = (error: unknown) => (error instanceof Error ? error.message : 'うまくいきませんでした')

function ApiKeyDialog({ orgId, url: current, onClose, onChanged }: { orgId: string; url: string | null; onClose: () => void; onChanged: () => void }) {
  const [url, setUrl] = useState(current ?? '')
  const [key, setKey] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const run = async (action: () => Promise<unknown>) => {
    setBusy(true)
    setError(null)
    try {
      await action()
      onChanged()
      onClose()
    } catch (err) {
      setError(messageOf(err))
      setBusy(false)
    }
  }

  return (
    <Dialog open onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>CRM を読む鍵</DialogTitle>
          <DialogDescription>
            1つ入れておくと、プロジェクトのメンバーが、この画面かプロジェクトの「外部連携」で、お客様と案件を自分で選んで入れられます。
          </DialogDescription>
        </DialogHeader>
        <form
          className="space-y-4"
          onSubmit={(event) => {
            event.preventDefault()
            void run(() => crmInboxApi.saveApi(orgId, { url: url.trim(), key: key.trim() }))
          }}
        >
          <ol className="list-decimal space-y-1 pl-5 text-sm text-gray-800">
            <li>CRM に、会社の管理者としてログインします。</li>
            <li>「設定・管理」の API キーの画面で、新しいキーを作ってコピーします。</li>
            <li>CRM を開いたときのアドレスとキーを、ここに貼って保存します。</li>
          </ol>
          <div>
            <Label htmlFor="crm-api-url">CRM のアドレス</Label>
            <Input id="crm-api-url" type="url" inputMode="url" autoComplete="url" value={url} onChange={(event) => setUrl(event.target.value)} placeholder="https://" className="mt-1" />
          </div>
          <div>
            <Label htmlFor="crm-api-key">API キー</Label>
            <Input
              id="crm-api-key"
              type="password"
              autoComplete="new-password"
              value={key}
              onChange={(event) => setKey(event.target.value)}
              onPaste={(event) => {
                // 伏せ字で前の鍵が見えないので、後ろにつながず入れ替える
                event.preventDefault()
                setKey(event.clipboardData.getData('text').trim())
              }}
              className="mt-1"
            />
            <p className="mt-1 text-xs text-gray-600">暗号にして残し、あとから画面には出しません。</p>
          </div>
          <p className="rounded border border-gray-200 bg-gray-50 px-3 py-2 text-sm text-gray-700">
            メンバーが選べるのは、参画しているプロジェクトに、本人が CRM で見られるお客様・案件だけです。CRM と同じメールアドレスの Google アカウントでログインしている人が使えます。
          </p>
          {error && <p role="alert" className="rounded border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">{error}</p>}
          <DialogFooter>
            {current && (
              <Button type="button" variant="ghost" className="sm:mr-auto" disabled={busy} onClick={() => void run(() => crmInboxApi.clearApi(orgId))}>鍵を消す</Button>
            )}
            <Button type="button" variant="outline" disabled={busy} onClick={onClose}>やめる</Button>
            <Button type="submit" disabled={busy || !url.trim() || !key.trim()}>
              {busy && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" aria-hidden="true" />}
              確かめて保存
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

export function ApiKeyLine({ orgId, status, onChanged }: { orgId: string; status: CrmConnectionStatus; onChanged: () => void }) {
  const [open, setOpen] = useState(false)
  const current = status.api
  return (
    <div className="space-y-1 text-sm">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
        <p className="text-gray-600">
          {current
            ? 'メンバーは、この画面かプロジェクトの「外部連携」で、お客様・案件を自分で入れられます。'
            : 'メンバーは、まだ自分で入れられません。CRM を読む鍵を1つ入れると、使えるようになります。'}
        </p>
        <Button variant="outline" size="sm" onClick={() => setOpen(true)}>
          <SearchCheck className="mr-1 h-4 w-4" aria-hidden="true" />
          {current ? 'CRM を読む鍵を入れ直す' : 'CRM を読む鍵を入れる'}
        </Button>
      </div>
      {current?.error && (
        <p className="flex items-start gap-1.5 text-amber-800">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          CRM を読めませんでした：{current.error}
        </p>
      )}
      {open && <ApiKeyDialog orgId={orgId} url={current?.url ?? null} onClose={() => setOpen(false)} onChanged={onChanged} />}
    </div>
  )
}
