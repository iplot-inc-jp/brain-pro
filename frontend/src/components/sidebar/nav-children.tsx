'use client'

import { useState } from 'react'
import Link from 'next/link'
import { ChevronDown, ChevronRight } from 'lucide-react'
import type { ProjectNavigationChild, ProjectNavigationItem } from '@/lib/knowledge-navigation'
import { useSectionInView } from '@/lib/use-section-in-view'
import { cn } from '@/lib/utils'

/** 項目の頭がここ（px）まで来たら、見ているとみなす。移った先は、上の帯の下（80px）に止まる */
const ITEM_LINE = 100

const LINK = 'flex min-w-0 flex-1 items-center rounded-md px-3 py-1.5 text-xs leading-snug text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground'

/** メニューのページ名の下に出す、ページ内のタブか、長いページの中の場所。場所は、その中の項目まで開ける。 */
export function NavChildren({
  item,
  isActive,
  currentTab,
  onNavigate,
}: {
  item: ProjectNavigationItem
  isActive: boolean
  /** いまの ?tab=（無ければ null） */
  currentTab: string | null
  onNavigate: () => void
}) {
  const children = item.children ?? []
  const [section, chooseSection] = useSectionInView(isActive ? children.flatMap((child) => child.hash ?? []) : [])
  const places = children.find((child) => child.hash && child.hash === section)?.children ?? []
  const [place, choosePlace] = useSectionInView(places.map(({ hash }) => hash), ITEM_LINE)
  // ▼ で開閉したもの。触っていない区画は、見ている間だけ開く
  const [opened, setOpened] = useState<Record<string, boolean>>({})

  // ?tab= が無いときは、先頭のタブを開いている
  const activeTab = isActive ? (currentTab ?? children[0]?.tab) : undefined
  const isCurrent = (child: ProjectNavigationChild) => (child.hash ? section === child.hash : !!activeTab && activeTab === child.tab)

  return (
    <ul className="ml-6 mt-0.5 space-y-0.5 border-l border-border/60 pl-2">
      {children.map((child) => {
        const current = isCurrent(child)
        const isOpen = !!child.hash && !!child.children?.length && (opened[child.hash] ?? current)
        return (
          <li key={child.tab ?? child.hash}>
            <div className="flex items-center">
              <Link
                href={child.hash ? `${item.href}#${child.hash}` : `${item.href}?tab=${child.tab}`}
                aria-current={current ? 'true' : undefined}
                onClick={() => {
                  if (child.hash) chooseSection(child.hash)
                  onNavigate()
                }}
                className={cn(LINK, current && 'bg-primary/10 font-medium text-primary')}
              >
                <span className="min-w-0 break-words">{child.name}</span>
              </Link>
              {child.hash && !!child.children?.length && (
                <button
                  type="button"
                  onClick={() => setOpened((now) => ({ ...now, [child.hash]: !isOpen }))}
                  aria-expanded={isOpen}
                  aria-label={`${child.name}を${isOpen ? '折りたたむ' : '展開'}`}
                  className="shrink-0 rounded-md p-1 text-muted-foreground hover:bg-secondary hover:text-foreground"
                >
                  {isOpen ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
                </button>
              )}
            </div>
            {isOpen && (
              <ul className="ml-3 border-l border-border/60 pl-1">
                {child.children!.map(({ name, hash }) => {
                  const here = current && place === hash
                  return (
                    <li key={hash}>
                      <Link
                        href={`${item.href}#${hash}`}
                        aria-current={here ? 'true' : undefined}
                        onClick={() => {
                          chooseSection(child.hash)
                          choosePlace(hash)
                          onNavigate()
                        }}
                        className={cn(LINK, 'px-2 py-1 text-[11px]', here && 'font-semibold text-primary')}
                      >
                        <span className="min-w-0 break-words">{name}</span>
                      </Link>
                    </li>
                  )
                })}
              </ul>
            )}
          </li>
        )
      })}
    </ul>
  )
}
