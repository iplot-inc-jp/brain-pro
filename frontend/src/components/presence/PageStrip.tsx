'use client'

import { useLayoutEffect, useRef, type ReactNode } from 'react'

/**
 * 画面右上に固定する小物（RAG概要・在席アイコン）の置き場。
 * PC は本文の上の余白に、スマホは上の帯の中に収め、ページのボタンや図に重ねない。
 * 図のページは帯の右端を空けて受けるので、いまの幅を --page-strip-w で伝える。
 */
export function PageStrip({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const el = ref.current
    if (!el || typeof ResizeObserver === 'undefined') return
    const root = document.documentElement
    const observer = new ResizeObserver(() => root.style.setProperty('--page-strip-w', `${el.offsetWidth}px`))
    observer.observe(el)
    return () => {
      observer.disconnect()
      root.style.removeProperty('--page-strip-w')
    }
  }, [])
  return (
    <div
      ref={ref}
      data-page-strip
      className="fixed right-14 top-[calc(var(--safe-top)+0.875rem)] z-40 flex items-center gap-1.5 lg:right-[calc(0.5rem+var(--side-panel,0px))] lg:top-0.5"
    >
      {children}
    </div>
  )
}
