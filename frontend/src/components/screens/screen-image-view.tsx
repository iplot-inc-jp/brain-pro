'use client'

import { ImageOff } from 'lucide-react'
import { useFileSrc } from '@/components/ui/protected-file'
import { screenImageFileUrl } from '@/lib/file-url'
import type { ScreenImage } from '@/lib/screens'
import { cn } from '@/lib/utils'

/** 画面の画像。ログインした人だけが開ける場所（/api/…/file）か、よその画像の URL。 */
export function ScreenImageView({
  image,
  className,
}: {
  image: Pick<ScreenImage, 'id' | 'url' | 'caption'> & { filename?: string }
  className?: string
}) {
  const { src, failed, onError } = useFileSrc(image.url ?? screenImageFileUrl(image.id))

  if (failed) {
    return (
      <span className={cn('flex items-center justify-center bg-gray-100 text-gray-400', className)} title="画像を読み込めませんでした">
        <ImageOff className="h-4 w-4" />
      </span>
    )
  }
  if (!src) return <span className={cn('block animate-pulse bg-gray-100', className)} />
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={src}
      alt={image.caption || image.filename || ''}
      loading="lazy"
      onError={onError}
      className={className}
    />
  )
}
