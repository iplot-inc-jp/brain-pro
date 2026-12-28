import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import KnowledgeDocumentPage from './page'
import { knowledgeDocumentApi, type KnowledgeDocumentContent } from '@/lib/knowledge-documents'

const access = vi.hoisted(() => ({ canEdit: true }))
vi.mock('next/navigation', () => ({
  useParams: () => ({ projectId: 'p1', documentId: 'd1' }),
  useRouter: () => ({ push: vi.fn() }),
}))
vi.mock('@/components/read-only-context', () => ({ useReadOnly: () => ({ canEdit: access.canEdit }) }))

const doc = {
  id: 'd1', projectId: 'p1', title: '受注ヒアリング', summary: '要約', docDate: '2026-01-31', version: '第3版',
  isLatest: false, externalRef: 'doc-012', source: { title: '現場ヒアリング', place: '3章' }, confidence: 'HYPOTHESIS',
  contentText: '# 受注\n\n<script>alert(1)</script>\n\n## 出荷\n\n出荷票を貼る。\n\n## 請求\n\n月末に締める。\n', contentHash: 'h1',
  blobUrl: null, ingestionFileId: null,
} as unknown as KnowledgeDocumentContent

beforeEach(() => {
  vi.restoreAllMocks()
  access.canEdit = true
  window.history.replaceState(null, '', '/')
  Element.prototype.scrollIntoView = vi.fn()
  vi.spyOn(knowledgeDocumentApi, 'get').mockResolvedValue(doc)
})

describe('文書閲覧画面', () => {
  it('全文と資料の情報を出し、生の HTML は動かさない', async () => {
    render(<KnowledgeDocumentPage />)
    expect(await screen.findByRole('heading', { name: '出荷' })).toBeInTheDocument()
    for (const text of ['旧版', '仮説', '2026-01-31', '第3版', 'doc-012']) expect(screen.getByText(text)).toBeInTheDocument()
    expect(screen.getByText(/現場ヒアリング/)).toBeInTheDocument()
    expect(document.querySelector('article script')).toBeNull()
  })

  it('URL のハッシュの章へ移る', async () => {
    window.history.replaceState(null, '', '/#請求')
    render(<KnowledgeDocumentPage />)
    await screen.findByRole('heading', { name: '請求' })
    await waitFor(() => expect(Element.prototype.scrollIntoView).toHaveBeenCalled())
    const at = vi.mocked(Element.prototype.scrollIntoView).mock.contexts.at(-1) as HTMLElement
    expect(at.id).toBe('doc-section-請求')
  })

  it('1つの章だけを直し、他の章はそのまま保存する', async () => {
    const update = vi.spyOn(knowledgeDocumentApi, 'update').mockResolvedValue({ ...doc, contentHash: 'h2' })
    render(<KnowledgeDocumentPage />)
    fireEvent.click(await screen.findByRole('button', { name: /出荷.*編集/ }))
    const box = screen.getByLabelText('本文（Markdown）')
    expect(box).toHaveValue('## 出荷\n\n出荷票を貼る。')
    fireEvent.change(box, { target: { value: '## 出荷\n\n送り状を貼る。' } })
    fireEvent.click(screen.getByRole('button', { name: '保存' }))
    await waitFor(() => expect(update).toHaveBeenCalled())
    expect(update.mock.calls[0]).toEqual([
      'd1',
      {
        contentText: '# 受注\n\n<script>alert(1)</script>\n\n## 出荷\n\n送り状を貼る。\n\n## 請求\n\n月末に締める。\n',
        baseContentHash: 'h1',
      },
    ])
    expect(await screen.findByText('送り状を貼る。')).toBeInTheDocument()
  })

  it('保存できなかったら、理由を出して書いた内容を残す', async () => {
    vi.spyOn(knowledgeDocumentApi, 'update').mockRejectedValue(new Error('他の人が先に直しました'))
    render(<KnowledgeDocumentPage />)
    fireEvent.click(await screen.findByRole('button', { name: '全文を編集' }))
    fireEvent.change(screen.getByLabelText('本文（Markdown）'), { target: { value: '# 書きかけ' } })
    fireEvent.click(screen.getByRole('button', { name: '保存' }))
    expect(await screen.findByText('他の人が先に直しました')).toBeInTheDocument()
    expect(screen.getByLabelText('本文（Markdown）')).toHaveValue('# 書きかけ')
  })

  it('閲覧だけの人には、直すボタンを出さない', async () => {
    access.canEdit = false
    render(<KnowledgeDocumentPage />)
    await screen.findByRole('heading', { name: '出荷' })
    expect(screen.queryByRole('button', { name: /直す/ })).toBeNull()
  })
})
