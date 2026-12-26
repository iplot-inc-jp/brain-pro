'use client'

/**
 * ヘッダーの「使い方」と「その他の操作（…）」メニュー。
 *
 * 操作方法・マニュアル・共有・エクスポート / インポートは、ヘッダーの中に置かれると
 * 自分のボタンを出さず、ここのメニューの1項目になる（ダイアログの本体は元の部品が持つ）。
 * ヘッダーの外で使うと、これまでどおりボタンを出す。
 */

import * as React from 'react'
import Link from 'next/link'
import { HelpCircle, MoreHorizontal, type LucideIcon } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { cn } from '@/lib/utils'

export interface HeaderMenuItem {
  menu: 'help' | 'more'
  label: string
  icon?: LucideIcon
  onSelect?: () => void
  href?: string
  disabled?: boolean
  /** 押せない理由など、項目の下に小さく出す説明。 */
  hint?: string
  /** 並び順（小さいほど上。既定 0）。同じなら置いた順。 */
  order?: number
}

interface Registry {
  set: (id: string, item: HeaderMenuItem) => void
  remove: (id: string) => void
}

/** ヘッダーの操作欄の中だけで有効。共通部品（操作方法・共有など）が見る。 */
const HeaderSlotContext = React.createContext<Registry | null>(null)
/** ページ全体で有効。図の中から「…」へ項目を足すときに見る。 */
const PageMenuContext = React.createContext<Registry | null>(null)
const ItemsContext = React.createContext<HeaderMenuItem[]>([])

const useIsomorphicLayoutEffect = typeof window === 'undefined' ? React.useEffect : React.useLayoutEffect

export function HeaderMenuProvider({ children }: { children: React.ReactNode }) {
  const [entries, setEntries] = React.useState<ReadonlyMap<string, HeaderMenuItem>>(() => new Map())
  const registry = React.useMemo<Registry>(
    () => ({
      set: (id, item) => setEntries((prev) => new Map(prev).set(id, item)),
      remove: (id) =>
        setEntries((prev) => {
          const next = new Map(prev)
          next.delete(id)
          return next
        }),
    }),
    [],
  )
  const items = React.useMemo(
    () => Array.from(entries.values()).sort((a, b) => (a.order ?? 0) - (b.order ?? 0)),
    [entries],
  )
  return (
    <PageMenuContext.Provider value={registry}>
      <ItemsContext.Provider value={items}>{children}</ItemsContext.Provider>
    </PageMenuContext.Provider>
  )
}

/** この中に置いた共通部品は、ボタンの代わりにメニューの項目になる。 */
export function HeaderSlot({ children }: { children: React.ReactNode }) {
  const registry = React.useContext(PageMenuContext)
  return <HeaderSlotContext.Provider value={registry}>{children}</HeaderSlotContext.Provider>
}

function useMenuItem(registry: Registry | null, item: HeaderMenuItem | null): boolean {
  const id = React.useId()
  const onSelectRef = React.useRef(item?.onSelect)
  onSelectRef.current = item?.onSelect
  const { menu, label, icon, href, disabled, hint, order } = item ?? {}

  useIsomorphicLayoutEffect(() => {
    if (!registry || !menu || label === undefined) return
    registry.set(id, { menu, label, icon, href, disabled, hint, order, onSelect: () => onSelectRef.current?.() })
  }, [registry, id, menu, label, icon, href, disabled, hint, order])
  const present = item !== null
  useIsomorphicLayoutEffect(() => {
    if (!registry || !present) return
    return () => registry.remove(id)
  }, [registry, id, present])

  return registry !== null
}

/**
 * ヘッダーの中なら、項目をメニューに登録して true を返す（呼び出し側は自分のボタンを出さない）。
 * item が null のときは登録しない。
 */
export function useHeaderMenuItem(item: HeaderMenuItem | null): boolean {
  return useMenuItem(React.useContext(HeaderSlotContext), item)
}

/** ページ独自の操作を「…」へ入れる。ヘッダーの無い所ではふつうのボタンになる。 */
export function HeaderMenuAction(props: Omit<HeaderMenuItem, 'menu'>) {
  const inMenu = useMenuItem(React.useContext(PageMenuContext), { ...props, menu: 'more' })
  if (inMenu) return null
  const Icon = props.icon
  const body = (
    <>
      {Icon && <Icon className="mr-1.5 h-4 w-4" aria-hidden="true" />}
      {props.label}
    </>
  )
  return props.href ? (
    <Button variant="outline" size="sm" asChild>
      <Link href={props.href}>{body}</Link>
    </Button>
  ) : (
    <Button type="button" variant="outline" size="sm" onClick={props.onSelect} disabled={props.disabled} title={props.hint}>
      {body}
    </Button>
  )
}

function MenuItems({ items }: { items: HeaderMenuItem[] }) {
  return (
    <>
      {items.map((item) => {
        const Icon = item.icon
        const body = (
          <>
            {Icon && <Icon className="mt-0.5 h-4 w-4 shrink-0 text-gray-500" aria-hidden="true" />}
            <span className="min-w-0">
              {item.label}
              {item.hint && <span className="block text-xs text-gray-500">{item.hint}</span>}
            </span>
          </>
        )
        return item.href ? (
          <DropdownMenuItem key={item.label} asChild className="items-start gap-2">
            <Link href={item.href}>{body}</Link>
          </DropdownMenuItem>
        ) : (
          <DropdownMenuItem
            key={item.label}
            disabled={item.disabled}
            className="items-start gap-2"
            // メニューが閉じてから動かす。先に動かすと、開いたダイアログからフォーカスを奪う
            onSelect={() => setTimeout(() => item.onSelect?.(), 0)}
          >
            {body}
          </DropdownMenuItem>
        )
      })}
    </>
  )
}

/** 「使い方」と「…」のボタン。項目が無ければ出さない。 */
export function HeaderMenus({ help, compact = false }: { help?: string; compact?: boolean }) {
  const items = React.useContext(ItemsContext)
  const helpItems = items.filter((i) => i.menu === 'help')
  const moreItems = items.filter((i) => i.menu === 'more')

  const helpTrigger = (onClick?: () => void) => (
    <Button type="button" variant="ghost" size="sm" onClick={onClick} aria-label="使い方" title="使い方" className={cn('px-2 text-gray-600', compact && 'h-8 text-xs')}>
      <HelpCircle className="h-4 w-4" aria-hidden="true" />
      <span className={cn('ml-1 hidden', compact ? '2xl:inline' : 'sm:inline')}>使い方</span>
    </Button>
  )

  return (
    <>
      {!help && helpItems.length === 1 && helpTrigger(helpItems[0].onSelect)}
      {(help || helpItems.length > 1) && (
        <DropdownMenu modal={false}>
          <DropdownMenuTrigger asChild>{helpTrigger()}</DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-80 max-w-[calc(100vw-1rem)] bg-white">
            {help && <p className="px-2 py-1.5 text-xs leading-relaxed text-gray-600">{help}</p>}
            {help && helpItems.length > 0 && <DropdownMenuSeparator />}
            <MenuItems items={helpItems} />
          </DropdownMenuContent>
        </DropdownMenu>
      )}
      {moreItems.length > 0 && (
        <DropdownMenu modal={false}>
          <DropdownMenuTrigger asChild>
            <Button type="button" variant="ghost" size="sm" aria-label="その他の操作" title="その他の操作" className={cn('px-2 text-gray-600', compact && 'h-8')}>
              <MoreHorizontal className="h-5 w-5" aria-hidden="true" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="min-w-52 max-w-[calc(100vw-1rem)] bg-white">
            <MenuItems items={moreItems} />
          </DropdownMenuContent>
        </DropdownMenu>
      )}
    </>
  )
}
