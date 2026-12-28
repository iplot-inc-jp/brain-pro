import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import KnowledgeDocumentsPage from './page'
import { knowledgeDocumentApi, type KnowledgeDocumentListItem } from '@/lib/knowledge-documents'
import { knowledgeLibraryApi } from '@/lib/knowledge-library'

vi.mock('next/navigation', () => ({ useParams: () => ({ projectId: 'p1' }), useRouter: () => ({ push: vi.fn() }) }))

const doc = (id: string, title: string, isLatest: boolean | null) =>
  ({ id, projectId: 'p1', title, summary: null, isLatest, hasContent: true, docDate: null, version: null, externalRef: null, source: null, confidence: null }) as unknown as KnowledgeDocumentListItem

beforeEach(() => {
  vi.restoreAllMocks()
  vi.spyOn(knowledgeDocumentApi, 'list').mockResolvedValue([doc('new', '手順書 第3版', true), doc('old', '手順書 第2版', false), doc('none', '見取り図', null)])
})

describe('文書閲覧（一覧）', () => {
  it('文字で絞り込み、旧版を隠せる。版が未設定の文書は残す', async () => {
    render(<KnowledgeDocumentsPage />)
    expect(await screen.findByRole('link', { name: '手順書 第2版' })).toBeInTheDocument()
    fireEvent.click(screen.getByLabelText('旧版を非表示'))
    expect(screen.queryByRole('link', { name: '手順書 第2版' })).toBeNull()
    expect(screen.getByRole('link', { name: '見取り図' })).toBeInTheDocument()
    fireEvent.change(screen.getByLabelText('文書を検索'), { target: { value: '手順書' } })
    expect(screen.queryByRole('link', { name: '見取り図' })).toBeNull()
  })

  it('全文から探すと、章へのリンクを一覧の代わりに出す。旧版を隠す指定も効く', async () => {
    const hit = (id: string, title: string) => ({
      itemId: id, itemType: 'KNOWLEDGE_DOCUMENT', title, sourcePageUrl: `/documents/${id}`, matches: [{ line: 7, heading: '2. 出荷', snippet: '出荷票' }],
    })
    vi.spyOn(knowledgeLibraryApi, 'search').mockResolvedValue({ items: [hit('new', '手順書 第3版'), hit('old', '手順書 第2版')] } as never)
    render(<KnowledgeDocumentsPage />)
    await screen.findByRole('link', { name: '見取り図' })
    fireEvent.change(screen.getByLabelText('文書を検索'), { target: { value: '出荷票' } })
    fireEvent.click(screen.getByRole('button', { name: '全文検索' }))
    expect(await screen.findByText('「出荷票」を含む文書 2 件')).toBeInTheDocument()
    expect(screen.getAllByRole('link', { name: /2\. 出荷/ })[0]).toHaveAttribute('href', '/documents/new#L7')
    expect(screen.queryByText('条件に合う文書がありません。')).toBeNull()
    fireEvent.click(screen.getByLabelText('旧版を非表示'))
    expect(screen.getByText('「出荷票」を含む文書 1 件')).toBeInTheDocument()
  })
})
