import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { clearRequestFailures, installRequestErrors } from '@/lib/request-errors'
import { RequestFailureNotice } from './request-failure-notice'

const API = 'http://localhost:5021/api'
let restore: () => void
beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ message: 'Internal server error' }), { status: 500 })))
  clearRequestFailures()
  restore = installRequestErrors()
})
afterEach(() => {
  restore()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})
const fail = () => act(async () => void (await fetch(`${API}/projects/p1/tasks`, { method: 'POST' })))

describe('通信エラーの知らせ', () => {
  it('失敗していなければ何も出さない', () => {
    const { container } = render(<RequestFailureNotice />)
    expect(container).toBeEmptyDOMElement()
  })

  it('失敗すると下に出て、「くわしく」で理由と相手とサーバーの返事が見られ、内容をコピーできる', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    vi.stubGlobal('navigator', { ...navigator, onLine: true, clipboard: { writeText } })
    render(<RequestFailureNotice />)
    await fail()
    fireEvent.click(await screen.findByRole('button', { name: 'くわしく' }))
    const dialog = within(await screen.findByRole('dialog'))
    expect(dialog.getByText(/サーバーの中でエラーが起きました/)).toBeInTheDocument()
    expect(screen.queryByText('通信エラーがあります')).not.toBeInTheDocument()
    expect(dialog.getByText('追加・実行（POST /projects/p1/tasks）')).toBeInTheDocument()
    expect(dialog.getByText('500（Internal server error）')).toBeInTheDocument()
    fireEvent.click(dialog.getByRole('button', { name: '内容をコピー' }))
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(expect.stringContaining('POST /projects/p1/tasks')))
  })

  it('同じときに続けて失敗したら件数でまとめ、閉じると消え、次の失敗でまた出る', async () => {
    render(<RequestFailureNotice />)
    await fail()
    await fail()
    expect(await screen.findByText('通信エラーが2件あります')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '通信エラーの知らせを閉じる' }))
    expect(screen.queryByText(/通信エラー/)).not.toBeInTheDocument()
    await fail()
    expect(await screen.findByText('通信エラーがあります')).toBeInTheDocument()
  })

  it('30秒たつと、自分で消える', async () => {
    vi.useFakeTimers()
    render(<RequestFailureNotice />)
    await fail()
    expect(screen.getByText('通信エラーがあります')).toBeInTheDocument()
    act(() => void vi.advanceTimersByTime(30_000))
    expect(screen.queryByText('通信エラーがあります')).not.toBeInTheDocument()
  })
})
