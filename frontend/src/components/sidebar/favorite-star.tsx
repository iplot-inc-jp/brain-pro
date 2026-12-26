'use client'

import { Star } from 'lucide-react'
import { useSidebarFavorites, type SidebarFavorite } from '@/lib/sidebar-favorites'
import { cn } from '@/lib/utils'

// 各行に出す星トグル。行側に `group` クラスを付けると、未登録時はホバーでのみ表示される。
export function FavoriteStar({ item }: { item: SidebarFavorite }) {
  const { isFavorite, toggleFavorite, loaded } = useSidebarFavorites()
  if (!loaded) return null
  const active = isFavorite(item.href)
  return (
    <button
      type="button"
      onClick={(e) => {
        e.preventDefault()
        e.stopPropagation()
        toggleFavorite(item)
      }}
      title={active ? 'お気に入りから外す' : 'お気に入りに追加'}
      aria-pressed={active}
      className={cn(
        'p-0.5 rounded flex-shrink-0 transition-colors',
        active
          ? 'text-amber-400 hover:text-amber-500'
          : 'text-muted-foreground/60 hover:text-amber-400 opacity-0 group-hover:opacity-100 focus-visible:opacity-100',
      )}
    >
      <Star className={cn('h-3.5 w-3.5', active && 'fill-current')} />
    </button>
  )
}
