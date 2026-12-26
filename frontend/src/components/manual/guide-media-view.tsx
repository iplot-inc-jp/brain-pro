'use client'

import * as React from 'react'
import { FileText, Image as ImageIcon, Play, Search } from 'lucide-react'
import { cn } from '@/lib/utils'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { GUIDE_DOCUMENTS, GUIDE_MEDIA, formatDuration, type GuideMedia } from './guide-media'

/** 操作動画の再生欄。押すまで動画は読み込まない（字幕は映像に入っている）。 */
export function GuideVideo({ media, autoPlay = false }: { media: GuideMedia; autoPlay?: boolean }) {
  const [failed, setFailed] = React.useState(false)

  return (
    <div>
      <video
        className="aspect-video w-full rounded-md border border-slate-200 bg-slate-900"
        src={media.video}
        poster={media.thumb}
        controls
        playsInline
        preload="none"
        autoPlay={autoPlay}
        aria-label={`${media.title}の操作動画`}
        onError={() => setFailed(true)}
      />
      {failed && (
        <p role="alert" className="mt-1.5 text-xs text-red-600">
          動画を読み込めませんでした。通信の状態を確かめて、開き直してください。
        </p>
      )}
    </div>
  )
}

function SlideLink({ media }: { media: GuideMedia }) {
  return (
    <a
      href={media.slide}
      target="_blank"
      rel="noreferrer"
      className="inline-flex items-center gap-1 text-xs font-medium text-blue-600 hover:underline"
    >
      <ImageIcon className="h-3.5 w-3.5" aria-hidden="true" />
      スライドを見る
    </a>
  )
}

/** マニュアルのダイアログの中に、動画を縦に並べる。 */
export function GuideVideoList({ items }: { items: GuideMedia[] }) {
  if (items.length === 0) return null
  return (
    <div className="space-y-4">
      {items.map((media) => (
        <div key={media.id}>
          <div className="mb-1.5 flex items-baseline justify-between gap-3">
            <p className="text-sm font-medium text-slate-900">
              {media.title}
              <span className="ml-2 text-xs font-normal text-slate-500">
                {formatDuration(media.seconds)}
              </span>
            </p>
            <SlideLink media={media} />
          </div>
          <GuideVideo media={media} />
        </div>
      ))}
    </div>
  )
}

/** 一覧の1件。押すと大きな画面で動画とスライドを見られる。 */
export function GuideMediaCard({ media }: { media: GuideMedia }) {
  const [view, setView] = React.useState<'video' | 'slide'>('video')

  return (
    <Dialog onOpenChange={(open) => open && setView('video')}>
      <DialogTrigger asChild>
        <button
          type="button"
          className="blueprint-card group/media flex h-full w-full flex-col overflow-hidden text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <span className="relative block w-full border-b border-border">
            {/* 大きさをそろえた webp を public に置いているので、next/image の変換は使わない */}
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={media.thumb} alt="" loading="lazy" className="block aspect-video w-full object-cover" />
            <span className="absolute inset-0 flex items-center justify-center bg-slate-900/0 transition-colors group-hover/media:bg-slate-900/20">
              <span className="flex h-10 w-10 items-center justify-center rounded-full bg-[#050f3e]/85 text-white">
                <Play className="ml-0.5 h-4 w-4 fill-current" aria-hidden="true" />
              </span>
            </span>
            <span className="absolute bottom-1.5 right-1.5 rounded bg-slate-900/80 px-1.5 py-0.5 text-[11px] font-medium text-white">
              {formatDuration(media.seconds)}
            </span>
          </span>
          <span className="block p-3">
            <span className="block text-sm font-semibold text-foreground">{media.title}</span>
            <span className="mt-0.5 block text-xs leading-relaxed text-muted-foreground">
              {media.purpose}
            </span>
          </span>
        </button>
      </DialogTrigger>
      <DialogContent className="max-w-5xl">
        <DialogHeader>
          <DialogTitle style={{ color: '#050f3e' }}>{media.title}</DialogTitle>
          <DialogDescription>{media.purpose}</DialogDescription>
        </DialogHeader>
        <div className="flex gap-1.5" role="group" aria-label="表示の切り替え">
          {(['video', 'slide'] as const).map((key) => (
            <button
              key={key}
              type="button"
              aria-pressed={view === key}
              onClick={() => setView(key)}
              className={cn(
                'inline-flex items-center gap-1.5 rounded-md border px-3 py-1.5 text-xs font-medium',
                view === key
                  ? 'border-blue-600 bg-blue-50 text-blue-700'
                  : 'border-slate-200 text-slate-600 hover:bg-slate-50',
              )}
            >
              {key === 'video' ? (
                <Play className="h-3.5 w-3.5" aria-hidden="true" />
              ) : (
                <ImageIcon className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              {key === 'video' ? '動画' : 'スライド'}
            </button>
          ))}
        </div>
        {view === 'video' ? (
          <GuideVideo media={media} autoPlay />
        ) : (
          <a href={media.slide} target="_blank" rel="noreferrer" title="新しいタブで大きく見る">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={media.slide}
              alt={`${media.title}のスライド`}
              className="aspect-video w-full rounded-md border border-slate-200"
            />
          </a>
        )}
      </DialogContent>
    </Dialog>
  )
}

export function GuideMediaGrid({ items }: { items: GuideMedia[] }) {
  if (items.length === 0) return null
  return (
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
      {items.map((media) => (
        <GuideMediaCard key={media.id} media={media} />
      ))}
    </div>
  )
}

const INTRO_GROUP = '全体'
const INTRO_MEDIA = GUIDE_MEDIA.filter((media) => media.group === INTRO_GROUP)
const FEATURE_MEDIA = GUIDE_MEDIA.filter((media) => media.group !== INTRO_GROUP)

/** ガイドの先頭: まず見る動画と、配布用の PDF。 */
export function GuideIntroMedia() {
  return (
    <section className="space-y-3" aria-labelledby="guide-intro-media">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <h2 id="guide-intro-media" className="text-base font-bold text-foreground">
          まず動画で見る
        </h2>
        <div className="flex flex-wrap gap-x-4 gap-y-1.5 text-xs font-medium">
          <a href="#guide-media" className="inline-flex items-center gap-1 text-primary hover:underline">
            <Play className="h-3.5 w-3.5" aria-hidden="true" />
            機能ごとの動画（{FEATURE_MEDIA.length}本）
          </a>
          {GUIDE_DOCUMENTS.map((doc) => (
            <a
              key={doc.url}
              href={doc.url}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 text-primary hover:underline"
            >
              <FileText className="h-3.5 w-3.5" aria-hidden="true" />
              {doc.title}
            </a>
          ))}
        </div>
      </div>
      <GuideMediaGrid items={INTRO_MEDIA} />
    </section>
  )
}

/** ガイドの末尾: 機能ごとの操作動画とスライド。左のメニューと同じ順番に並べる。 */
export function GuideMediaLibrary() {
  const [query, setQuery] = React.useState('')
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean)
  const items = FEATURE_MEDIA.filter((media) => {
    const text = `${media.group} ${media.title} ${media.purpose}`.toLowerCase()
    return words.every((word) => text.includes(word))
  })
  const groups = Array.from(new Set(items.map((media) => media.group)))

  return (
    <section id="guide-media" className="scroll-mt-20 space-y-4" aria-labelledby="guide-media-title">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 id="guide-media-title" className="text-base font-bold text-foreground">
            機能ごとの操作動画とスライド
          </h2>
          <p className="mt-0.5 text-sm leading-relaxed text-muted-foreground">
            左のメニューと同じ順番です。画面のデータは見本です。
          </p>
        </div>
        <div className="relative w-full sm:w-64">
          <Search
            className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground"
            aria-hidden="true"
          />
          <Input
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="機能名で探す"
            aria-label="操作動画を機能名で探す"
            className="pl-8"
          />
        </div>
      </div>
      {groups.length === 0 && (
        <p className="blueprint-card p-4 text-sm text-muted-foreground">
          「{query.trim()}」に合う動画はありません。
        </p>
      )}
      {groups.map((group) => (
        <div key={group} className="space-y-2">
          <h3 className="text-sm font-semibold text-foreground">{group}</h3>
          <GuideMediaGrid items={items.filter((media) => media.group === group)} />
        </div>
      ))}
    </section>
  )
}
