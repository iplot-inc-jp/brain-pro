import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'

const push = vi.hoisted(() => vi.fn())
vi.mock('next/navigation', () => ({
  useParams: () => ({ projectId: 'p1' }),
  useRouter: () => ({ push }),
}))
vi.mock('@/hooks/use-tab-param', () => ({ useTabParam: () => ['general', () => {}] }))
vi.mock('@/components/read-only-context', () => ({ useReadOnly: () => ({ canEdit: true }) }))
vi.mock('@/components/io/ProjectBundleIo', () => ({ ProjectBundleIo: () => null }))

import ProjectSettingsPage from './page'

const project = { id: 'p1', name: '基幹刷新', slug: 'kikan', description: '' }

describe('プロジェクト設定', () => {
  const fetchMock = vi.fn()
  let answer: { status: number; body?: unknown }

  beforeEach(() => {
    push.mockReset()
    answer = { status: 200, body: project }
    fetchMock.mockReset().mockImplementation(async (url: string, init?: RequestInit) => {
      const res = init?.method ? answer : { status: 200, body: url.includes('/roles/') ? [] : project }
      return { ok: res.status < 400, status: res.status, json: async () => res.body }
    })
    vi.stubGlobal('fetch', fetchMock)
  })
  afterEach(() => vi.unstubAllGlobals())

  const requests = (method: string) => fetchMock.mock.calls.filter(([, init]) => init?.method === method)

  it('このプロジェクトを読み込み、変えた項目だけを保存する', async () => {
    render(<ProjectSettingsPage />)
    fireEvent.change(await screen.findByDisplayValue('基幹刷新'), { target: { value: '基幹刷新2' } })
    fireEvent.click(screen.getByRole('button', { name: '保存' }))
    await screen.findByText('プロジェクト設定を保存しました')

    expect(fetchMock.mock.calls[0][0]).toMatch(/\/api\/projects\/p1$/)
    const [[url, init]] = requests('PUT')
    expect(url).toMatch(/\/api\/projects\/p1$/)
    expect(JSON.parse(init.body)).toEqual({ name: '基幹刷新2' })
  })

  it('スラッグが重複したら理由を見せる', async () => {
    answer = { status: 409, body: { message: "Project with slug 'x1' already exists" } }
    render(<ProjectSettingsPage />)
    fireEvent.change(await screen.findByDisplayValue('kikan'), { target: { value: 'x1' } })
    fireEvent.click(screen.getByRole('button', { name: '保存' }))
    await screen.findByText(/このスラッグは同じ会社の別のプロジェクトで使われています/)
  })

  it('プロジェクト名を入力するまで削除できない。削除したら一覧へ戻る', async () => {
    answer = { status: 204 }
    render(<ProjectSettingsPage />)
    fireEvent.click(await screen.findByRole('button', { name: '削除' }))
    const confirm = screen.getAllByRole('button', { name: '削除' }).at(-1)!
    expect(confirm).toBeDisabled()
    fireEvent.change(screen.getByLabelText(/確認のため/), { target: { value: '基幹' } })
    expect(confirm).toBeDisabled()
    fireEvent.change(screen.getByLabelText(/確認のため/), { target: { value: '基幹刷新' } })
    fireEvent.click(confirm)
    await waitFor(() => expect(push).toHaveBeenCalledWith('/dashboard/projects'))
    expect(requests('DELETE')).toHaveLength(1)
  })

  it('削除できない人には、サーバーの説明を見せる', async () => {
    answer = { status: 403, body: { message: 'プロジェクトを削除できるのは会社管理者だけです' } }
    render(<ProjectSettingsPage />)
    fireEvent.click(await screen.findByRole('button', { name: '削除' }))
    fireEvent.change(screen.getByLabelText(/確認のため/), { target: { value: '基幹刷新' } })
    fireEvent.click(screen.getAllByRole('button', { name: '削除' }).at(-1)!)
    await screen.findByText('プロジェクトを削除できるのは会社管理者だけです')
    expect(push).not.toHaveBeenCalled()
  })
})
