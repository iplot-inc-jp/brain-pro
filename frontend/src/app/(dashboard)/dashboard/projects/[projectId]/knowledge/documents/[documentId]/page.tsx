'use client'

// ナレッジ文書を全文で読む画面。左に目次、右に本文。
//   #<見出し> で章、#L<行> で検索の見つかった場所を開く。
//   編集できる人は、章ごと・全文・資料の情報を直せる。

import { useCallback, useEffect, useMemo, useState } from 'react'
import { useParams } from 'next/navigation'
import { ExternalLink, FileText, Info, List, Loader2, Pencil } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { ManualButton } from '@/components/ui/manual-dialog'
import { PageHeader } from '@/components/ui/page-header'
import { useToast } from '@/components/ui/use-toast'
import { useReadOnly } from '@/components/read-only-context'
import { DocumentEditor } from '@/components/knowledge/document-editor'
import { DocumentInfoDialog, LatestPill } from '@/components/knowledge/document-info'
import { DocumentToc } from '@/components/knowledge/document-toc'
import { setLocationHash, useSectionNavigation } from '@/components/knowledge/use-section-navigation'
import { MarkdownView } from '@/components/markdown/markdown-view'
import { ConfidencePill } from '@/components/provenance/provenance'
import { knowledgeDocumentApi, type KnowledgeDocumentContent } from '@/lib/knowledge-documents'
import { hashOf, linesOf, parseMarkdown, replaceLines, sectionLines, type LineRange } from '@/lib/markdown-document'
import { sourceText } from '@/lib/provenance'
import { FileLink } from '@/components/ui/protected-file'
import { openableFileUrl } from '@/lib/file-url'

interface Editing {
  title: string
  text: string
  /** 直す章の範囲。null なら全文 */
  range: LineRange | null
}

export default function KnowledgeDocumentPage() {
  const params = useParams()
  const projectId = params.projectId as string
  const documentId = params.documentId as string
  const { canEdit } = useReadOnly()
  const { toast } = useToast()
  const [doc, setDoc] = useState<KnowledgeDocumentContent | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [editing, setEditing] = useState<Editing | null>(null)
  const [infoOpen, setInfoOpen] = useState(false)

  useEffect(() => {
    let cancelled = false
    setDoc(null)
    setError(null)
    setEditing(null)
    knowledgeDocumentApi
      .get(documentId)
      .then((d) => !cancelled && setDoc(d))
      .catch((e: Error) => !cancelled && setError(e.message))
    return () => {
      cancelled = true
    }
  }, [documentId])

  const text = doc?.contentText ?? ''
  const { sections, toc } = useMemo(() => parseMarkdown(text), [text])
  const shown = editing ? NO_SECTIONS : sections
  const { activeId, navigate } = useSectionNavigation(shown)

  const editSection = useCallback(
    (index: number) => {
      const range = sectionLines(sections, index)
      setEditing({
        title: `「${sections[index].heading}」の章を編集`,
        text: linesOf(text, range).replace(/\n+$/, ''),
        range,
      })
    },
    [sections, text],
  )

  const saveContent = async (value: string) => {
    if (!doc || !editing) return
    const contentText = editing.range ? replaceLines(text, editing.range, value) : value
    const saved = await knowledgeDocumentApi.update(doc.id, { contentText, baseContentHash: doc.contentHash })
    setDoc({ ...doc, ...saved, contentText, contentHash: saved.contentHash ?? doc.contentHash })
    finishEditing(contentText)
    toast({ title: '保存しました' })
  }

  /** 読む画面に戻る。章を直していたときは、その章を開く。 */
  const finishEditing = (contentText: string) => {
    const start = editing?.range?.start
    const section = start && parseMarkdown(contentText).sections.find((s) => s.start === start)
    if (section && section.id) setLocationHash(hashOf(section.id), 'replace')
    setEditing(null)
  }

  const listHref = `/dashboard/projects/${projectId}/knowledge/documents`
  if (error || !doc) {
    return (
      <div className="space-y-6">
        <PageHeader title="文書閲覧" backHref={listHref} backLabel="文書一覧へ" />
        {error ? (
          <div role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">
            {error}
          </div>
        ) : (
          <div className="flex h-[200px] items-center justify-center">
            <Loader2 className="h-8 w-8 animate-spin text-primary" />
          </div>
        )}
      </div>
    )
  }

  const facts = [
    doc.docDate && ['日付', doc.docDate],
    doc.version && ['版', doc.version],
    sourceText(doc.source) && ['出典', sourceText(doc.source)],
    doc.externalRef && ['番号', doc.externalRef],
  ].filter(Boolean) as Array<[string, string]>
  const original = openableFileUrl(doc.blobUrl)

  return (
    <div className="space-y-5">
      <PageHeader
        title={<span className="break-words">{doc.title}</span>}
        description={doc.summary}
        backHref={listHref}
        backLabel="文書一覧へ"
        actions={
          <>
            {original && (
              <Button variant="outline" size="sm" asChild>
                <FileLink href={original} target="_blank" rel="noopener noreferrer">
                  <ExternalLink className="mr-1.5 h-4 w-4" />
                  原本
                </FileLink>
              </Button>
            )}
            {canEdit && !editing && (
              <>
                <Button variant="outline" size="sm" onClick={() => setInfoOpen(true)}>
                  <Info className="mr-1.5 h-4 w-4" />
                  資料情報を編集
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => setEditing({ title: '全文を編集', text, range: null })}
                >
                  <Pencil className="mr-1.5 h-4 w-4" />
                  全文を編集
                </Button>
              </>
            )}
            <ManualButton feature="knowledge-documents" />
          </>
        }
      />

      {(doc.isLatest !== null || doc.confidence || facts.length > 0) && (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm text-gray-600">
          <LatestPill value={doc.isLatest} />
          <ConfidencePill value={doc.confidence} />
          {facts.map(([label, value]) => (
            <span key={label}>
              <span className="mr-1 text-xs text-gray-400">{label}</span>
              {value}
            </span>
          ))}
        </div>
      )}
      {doc.isLatest === false && (
        <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800">
          これは旧版です。最新版の有無を一覧で確認してください。
        </p>
      )}

      {editing ? (
        <DocumentEditor
          key={editing.title}
          title={editing.title}
          initialText={editing.text}
          note={doc.ingestionFileId ? 'この文書のファイルを再度取り込むと、ここで編集した内容は失われます。' : undefined}
          onSave={saveContent}
          onCancel={() => finishEditing(text)}
        />
      ) : text.trim() === '' ? (
        <div className="flex min-h-[200px] flex-col items-center justify-center gap-2 rounded-lg border border-dashed border-gray-300 bg-white text-sm text-gray-500">
          <FileText className="h-8 w-8 text-gray-300" />
          この文書には、まだ全文がありません。
        </div>
      ) : (
        <div className="lg:grid lg:grid-cols-[15rem_minmax(0,1fr)] lg:items-start lg:gap-6">
          {toc.length > 0 && (
            <>
              <details className="mb-4 rounded-lg border border-gray-200 bg-white p-3 lg:hidden">
                <summary className="flex cursor-pointer items-center gap-1.5 text-sm font-semibold">
                  <List className="h-4 w-4" /> 目次
                </summary>
                <nav aria-label="目次" className="mt-2">
                  <DocumentToc toc={toc} activeId={activeId} onNavigate={navigate} />
                </nav>
              </details>
              <nav aria-label="目次" className="sticky top-16 hidden lg:block">
                <p className="mb-2 flex items-center gap-1.5 text-xs font-semibold text-gray-500">
                  <List className="h-4 w-4" /> 目次
                </p>
                <DocumentToc toc={toc} activeId={activeId} onNavigate={navigate} />
              </nav>
            </>
          )}
          <article className="min-w-0 rounded-lg border border-gray-200 bg-white p-4 sm:p-6 lg:col-start-2">
            <MarkdownView
              sections={sections}
              onNavigate={navigate}
              onEditSection={canEdit ? editSection : undefined}
            />
          </article>
        </div>
      )}

      {infoOpen && (
        <DocumentInfoDialog
          document={doc}
          onClose={() => setInfoOpen(false)}
          onSaved={(saved) => {
            setDoc({ ...doc, ...saved })
            setInfoOpen(false)
            toast({ title: '保存しました' })
          }}
        />
      )}
    </div>
  )
}

const NO_SECTIONS: ReturnType<typeof parseMarkdown>['sections'] = []
