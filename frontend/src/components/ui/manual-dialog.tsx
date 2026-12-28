'use client'

import * as React from 'react'
import { BookOpen } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useHeaderMenuItem } from '@/components/ui/header-menu'
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog'
import { getManualEntry } from '@/components/manual/manual-content'
import { guideMediaOf } from '@/components/manual/guide-media'
import { GuideVideoList } from '@/components/manual/guide-media-view'
import { useCanUndo } from '@/components/history/page-history'

export interface ManualButtonProps {
  /** 表示する機能のキー（MANUAL_ENTRIES のキー）。未登録なら何も描画しません。 */
  feature: string
  /** ボタンのラベル（既定: マニュアルを見る） */
  label?: string
  /** ボタンに付ける追加クラス */
  className?: string
}

/**
 * 「マニュアルを見る」ボタン。ページのヘッダーの中では「使い方」メニューの1項目になる。
 * クリックで該当機能のマニュアル(目的・操作動画・簡易図解・手順)をモーダル表示します。
 * feature が未登録の場合は何も描画しません。
 */
export function ManualButton({
  feature,
  label = 'マニュアルを表示',
  className,
}: ManualButtonProps) {
  const entry = getManualEntry(feature)
  const [open, setOpen] = React.useState(false)
  const undoable = useCanUndo()
  const inMenu = useHeaderMenuItem(
    entry ? { menu: 'help', label, icon: BookOpen, onSelect: () => setOpen(true), order: 1 } : null,
  )
  if (!entry) return null

  const { title, purpose, steps, Illustration } = entry
  const media = guideMediaOf(feature)

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      {!inMenu && (
        <DialogTrigger asChild>
          <Button variant="outline" size="sm" className={className}>
            <BookOpen className="mr-1.5 h-4 w-4" aria-hidden="true" />
            {label}
          </Button>
        </DialogTrigger>
      )}
      <DialogContent size="lg">
        <DialogHeader>
          <DialogTitle style={{ color: '#050f3e' }}>{title}</DialogTitle>
        </DialogHeader>

        <div className="space-y-5">
          {/* 目的 */}
          <p className="text-sm leading-relaxed text-slate-600">{purpose}</p>

          {/* 操作動画 */}
          {media.length > 0 && (
            <section>
              <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-400">
                操作動画
              </h3>
              <GuideVideoList items={media} />
            </section>
          )}

          {/* 簡易図解 */}
          <section>
            <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-400">
              画面イメージ（簡易図解）
            </h3>
            <div className="overflow-hidden rounded-md border border-slate-200 bg-slate-50 p-2">
              <Illustration />
            </div>
          </section>

          {/* 手順 */}
          <section>
            <h3 className="mb-2 flex items-center gap-1.5 text-sm font-semibold text-slate-900">
              <span
                className="inline-block h-3 w-1 rounded-full"
                style={{ backgroundColor: '#2563eb' }}
                aria-hidden="true"
              />
              操作手順
            </h3>
            <ol className="list-decimal space-y-2 pl-5 text-sm leading-relaxed text-slate-700">
              {steps.map((step, i) => (
                <li key={i}>{step}</li>
              ))}
            </ol>
            {undoable && (
              <p className="mt-3 rounded-md bg-slate-50 px-3 py-2 text-sm leading-relaxed text-slate-700">
                変更した内容は、右上の「元に戻す」か ⌘Z（Windows は Ctrl+Z）で元に戻せます。「操作履歴」では、誰が何をしたかを確認し、何回分でもまとめて戻せます。削除した項目は、上部の「削除済みを除く」を外すと一覧に表示され、行の「復元」で元に戻せます（図の画面では「操作履歴」の「削除済み」）。
              </p>
            )}
          </section>
        </div>
      </DialogContent>
    </Dialog>
  )
}

export default ManualButton
