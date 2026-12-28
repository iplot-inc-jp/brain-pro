'use client'

import { Fragment, createElement, memo, type ReactNode } from 'react'
import { ImageIcon, Pencil } from 'lucide-react'
import { FileImage, FileLink } from '@/components/ui/protected-file'
import type { MdNode, MdSection } from '@/lib/markdown-document'
import { cn } from '@/lib/utils'

/**
 * Markdown の全文表示。
 *
 * 決まった種類の要素だけを React の要素として組み立てる（HTML の文字列を差し込まない）ので、
 * 文書の中のスクリプトや HTML は動かない。知らない種類は、中の文字だけを出す。
 */

/** 章の DOM id。文書の見出しが画面側の id と重ならないように頭を付ける。 */
export const sectionDomId = (id: string | null) => `doc-section-${id ?? 'top'}`

const HEADING_CLASS: Record<string, string> = {
  h1: 'text-2xl font-bold border-b border-gray-200 pb-2',
  h2: 'text-xl font-bold border-b border-gray-100 pb-1.5',
  h3: 'text-lg font-semibold',
  h4: 'text-base font-semibold',
  h5: 'text-sm font-semibold',
  h6: 'text-sm font-semibold text-gray-600',
}

const TAG_CLASS: Record<string, string> = {
  p: 'my-3 leading-7',
  ul: 'my-3 list-disc space-y-1 pl-6',
  ol: 'my-3 list-decimal space-y-1 pl-6',
  li: 'leading-7 [&>p]:my-1 [&>ul]:my-1 [&>ol]:my-1',
  blockquote: 'my-3 border-l-4 border-gray-300 pl-4 text-gray-600',
  thead: 'bg-gray-50',
  tbody: '',
  tr: 'border-b border-gray-200',
  th: 'whitespace-nowrap border border-gray-200 px-3 py-2 text-left align-top text-xs font-semibold text-gray-700',
  td: 'min-w-[5rem] border border-gray-200 px-3 py-2 align-top',
  strong: 'font-semibold',
  em: '',
  s: '',
}

function alignOf(style: string | null): 'left' | 'center' | 'right' | undefined {
  const align = /text-align:(left|center|right)/.exec(style ?? '')?.[1]
  return align as 'left' | 'center' | 'right' | undefined
}

/** 開いてよいリンクか。ページの中（#）と、外の http(s)・メールだけ。 */
function linkKind(href: string): 'hash' | 'external' | null {
  if (href.startsWith('#')) return 'hash'
  return /^(https?:\/\/|mailto:)/i.test(href) ? 'external' : null
}

type Navigate = ((hash: string) => void) | undefined

function renderNodes(nodes: MdNode[], onNavigate: Navigate): ReactNode {
  return nodes.map((node, i) => <Fragment key={i}>{renderNode(node, onNavigate)}</Fragment>)
}

function renderNode({ token, children }: MdNode, onNavigate: Navigate): ReactNode {
  const inner = () => renderNodes(children, onNavigate)
  // 行番号のあるかたまりには目印を付け、検索から行で開けるようにする
  const line = token.map ? { 'data-line': token.map[0] + 1 } : {}

  switch (token.type) {
    case 'inline':
      return inner()
    case 'text':
    case 'html_inline':
    case 'html_block':
      return token.content
    case 'softbreak':
    case 'hardbreak':
      return <br />
    case 'hr':
      return <hr className="my-6 border-gray-200" />
    case 'code_inline':
      return <code className="rounded bg-gray-100 px-1.5 py-0.5 font-mono text-[0.85em]">{token.content}</code>
    case 'fence':
    case 'code_block':
      return (
        <pre {...line} className="my-3 overflow-x-auto rounded-md border border-gray-200 bg-gray-50 p-3 text-xs leading-5">
          <code className="font-mono">{token.content}</code>
        </pre>
      )
    case 'table_open':
      return (
        <div {...line} className="my-4 overflow-x-auto">
          <table className="border-collapse text-sm">{inner()}</table>
        </div>
      )
    case 'link_open': {
      const href = token.attrGet('href') ?? ''
      const kind = linkKind(href)
      if (!kind) return inner()
      const hash = kind === 'hash'
      return (
        <FileLink
          href={href}
          className="break-words text-blue-700 underline underline-offset-2 hover:text-blue-900"
          {...(hash ? {} : { target: '_blank', rel: 'noopener noreferrer' })}
          onClick={
            hash && onNavigate
              ? (e) => {
                  e.preventDefault()
                  onNavigate(href)
                }
              : undefined
          }
        >
          {inner()}
        </FileLink>
      )
    }
    case 'image': {
      const src = token.attrGet('src') ?? ''
      if (/^https?:\/\//i.test(src)) {
        return <FileImage src={src} alt={token.content} loading="lazy" referrerPolicy="no-referrer" className="my-2 max-w-full rounded border border-gray-200" />
      }
      return (
        <span className="inline-flex items-center gap-1 rounded bg-gray-100 px-1.5 py-0.5 text-xs text-gray-500">
          <ImageIcon className="h-3 w-3" /> 画像: {token.content || src}
        </span>
      )
    }
    case 'paragraph_open':
      // 詰まった箇条書きの中の段落は、余白を付けない
      return token.hidden ? inner() : <p {...line} className={TAG_CLASS.p}>{inner()}</p>
    case 'heading_open':
      return createElement(token.tag, { ...line, className: HEADING_CLASS[token.tag] }, inner())
    default: {
      if (!(token.tag in TAG_CLASS)) return children.length > 0 ? inner() : token.content
      const align = token.tag === 'th' || token.tag === 'td' ? alignOf(token.attrGet('style')) : undefined
      const start = token.tag === 'ol' ? Number(token.attrGet('start')) || undefined : undefined
      return createElement(
        token.tag,
        {
          ...line,
          className: TAG_CLASS[token.tag] || undefined,
          ...(align ? { style: { textAlign: align } } : {}),
          ...(start ? { start } : {}),
        },
        inner(),
      )
    }
  }
}

const SectionView = memo(function SectionView({
  section,
  index,
  onNavigate,
  onEditSection,
}: {
  section: MdSection
  index: number
  onNavigate?: (hash: string) => void
  onEditSection?: (index: number) => void
}) {
  return (
    <section id={sectionDomId(section.id)} className="group/section relative scroll-mt-20 lg:scroll-mt-6">
      {section.id !== null && onEditSection && (
        <button
          type="button"
          onClick={() => onEditSection(index)}
          aria-label={`「${section.heading || '（無題）'}」を編集`}
          title="この章を編集"
          className="absolute right-0 top-0 rounded border border-gray-200 bg-white p-1.5 text-gray-400 transition-opacity hover:text-blue-700 focus-visible:opacity-100 lg:opacity-0 lg:group-hover/section:opacity-100"
        >
          <Pencil className="h-3.5 w-3.5" />
        </button>
      )}
      <div className={cn(index > 0 && 'pt-6', '[&>h1]:pr-10 [&>h2]:pr-10 [&>h3]:pr-10 [&>h4]:pr-10')}>
        {renderNodes(section.nodes, onNavigate)}
      </div>
    </section>
  )
})

export function MarkdownView({
  sections,
  onNavigate,
  onEditSection,
  className,
}: {
  sections: MdSection[]
  /** 文書の中の章へのリンクが押されたとき（#… を渡す） */
  onNavigate?: (hash: string) => void
  /** 章を直すボタンを出し、押された章の番号を渡す */
  onEditSection?: (index: number) => void
  className?: string
}) {
  return (
    <div className={cn('min-w-0 break-words text-[15px] text-gray-800', className)}>
      {sections.map((section, index) => (
        <SectionView
          key={section.id ?? 'top'}
          section={section}
          index={index}
          onNavigate={onNavigate}
          onEditSection={onEditSection}
        />
      ))}
    </div>
  )
}
