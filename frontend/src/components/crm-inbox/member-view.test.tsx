import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import type { CrmCandidate, CrmProjectLink, CrmProjectStatus } from '@/lib/crm-project'

const mocks = vi.hoisted(() => ({ status: vi.fn(), candidates: vi.fn(), link: vi.fn(), unlink: vi.fn(), past: vi.fn(), resume: vi.fn(), projects: vi.fn() }))
vi.mock('@/lib/crm-project', async (original) => {
  const actual = await original<typeof import('@/lib/crm-project')>()
  Object.assign(actual.crmProjectApi, mocks)
  return actual
})
vi.mock('@/lib/crm-inbox', async (original) => {
  const actual = await original<typeof import('@/lib/crm-inbox')>()
  Object.assign(actual.crmInboxApi, { projects: mocks.projects })
  return actual
})

import { ApiError } from '@/lib/api'
import { MemberView } from './member-view'

const deal: CrmProjectLink = { kind: 'deal', id: 'd1', externalId: '345', name: '新SFA', customer: '架空商事', chats: 1, meetings: 3, lastAt: null, url: null }
const candidate: CrmCandidate = { kind: 'deal', externalId: '345', name: '新SFA', sub: null, customer: '架空商事', place: 'elsewhere', project: '発注の見直し', locked: false }
const status = (over: Partial<CrmProjectStatus> = {}): CrmProjectStatus => ({
  organizationId: 'o1', connected: true, blocked: null, admin: false, links: [], byHand: 0, unfinished: 0, ...over,
})
/** プロジェクトごとの返事。Error なら読めない。 */
const answers = (byProject: Record<string, CrmProjectStatus | Error>) =>
  mocks.status.mockImplementation(async (id: string) => {
    const answer = byProject[id]
    if (answer instanceof Error) throw answer
    return answer
  })
const card = (name: string) => screen.findByRole('region', { name: `${name} の CRM` })

beforeEach(() => {
  Object.values(mocks).forEach((mock) => mock.mockReset())
  mocks.projects.mockResolvedValue([{ id: 'p1', name: '発注の見直し' }, { id: 'p2', name: '在庫の見直し' }, { id: 'p3', name: 'よその仕事' }])
  answers({ p1: status({ links: [deal] }), p2: status(), p3: new ApiError('権限がありません', 403) })
})

describe('メンバーが開いた CRM受信箱', () => {
  it('参画しているプロジェクトだけが並び、参画していないものは名前も出さない', async () => {
    render(<MemberView orgId="o1" />)
    expect(within(await card('発注の見直し')).getByText('新SFA')).toBeInTheDocument()
    expect(within(await card('在庫の見直し')).getByRole('button', { name: 'お客様・案件を入れる' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: '発注の見直し' })).toHaveAttribute('href', '/dashboard/projects/p1/integrations#crm')
    expect(screen.queryByText(/よその仕事/)).not.toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'CRM受信箱を開く' })).not.toBeInTheDocument()
  })

  it('別のプロジェクトへ移すと、元のプロジェクトの欄からも消える', async () => {
    mocks.candidates.mockResolvedValue({ items: [candidate], notice: null })
    mocks.past.mockResolvedValue({ queued: 1 })
    mocks.link.mockImplementation(async () => {
      answers({ p1: status(), p2: status({ links: [deal] }), p3: new ApiError('権限がありません', 403) })
      return { projectId: 'p2', id: 'd1', changed: 4, unfinished: 0, kept: [] }
    })
    render(<MemberView orgId="o1" />)
    fireEvent.click(within(await card('在庫の見直し')).getByRole('button', { name: 'お客様・案件を入れる' }))
    fireEvent.click(await screen.findByRole('option', { name: /新SFA/ }))
    fireEvent.click(await screen.findByRole('button', { name: '移す' }))
    await waitFor(() => expect(mocks.link).toHaveBeenCalledWith('p2', expect.objectContaining({ externalId: '345' })))
    const [from, to] = [await card('発注の見直し'), await card('在庫の見直し')]
    await waitFor(() => expect(within(to).getByText('#345')).toBeInTheDocument())
    expect(within(from).queryByText('#345')).not.toBeInTheDocument()
    expect(within(to).getByText(/「新SFA」を入れました/)).toBeInTheDocument()
  })

  it('ほかの欄の操作で中身が変わったら、前の「入れました」は消す', async () => {
    const denied = new ApiError('権限がありません', 403)
    mocks.past.mockResolvedValue({ queued: 1 })
    mocks.candidates.mockImplementation(async (id: string) => ({ items: [id === 'p1' ? { ...candidate, place: null, project: null } : candidate], notice: null }))
    mocks.link.mockImplementation(async (id: string) => {
      answers({ p1: status(), p2: status(), p3: denied, [id]: status({ links: [deal] }) })
      return { projectId: id, id: 'd1', changed: 4, unfinished: 0, kept: [] }
    })
    answers({ p1: status(), p2: status(), p3: denied })
    render(<MemberView orgId="o1" />)
    const [first, second] = [within(await card('発注の見直し')), within(await card('在庫の見直し'))]
    fireEvent.click(first.getByRole('button', { name: 'お客様・案件を入れる' }))
    fireEvent.click(await screen.findByRole('option', { name: /新SFA/ }))
    expect(await first.findByText(/「新SFA」を入れました。この1年の分/)).toBeInTheDocument()
    expect(first.getByText('#345')).toBeInTheDocument()

    fireEvent.click(second.getByRole('button', { name: 'お客様・案件を入れる' }))
    fireEvent.click(await screen.findByRole('option', { name: /新SFA/ }))
    fireEvent.click(await screen.findByRole('button', { name: '移す' }))
    expect(await second.findByText(/「新SFA」を入れました。この1年の分/)).toBeInTheDocument()
    expect(first.getByText('まだ何も入っていません。')).toBeInTheDocument()
    expect(first.queryByText(/入れました/)).not.toBeInTheDocument()
  })

  it('入れられないプロジェクトは、同じ理由ごとに1回だけまとめる', async () => {
    const blocked = 'いちど Google でログインしてください'
    answers({ p1: status({ blocked }), p2: status({ blocked }), p3: status() })
    render(<MemberView orgId="o1" />)
    await card('よその仕事')
    expect(screen.getAllByText(blocked)).toHaveLength(1)
    const list = within(screen.getByRole('region', { name: 'まだ入れられないプロジェクト' }))
    expect(list.getByRole('link', { name: '発注の見直し' })).toBeInTheDocument()
    expect(list.getByRole('link', { name: '在庫の見直し' })).toBeInTheDocument()
    expect(screen.queryByRole('region', { name: '発注の見直し の CRM' })).not.toBeInTheDocument()
  })

  it('つながっていない・参画していない・読めなかったときは、そのことを言う', async () => {
    answers({ p1: status({ connected: false }), p2: status({ connected: false }), p3: status({ connected: false }) })
    const { unmount } = render(<MemberView orgId="o1" />)
    expect(await screen.findByText(/CRM とまだつながっていません/)).toBeInTheDocument()
    unmount()

    const denied = new ApiError('権限がありません', 403)
    answers({ p1: denied, p2: denied, p3: denied })
    const second = render(<MemberView orgId="o1" />)
    expect(await screen.findByText(/参画しているプロジェクトが、まだありません/)).toBeInTheDocument()
    second.unmount()

    answers({ p1: status(), p2: new ApiError('サーバーで問題が起きました', 500), p3: denied })
    render(<MemberView orgId="o1" />)
    await card('発注の見直し')
    expect(screen.getByRole('alert')).toHaveTextContent('「在庫の見直し」を読み込めませんでした：サーバーで問題が起きました')
  })
})
