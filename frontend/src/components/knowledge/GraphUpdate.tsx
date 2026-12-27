'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { Loader2, Sparkles } from 'lucide-react'
import { ToolButton } from '@/components/ui/canvas-page'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { knowledgeGraphApi, type PendingDocument } from '@/lib/knowledge'

type Failure = { id: string; title: string; reason: string }

/**
 * あとから足した文書を、AI に1件ずつ読ませてナレッジグラフにつなぐ。
 * つながっていない文書が無いときは、何も出さない。
 */
export function GraphUpdate({
  projectId,
  version,
  onUpdated,
}: {
  projectId: string
  /** 図を読み直すたびに増える値（0 はまだ読んでいない）。残りの件数も数え直す */
  version: number
  onUpdated: () => void
}) {
  const [pending, setPending] = useState<PendingDocument[]>([])
  const [open, setOpen] = useState(false)
  const [current, setCurrent] = useState<{ index: number; total: number; title: string } | null>(null)
  const [done, setDone] = useState(0)
  const [failures, setFailures] = useState<Failure[]>([])
  const [stopped, setStopped] = useState<string | null>(null)
  const stop = useRef(false)
  const [stopping, setStopping] = useState(false)

  const count = useCallback(async () => {
    try {
      setPending(await knowledgeGraphApi.pending(projectId))
    } catch {
      setPending([]) // 件数が分からなくても、図は見られるようにする
    }
  }, [projectId])

  useEffect(() => {
    if (version > 0) void count()
  }, [count, version])

  // 画面を離れたら、次の文書は読ませない
  useEffect(() => () => void (stop.current = true), [])

  const run = async () => {
    const targets = pending
    stop.current = false
    setStopping(false)
    setStopped(null)
    setDone(0)
    setFailures([])
    let connected = 0
    let lastReason: string | null = null
    for (let i = 0; i < targets.length && !stop.current; i++) {
      const { id, title } = targets[i]
      setCurrent({ index: i + 1, total: targets.length, title })
      try {
        const { skipped } = await knowledgeGraphApi.extract(id)
        if (skipped === 'AI_DISABLED') {
          setStopped('このプロジェクトでは、AIの読み取りが止めてあります。「ナレッジ設定」の「AI 抽出を有効にする」にチェックを入れてから、もう一度押してください。')
          break
        }
        if (skipped) throw new Error('読める文がありません')
        setDone(++connected)
        lastReason = null
      } catch (e) {
        const reason = e instanceof Error ? e.message : '読み取れませんでした'
        // 鍵が無いときなど、同じ理由が続くなら残りも読めない
        if (reason === lastReason) {
          setFailures([])
          setStopped(`同じ理由で続けて読めなかったため、止めました。理由: ${reason}`)
          break
        }
        lastReason = reason
        setFailures((prev) => [...prev, { id, title, reason }])
      }
    }
    setCurrent(null)
    if (connected > 0) onUpdated()
    await count()
  }

  const close = (next: boolean) => {
    if (current) return // 読んでいる間は、止めてから閉じる
    setOpen(next)
    if (next) return
    setDone(0)
    setFailures([])
    setStopped(null)
  }

  if (pending.length === 0 && !open) return null
  const shown = pending.slice(0, 8)

  return (
    <>
      <ToolButton
        icon={Sparkles}
        showLabel="always"
        label={`グラフを更新（${pending.length}件）`}
        title={`まだグラフにつながっていない文書が ${pending.length}件あります`}
        onClick={() => setOpen(true)}
        className="bg-blue-50 text-blue-700 hover:bg-blue-100"
      />
      <Dialog open={open} onOpenChange={close}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>グラフを更新</DialogTitle>
            <DialogDescription>
              まだグラフにつながっていない文書を AI が1件ずつ読み、出てくる言葉とその関係を図に足します。
            </DialogDescription>
          </DialogHeader>

          {current ? (
            <div className="space-y-2" aria-live="polite">
              <p className="flex items-center gap-2 text-sm text-gray-800">
                <Loader2 className="h-4 w-4 shrink-0 animate-spin" aria-hidden="true" />
                <span className="min-w-0 break-words">{`${current.index} / ${current.total}件目を読んでいます: ${current.title}`}</span>
              </p>
              <div
                role="progressbar"
                aria-label="進み具合"
                aria-valuemin={0}
                aria-valuemax={current.total}
                aria-valuenow={current.index - 1}
                className="h-2 overflow-hidden rounded bg-gray-100"
              >
                <div className="h-full bg-blue-600 transition-all" style={{ width: `${((current.index - 1) / current.total) * 100}%` }} />
              </div>
              <p className="text-xs text-gray-600">
                終わるまで、この画面を開いたままにしてください。途中で止めても、つないだ分は残ります。
              </p>
            </div>
          ) : (
            <>
              {stopped && (
                <p role="alert" className="rounded border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">{stopped}</p>
              )}
              {done > 0 && <p className="text-sm font-medium text-green-800">{`${done}件をつなぎました。`}</p>}
              {pending.length > 0 && (
                <div className="space-y-2 text-sm text-gray-800">
                  <ul className="max-h-56 list-disc space-y-1 overflow-y-auto pl-5">
                    {shown.map((d) => {
                      const failure = failures.find((f) => f.id === d.id)
                      return (
                        <li key={d.id} className={failure ? 'text-red-700' : undefined}>
                          {failure ? `${d.title}（読めませんでした: ${failure.reason}）` : d.title}
                        </li>
                      )
                    })}
                  </ul>
                  {pending.length > shown.length && <p className="text-xs text-gray-600">ほか {pending.length - shown.length}件</p>}
                  <p className="text-xs text-gray-600">
                    1件ごとに、会社に登録した鍵でAIの利用料がかかります。1件に数十秒ほどかかり、途中で止められます。
                  </p>
                </div>
              )}
            </>
          )}

          <DialogFooter>
            {current ? (
              <Button
                variant="outline"
                disabled={stopping}
                onClick={() => {
                  stop.current = true
                  setStopping(true)
                }}
              >
                {stopping ? 'この1件が終わったら止まります' : '止める'}
              </Button>
            ) : (
              <>
                <Button variant="outline" onClick={() => close(false)}>閉じる</Button>
                {pending.length > 0 && <Button onClick={run}>{`${pending.length}件を読んでつなぐ`}</Button>}
              </>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}
