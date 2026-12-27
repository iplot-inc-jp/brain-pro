'use client'

// ナレッジ文書を読むための一覧。
//   上の欄は、題名・要約・出どころをその場で絞り込む。「全文から探す」を押すと、文書の中まで探して
//   見つかった章へのリンクを出す。

import { ResizableTable } from '@/components/ui/resizable-table';
import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react'
import { useParams } from 'next/navigation'
import { useKeptState } from '@/components/history/page-history'
import Link from 'next/link'
import { FileText, Loader2, Search, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { HowToPanel } from '@/components/ui/how-to-panel'
import { Input } from '@/components/ui/input'
import { ManualButton } from '@/components/ui/manual-dialog'
import { PageHeader } from '@/components/ui/page-header'
import { SortableTh } from '@/components/ui/sortable-th'
import { ConfidencePill, selectClass } from '@/components/provenance/provenance'
import { LatestPill } from '@/components/knowledge/document-info'
import { SearchMatches } from '@/components/knowledge/search-matches'
import { knowledgeDocumentApi, documentHref, type KnowledgeDocumentListItem } from '@/lib/knowledge-documents'
import { knowledgeLibraryApi, type KnowledgeLibraryResultItem } from '@/lib/knowledge-library'
import { CONFIDENCES, CONFIDENCE_LABEL, sourceText } from '@/lib/provenance'
import { useTableSort } from '@/lib/use-table-sort'
import { cn } from '@/lib/utils'

const ACCESSORS = {
  title: (d: KnowledgeDocumentListItem) => d.title,
  docDate: (d: KnowledgeDocumentListItem) => d.docDate,
  version: (d: KnowledgeDocumentListItem) => d.version,
  latest: (d: KnowledgeDocumentListItem) => (d.isLatest === null ? null : d.isLatest ? 0 : 1),
  confidence: (d: KnowledgeDocumentListItem) => (d.confidence ? CONFIDENCES.indexOf(d.confidence) : null),
  source: (d: KnowledgeDocumentListItem) => sourceText(d.source),
}

export default function KnowledgeDocumentsPage() {
  const projectId = useParams().projectId as string
  const [documents, setDocuments] = useState<KnowledgeDocumentListItem[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [query, setQuery] = useKeptState('query', '')
  const [latestOnly, setLatestOnly] = useState(false)
  const [confidence, setConfidence] = useState('')
  const [found, setFound] = useState<{ q: string; items: KnowledgeLibraryResultItem[] } | null>(null)
  const [searching, setSearching] = useState(false)

  useEffect(() => {
    let cancelled = false
    setLoading(true)
    knowledgeDocumentApi
      .list(projectId)
      .then((rows) => !cancelled && setDocuments(rows))
      .catch((e: Error) => !cancelled && setError(e.message))
      .finally(() => !cancelled && setLoading(false))
    return () => {
      cancelled = true
    }
  }, [projectId])

  const chosen = useMemo(
    () =>
      documents.filter(
        (d) => (!latestOnly || d.isLatest !== false) && (!confidence || d.confidence === confidence),
      ),
    [documents, latestOnly, confidence],
  )
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return chosen
    return chosen.filter((d) =>
      [d.title, d.summary, d.version, d.externalRef, sourceText(d.source)].join('\n').toLowerCase().includes(q),
    )
  }, [chosen, query])
  /** 全文から見つかった文書。上の絞り込みは、こちらにも効かせる。 */
  const foundItems = useMemo(() => {
    const byId = new Map(chosen.map((d) => [d.id, d]))
    return (found?.items ?? []).flatMap((item) => {
      const document = byId.get(item.itemId)
      return document ? [{ item, document }] : []
    })
  }, [found, chosen])
  const { sorted, sortKey, sortDir, toggleSort } = useTableSort(filtered, ACCESSORS)

  const searchFullText = useCallback(
    async (e: FormEvent) => {
      e.preventDefault()
      const q = query.trim()
      if (!q) return
      setSearching(true)
      setError(null)
      try {
        const result = await knowledgeLibraryApi.search(projectId, {
          q,
          itemTypes: ['KNOWLEDGE_DOCUMENT'],
          limit: 50,
        })
        setFound({ q, items: result.items })
      } catch (err) {
        setError(err instanceof Error ? err.message : '検索できませんでした')
      } finally {
        setSearching(false)
      }
    },
    [projectId, query],
  )

  const th = (label: string, key: string, className?: string) => (
    <SortableTh
      label={label}
      sortKey={key}
      current={sortKey}
      dir={sortDir}
      onToggle={toggleSort}
      className={`text-left text-xs font-semibold text-gray-600 ${className ?? ''}`}
    />
  )

  return (
    <div className="space-y-6">
      <PageHeader
        title="文書を読む"
        description="取り込んだ文書を、全文で読みます。"
        backHref={`/dashboard/projects/${projectId}`}
        backLabel="プロジェクトへ戻る"
        actions={
          <>
            <HowToPanel
              steps={[
                '題名を押すと、文書の全文が開きます。',
                '上の欄に文字を入れると、題名・要約・出どころで絞り込めます。',
                '「全文から探す」を押すと、文書の中まで探します。見つかった章を押すと、そこが開きます。',
                '文書の追加は「ナレッジ取り込み」か、プロジェクトの取り込みから行います。',
              ]}
            />
            <ManualButton feature="knowledge-documents" />
          </>
        }
      />

      <form onSubmit={searchFullText} className="flex flex-wrap items-center gap-2">
        <div className="relative w-full sm:w-80">
          <Search className="absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="題名・要約・出どころ"
            aria-label="文書を探す"
            className="h-9 bg-white pl-8 pr-8"
          />
          {query && (
            <button
              type="button"
              onClick={() => {
                setQuery('')
                setFound(null)
              }}
              aria-label="検索を消す"
              className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>
        <Button type="submit" size="sm" variant="outline" disabled={!query.trim() || searching}>
          {searching && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />}
          全文から探す
        </Button>
        <select
          value={confidence}
          onChange={(e) => setConfidence(e.target.value)}
          aria-label="確かさで絞り込む"
          className={cn(selectClass, 'w-auto')}
        >
          <option value="">確かさ: すべて</option>
          {CONFIDENCES.map((c) => (
            <option key={c} value={c}>
              {CONFIDENCE_LABEL[c]}
            </option>
          ))}
        </select>
        <label className="inline-flex items-center gap-1.5 text-sm text-gray-600">
          <input type="checkbox" checked={latestOnly} onChange={(e) => setLatestOnly(e.target.checked)} />
          旧版を隠す
        </label>
        {!found && <span className="text-xs text-muted-foreground">{sorted.length} 件</span>}
      </form>

      {error && (
        <div role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">
          {error}
        </div>
      )}

      {found ? (
        <Card className="border-gray-200 bg-white">
          <CardContent className="space-y-3 p-4">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm font-semibold">
                「{found.q}」がある文書 {foundItems.length} 件
              </h2>
              <Button type="button" variant="ghost" size="sm" onClick={() => setFound(null)}>
                一覧に戻る
              </Button>
            </div>
            {foundItems.length === 0 ? (
              <p className="text-sm text-gray-500">見つかりませんでした。別の言葉でお試しください。</p>
            ) : (
              <ul className="divide-y divide-gray-100">
                {foundItems.map(({ item, document }) => (
                  <li key={item.itemId} className="py-3 first:pt-0 last:pb-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <Link href={item.sourcePageUrl} className="font-medium text-[#050f3e] hover:underline">
                        {item.title}
                      </Link>
                      <LatestPill value={document.isLatest} />
                      <ConfidencePill value={document.confidence} />
                    </div>
                    <SearchMatches item={item} />
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
      ) : loading ? (
        <div className="flex h-[200px] items-center justify-center">
          <Loader2 className="h-8 w-8 animate-spin text-primary" />
        </div>
      ) : (
        <Card className="border-gray-200 bg-white">
          <CardContent className="p-0">
            <div className="overflow-x-auto">
              <ResizableTable tableId="knowledge-documents" className="w-full border-collapse text-sm">
                <thead>
                  <tr className="border-b border-gray-200 bg-gray-50">
                    {th('題名', 'title', 'min-w-[240px]')}
                    {th('日付', 'docDate', 'min-w-[110px]')}
                    {th('版', 'version', 'min-w-[90px]')}
                    {th('最新', 'latest', 'min-w-[80px]')}
                    {th('確かさ', 'confidence', 'min-w-[90px]')}
                    {th('出どころ', 'source', 'min-w-[180px]')}
                  </tr>
                </thead>
                <tbody>
                  {sorted.map((d) => (
                    <tr key={d.id} className="border-b border-gray-100 align-top hover:bg-blue-50/30">
                      <td className="px-3 py-2">
                        <Link
                          href={documentHref(projectId, d.id)}
                          className="inline-flex items-start gap-1.5 font-medium text-[#050f3e] hover:underline"
                        >
                          <FileText className="mt-0.5 h-4 w-4 flex-shrink-0 text-gray-400" />
                          {d.title}
                        </Link>
                        {d.summary && <p className="mt-0.5 line-clamp-2 pl-6 text-xs text-gray-500">{d.summary}</p>}
                        {!d.hasContent && <p className="mt-0.5 pl-6 text-xs text-gray-400">全文はありません</p>}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2 tabular-nums text-gray-600">{d.docDate}</td>
                      <td className="px-3 py-2 text-gray-600">{d.version}</td>
                      <td className="px-3 py-2">
                        <LatestPill value={d.isLatest} />
                      </td>
                      <td className="px-3 py-2">
                        <ConfidencePill value={d.confidence} />
                      </td>
                      <td className="px-3 py-2 text-gray-600">{sourceText(d.source)}</td>
                    </tr>
                  ))}
                  {sorted.length === 0 && (
                    <tr>
                      <td colSpan={6} className="px-4 py-10 text-center text-sm text-gray-400">
                        {documents.length === 0
                          ? 'まだ文書がありません。「ナレッジ取り込み」から追加してください。'
                          : '条件に合う文書がありません。'}
                      </td>
                    </tr>
                  )}
                </tbody>
              </ResizableTable>
            </div>
          </CardContent>
        </Card>
      )}
    </div>
  )
}
