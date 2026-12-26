'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import { Check, Loader2, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { FileDropZone } from '@/components/ui/file-drop-zone'
import { PickField } from '@/components/ui/pick-field'
import { Pill } from '@/components/provenance/provenance'
import { matchScreenByFilename, sortByFilename } from '@/lib/screen-images'
import { screenApi, type ScreenSpec } from '@/lib/screens'
import { cn } from '@/lib/utils'

const ACCEPT = 'image/png,image/jpeg,image/webp,image/gif'
const MAX_BYTES = 4 * 1024 * 1024

interface Row {
  key: string
  file: File
  preview: string
  /** 振り分け先。空なら、まだ選んでいない */
  screenId: string
  auto: boolean
  state: 'waiting' | 'sending' | 'done'
  error: string | null
}

/**
 * 画像をまとめて登録する。ファイル名の頭の画面 ID（S-01_一覧.png）で画面へ振り分け、
 * 合わないものは手で選ぶ。
 */
export function ImageAssignDialog({
  projectId,
  screens,
  onClose,
  onChanged,
}: {
  projectId: string
  screens: ScreenSpec[]
  onClose: () => void
  onChanged: () => Promise<void> | void
}) {
  const [rows, setRows] = useState<Row[]>([])
  const [replaceSame, setReplaceSame] = useState(true)
  const [sending, setSending] = useState(false)
  const nextKey = useRef(0)
  const previews = useRef<string[]>([])
  useEffect(() => () => previews.current.forEach((url) => URL.revokeObjectURL(url)), [])

  const byId = useMemo(() => new Map(screens.map((s) => [s.id, s])), [screens])
  const patchRow = (key: string, patch: Partial<Row>) =>
    setRows((all) => all.map((r) => (r.key === key ? { ...r, ...patch } : r)))

  const addFiles = (files: File[]) => {
    const added = sortByFilename(files).map((file): Row => {
      const screen = matchScreenByFilename(file.name, screens)
      const preview = URL.createObjectURL(file)
      previews.current.push(preview)
      return {
        key: String(nextKey.current++),
        file,
        preview,
        screenId: screen?.id ?? '',
        auto: !!screen,
        state: 'waiting',
        error: file.size > MAX_BYTES ? '4MB を超えています。小さくしてから選んでください' : null,
      }
    })
    setRows((all) => [...all, ...added])
  }

  const sendable = (r: Row) => r.state !== 'done' && !!r.screenId && r.file.size <= MAX_BYTES
  const ready = rows.filter(sendable)
  const unassigned = rows.filter((r) => r.state !== 'done' && !r.screenId)
  const done = rows.filter((r) => r.state === 'done')

  const send = async () => {
    setSending(true)
    // 並び順を保つため、1枚ずつ送る
    for (const row of ready) {
      patchRow(row.key, { state: 'sending', error: null })
      try {
        await screenApi.uploadImage(projectId, row.screenId, row.file)
        if (replaceSame) {
          const old = (byId.get(row.screenId)?.images ?? []).filter((i) => i.filename === row.file.name)
          for (const image of old) await screenApi.removeImage(image.id)
        }
        patchRow(row.key, { state: 'done' })
      } catch (e) {
        patchRow(row.key, {
          state: 'waiting',
          error: e instanceof Error ? e.message : '登録できませんでした',
        })
      }
    }
    await onChanged()
    setSending(false)
  }

  return (
    <Dialog open onOpenChange={(open) => !open && !sending && onClose()}>
      <DialogContent size="lg">
        <DialogHeader>
          <DialogTitle>画像をまとめて登録</DialogTitle>
          <DialogDescription>
            ファイル名の頭に画面 ID を付けると、その画面に自動で入ります（例: S-01_一覧.png）。
          </DialogDescription>
        </DialogHeader>

        <FileDropZone onFiles={addFiles} accept={ACCEPT} disabled={sending}>
          <span>画像をここに置くか、押して選んでください（PNG・JPEG・WebP・GIF、1枚 4MB まで）</span>
        </FileDropZone>

        {rows.length > 0 && (
          <>
            <p className="text-sm text-gray-600" role="status">
              {rows.length} 枚のうち、振り分け済み {rows.length - unassigned.length} 枚
              {unassigned.length > 0 && (
                <span className="font-semibold text-amber-700">・画面を選ぶもの {unassigned.length} 枚</span>
              )}
              {done.length > 0 && <span className="text-emerald-700">・登録済み {done.length} 枚</span>}
            </p>
            <ul className="max-h-[45vh] divide-y divide-gray-100 overflow-y-auto rounded-md border border-gray-200">
              {rows.map((row) => {
                const same =
                  row.state !== 'done' &&
                  byId.get(row.screenId)?.images.some((i) => i.filename === row.file.name)
                return (
                  <li
                    key={row.key}
                    className={cn(
                      'flex flex-wrap items-center gap-3 p-2 sm:flex-nowrap',
                      row.state !== 'done' && !row.screenId && 'bg-amber-50',
                    )}
                  >
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={row.preview} alt="" className="h-12 w-16 flex-shrink-0 rounded border border-gray-200 bg-white object-contain" />
                    <div className="min-w-0 flex-1 basis-40">
                      <p className="truncate text-sm" title={row.file.name}>{row.file.name}</p>
                      {row.error && <p role="alert" className="text-xs text-red-700">{row.error}</p>}
                      {same && (
                        <p className="text-xs text-gray-500">
                          同じ名前の画像があります。{replaceSame ? '置きかえます。' : '追加します。'}
                        </p>
                      )}
                    </div>
                    {row.state === 'done' ? (
                      <span className="inline-flex items-center gap-1 text-sm text-emerald-700">
                        <Check className="h-4 w-4" />
                        {byId.get(row.screenId)?.code} に登録しました
                      </span>
                    ) : (
                      <>
                        {row.auto && <Pill className="bg-blue-100 text-blue-700">自動</Pill>}
                        <PickField
                          label={`${row.file.name} の画面`}
                          options={screens.map((s) => ({ value: s.id, label: `${s.code} ${s.name}`, sub: s.path }))}
                          value={row.screenId}
                          onChange={(screenId) => patchRow(row.key, { screenId, auto: false })}
                          emptyLabel="画面を選んでください"
                          disabled={sending}
                          className="sm:w-56"
                        />
                        {row.state === 'sending' ? (
                          <Loader2 className="h-4 w-4 flex-shrink-0 animate-spin text-primary" />
                        ) : (
                          <button
                            type="button"
                            onClick={() => setRows((all) => all.filter((r) => r.key !== row.key))}
                            disabled={sending}
                            aria-label={`${row.file.name} を外す`}
                            className="flex-shrink-0 rounded p-1 text-gray-400 hover:bg-gray-100 hover:text-gray-700"
                          >
                            <X className="h-4 w-4" />
                          </button>
                        )}
                      </>
                    )}
                  </li>
                )
              })}
            </ul>
            <label className="inline-flex items-center gap-1.5 text-sm text-gray-600">
              <input
                type="checkbox"
                checked={replaceSame}
                onChange={(e) => setReplaceSame(e.target.checked)}
                disabled={sending}
              />
              同じ画面に同じ名前の画像があれば、置きかえる
            </label>
          </>
        )}

        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={sending}>
            閉じる
          </Button>
          <Button onClick={() => void send()} disabled={sending || ready.length === 0}>
            {sending && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />}
            {ready.length > 0 ? `${ready.length} 枚を登録` : '登録'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
