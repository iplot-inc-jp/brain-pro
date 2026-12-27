import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import type { CrmCandidate, CrmProjectLink, CrmProjectStatus } from '@/lib/crm-project'

const mocks = vi.hoisted(() => ({ status: vi.fn(), candidates: vi.fn(), link: vi.fn(), unlink: vi.fn(), past: vi.fn(), resume: vi.fn() }))
vi.mock('@/lib/crm-project', async (original) => {
  const actual = await original<typeof import('@/lib/crm-project')>()
  Object.assign(actual.crmProjectApi, mocks)
  return actual
})
import { CrmProjectLinks } from './project-links'

const deal: CrmProjectLink = {
  kind: 'deal', id: 'd1', externalId: '345', name: '新SFA', customer: '架空商事', chats: 1, meetings: 3, lastAt: '2026-12-26T00:00:00.000Z',
  url: 'https://crm.example.test/board?card=345',
}
const status = (over: Partial<CrmProjectStatus> = {}): CrmProjectStatus => ({
  organizationId: 'o1', connected: true, blocked: null, admin: false, links: [], byHand: 0, unfinished: 0, ...over,
})
const candidate = (over: Partial<CrmCandidate>): CrmCandidate => ({
  kind: 'deal', externalId: '345', name: '新SFA', sub: '提案・担当：山田', customer: '架空商事', place: null, project: null, locked: false, ...over,
})
const done = { projectId: 'p1', id: 'd1', changed: 4, unfinished: 0, kept: [] }
const openPicker = async () => {
  fireEvent.click(await screen.findByRole('button', { name: 'お客様・案件を入れる' }))
  return within(await screen.findByRole('dialog'))
}

beforeEach(() => {
  Object.values(mocks).forEach((mock) => mock.mockReset())
  mocks.status.mockResolvedValue(status())
  mocks.candidates.mockResolvedValue({ items: [candidate({})], notice: null })
  mocks.link.mockResolvedValue(done)
  mocks.unlink.mockResolvedValue(done)
  mocks.past.mockResolvedValue({ queued: 12 })
})

describe('プロジェクトに CRM のお客様・案件を入れる', () => {
  it('探して選ぶと入り、この1年の分も頼む', async () => {
    render(<CrmProjectLinks projectId="p1" />)
    const picker = await openPicker()
    expect(await picker.findByRole('option', { name: /新SFA.*架空商事.*担当：山田/ })).toBeInTheDocument()
    fireEvent.change(picker.getByRole('combobox'), { target: { value: '新SFA' } })
    await waitFor(() => expect(mocks.candidates).toHaveBeenLastCalledWith('p1', '新SFA'))

    mocks.status.mockResolvedValue(status({ links: [deal] }))
    fireEvent.click(picker.getByRole('option', { name: /新SFA/ }))
    await waitFor(() => expect(mocks.link).toHaveBeenCalledWith('p1', expect.objectContaining({ kind: 'deal', externalId: '345', name: '新SFA' })))
    await waitFor(() => expect(mocks.past).toHaveBeenCalledWith('p1', 'deal', 'd1'))
    expect(await screen.findByText(/「新SFA」を入れました/)).toHaveTextContent('この1年の分を取り寄せています')
    const row = within(await screen.findByRole('listitem'))
    expect(row.getByText('会議 3件・部屋 1つ')).toBeInTheDocument()
    expect(row.getByRole('link', { name: 'CRMで開く' })).toHaveAttribute('href', deal.url)
  })

  it('別のプロジェクトに入っているものは、確かめてから移す。動かせないものは選べない', async () => {
    mocks.candidates.mockResolvedValue({
      items: [candidate({ place: 'elsewhere', project: '在庫の見直し' }), candidate({ externalId: '9', name: '他人の案件', place: 'elsewhere', locked: true }), candidate({ externalId: '8', name: '入れた案件', place: 'here' })],
      notice: null,
    })
    render(<CrmProjectLinks projectId="p1" />)
    const picker = await openPicker()
    expect(await picker.findByRole('option', { name: /他人の案件/ })).toBeDisabled()
    expect(picker.getByRole('option', { name: /他人の案件/ })).toHaveTextContent('別のプロジェクトに入っています')
    expect(picker.getByRole('option', { name: /入れた案件/ })).toBeDisabled()
    fireEvent.click(picker.getByRole('option', { name: /新SFA/ }))
    expect(mocks.link).not.toHaveBeenCalled()
    const confirm = within(await screen.findByRole('dialog', { name: /このプロジェクトに移しますか/ }))
    expect(confirm.getByText(/在庫の見直し/)).toBeInTheDocument()
    fireEvent.click(confirm.getByRole('button', { name: '移す' }))
    await waitFor(() => expect(mocks.link).toHaveBeenCalledTimes(1))
  })

  it('探せない理由は、候補のところに出す', async () => {
    mocks.candidates.mockResolvedValue({ items: [], notice: 'CRM に hanako@example.test の人がいません' })
    render(<CrmProjectLinks projectId="p1" />)
    expect(await (await openPicker()).findByText(/hanako@example.test の人がいません/)).toBeInTheDocument()
  })

  it('入れられない人には、ボタンの代わりに理由を出す。入れてあるものは見える', async () => {
    mocks.status.mockResolvedValue(status({ blocked: 'メンバーとして登録されている人だけです', links: [deal] }))
    render(<CrmProjectLinks projectId="p1" />)
    expect(await screen.findByText('メンバーとして登録されている人だけです')).toBeInTheDocument()
    expect(screen.getByText('新SFA')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'お客様・案件を入れる' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /外す/ })).not.toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'CRM受信箱を開く' })).not.toBeInTheDocument()
  })

  it('外すときは確かめる。会社の管理者には、受信箱への入口も出す', async () => {
    mocks.status.mockResolvedValue(status({ admin: true, links: [deal], byHand: 2 }))
    render(<CrmProjectLinks projectId="p1" />)
    expect(await screen.findByRole('link', { name: 'CRM受信箱を開く' })).toHaveAttribute('href', '/dashboard/companies/o1/crm-inbox')
    expect(screen.getByText(/1つずつ選んで入れたものが 2件/)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '新SFAを外す' }))
    const confirm = within(await screen.findByRole('dialog'))
    fireEvent.click(confirm.getByRole('button', { name: '外す' }))
    await waitFor(() => expect(mocks.unlink).toHaveBeenCalledWith('p1', expect.objectContaining({ kind: 'deal', id: 'd1' })))
  })

  it('過去の分を頼めなくても、入れたことは伝え、理由を出す', async () => {
    mocks.past.mockRejectedValue(new Error('送る顧客に、このお客様が入っていません'))
    render(<CrmProjectLinks projectId="p1" />)
    fireEvent.click(await (await openPicker()).findByRole('option', { name: /新SFA/ }))
    expect(await screen.findByText(/「新SFA」を入れました/)).toBeInTheDocument()
    expect(await screen.findByRole('alert')).toHaveTextContent('過去の分は取り寄せられませんでした：送る顧客に、このお客様が入っていません')
  })

  it('写し終わらなかった分は、続きを頼む', async () => {
    mocks.link.mockResolvedValue({ ...done, unfinished: 2 })
    mocks.resume.mockResolvedValue({ ...done, unfinished: 0 })
    render(<CrmProjectLinks projectId="p1" />)
    fireEvent.click(await (await openPicker()).findByRole('option', { name: /新SFA/ }))
    await waitFor(() => expect(mocks.resume).toHaveBeenCalledTimes(1))
  })
})
