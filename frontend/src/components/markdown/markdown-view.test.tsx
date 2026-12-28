import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { parseMarkdown } from '@/lib/markdown-document'
import { MarkdownView } from './markdown-view'

const show = (text: string, props: Partial<React.ComponentProps<typeof MarkdownView>> = {}) =>
  render(<MarkdownView sections={parseMarkdown(text).sections} {...props} />)

describe('MarkdownView', () => {
  it('見出し・表・箇条書き・コード・リンクを出す', () => {
    const { container } = show(
      '# 題\n\n- a\n  - b\n1. x\n\n| 名 | 数 |\n|---|--:|\n| 注文 | 1 |\n\n`code`\n\n```\nblock <b>\n```\n\n[外](https://example.com) と **太字**',
    )
    expect(screen.getByRole('heading', { level: 1, name: '題' })).toBeInTheDocument()
    expect(screen.getByRole('table')).toBeInTheDocument()
    expect(screen.getByRole('cell', { name: '1' })).toHaveStyle({ textAlign: 'right' })
    expect(container.querySelectorAll('li')).toHaveLength(3)
    expect(container.querySelector('pre')).toHaveTextContent('block <b>')
    expect(screen.getByRole('link', { name: '外' })).toHaveAttribute('rel', 'noopener noreferrer')
    expect(container.querySelector('strong')).toHaveTextContent('太字')
  })

  it('日本語の文の途中で、かっこの前後にある太字も太字にする', () => {
    const bold = (text: string) =>
      Array.from(show(text).container.querySelectorAll('strong')).map((e) => e.textContent)
    expect(bold('中身は**伝票(動きのデータ)**です。')).toEqual(['伝票(動きのデータ)'])
    expect(bold('これは**「重要」**です')).toEqual(['「重要」'])
    expect(bold('**金額(税抜)**は**数量(枚)**で決まる')).toEqual(['金額(税抜)', '数量(枚)'])
  })

  it('太字の記号ではない「*」は、文字のまま残す', () => {
    const { container } = show('縦 * 横 * 高さ、2**3 と f(x)**y')
    expect(container.querySelector('strong, em')).toBeNull()
    expect(container).toHaveTextContent('縦 * 横 * 高さ、2**3 と f(x)**y')
  })

  it('生の HTML は動かさず、文字として出す', () => {
    const { container } = show(
      '<script>window.__x = 1</script>\n\n<img src=x onerror="window.__x=1"> 文 <b onclick="x">b</b>\n\n<iframe src="https://example.com"></iframe>',
    )
    expect(container.querySelector('script, img, iframe, b')).toBeNull()
    expect(container).toHaveTextContent('<script>window.__x = 1</script>')
  })

  it('危ないリンクと画像は、リンクや画像にしない', () => {
    const { container } = show(
      '[a](javascript:alert(1)) [b](data:text/html,x) [c](vbscript:x) [d](/api/logout) [e](other.md) ![図](javascript:x) ![社内の図](images/a.png)',
    )
    expect(container.querySelectorAll('a, img')).toHaveLength(0)
    expect(container).toHaveTextContent('社内の図')
  })

  it('本文に貼った添付は、券を付けて開けるようにする', async () => {
    const file = 'http://localhost:5021/api/attachments/a1/file'
    localStorage.setItem('accessToken', 'login')
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ ticket: 't1', expiresIn: 900 })))
    show(`![図](${file}) [資料](${file}) ![外](https://example.com/x.png)`)
    await waitFor(() => expect(screen.getByAltText('図')).toHaveAttribute('src', `${file}?t=t1`))
    expect(screen.getByRole('link', { name: '資料' })).toHaveAttribute('href', `${file}?t=t1`)
    expect(screen.getByAltText('外')).toHaveAttribute('src', 'https://example.com/x.png')
    vi.unstubAllGlobals()
    localStorage.clear()
  })

  it('文書の中の章へのリンクは、ページを移らずに知らせる', () => {
    const onNavigate = vi.fn()
    show('[受付へ](#受付)\n\n# 受付', { onNavigate })
    fireEvent.click(screen.getByRole('link', { name: '受付へ' }))
    expect(onNavigate).toHaveBeenCalledWith('#%E5%8F%97%E4%BB%98')
  })

  it('章を直すボタンは、渡したときだけ出る', () => {
    const onEditSection = vi.fn()
    const { unmount } = show('# A\n\n## B', { onEditSection })
    fireEvent.click(screen.getByRole('button', { name: '「B」を編集' }))
    expect(onEditSection).toHaveBeenCalledWith(1)
    unmount()
    show('# A')
    expect(screen.queryByRole('button')).toBeNull()
  })
})
