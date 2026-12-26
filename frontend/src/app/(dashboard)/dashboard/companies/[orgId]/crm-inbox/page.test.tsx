import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { pick, pickField } from '@/components/ui/pick-field.fixture'
import type { CrmInboxPage, CrmInboxRow } from '@/lib/crm-inbox'

const mocks = vi.hoisted(() => ({
  status: vi.fn(), create: vi.fn(), rotate: vi.fn(), setActive: vi.fn(), remove: vi.fn(),
  list: vi.fn(), preview: vi.fn(), assign: vi.fn(), ignore: vi.fn(), setDefault: vi.fn(), resume: vi.fn(), projects: vi.fn(),
}))
vi.mock('next/navigation', () => ({ useParams: () => ({ orgId: 'o1' }) }))
vi.mock('@/lib/crm-inbox', async (original) => {
  const actual = await original<typeof import('@/lib/crm-inbox')>()
  Object.assign(actual.crmInboxApi, mocks)
  return actual
})

import CrmInboxPageView from './page'

const connected = { connected: true, active: true, lastReceivedAt: '2026-12-27T00:00:00.000Z', lastError: null, createdAt: '2026-12-01T00:00:00.000Z' }
const settled = { projectId: null, changed: 1, unfinished: 0, failed: 0, kept: [] }
const row = (over: Partial<CrmInboxRow>): CrmInboxRow => ({
  id: 't1', companyId: 'c1', kind: 'CHAT', platform: 'slack', title: '発注の相談', lastAt: '2026-12-26T00:00:00.000Z', count: 3, state: 'UNASSIGNED',
  project: null, byHand: false, unfinished: false, customerChanged: false, removedInProject: false, ...over,
})
const inbox = (threads: CrmInboxRow[], over: Partial<CrmInboxPage> = {}): CrmInboxPage => ({
  connected: true, threads, total: threads.length, unassigned: threads.length, unfinished: 0,
  companies: [{ id: 'c1', name: '架空商事', project: null }, { id: 'c2', name: '見本食品', project: { id: 'p2', name: '在庫の見直し' } }], ...over,
})
const area = (name: string) => screen.findByRole('region', { name })

beforeEach(() => {
  Object.values(mocks).forEach((mock) => mock.mockReset())
  mocks.status.mockResolvedValue(connected)
  mocks.projects.mockResolvedValue([{ id: 'p1', name: '発注の見直し' }, { id: 'p2', name: '在庫の見直し' }])
  mocks.list.mockResolvedValue(inbox([row({}), row({ id: 't2', kind: 'MEETING', platform: null, title: '第3回 打ち合わせ', count: 1 })]))
  for (const write of [mocks.assign, mocks.ignore, mocks.setDefault, mocks.resume]) write.mockResolvedValue(settled)
})

describe('CRM受信箱: 受け口', () => {
  it('まだつないでいなければ、手順と「受け口を作る」だけを出し、作ると URL と鍵を一度だけ見せる', async () => {
    mocks.status.mockResolvedValue({ ...connected, connected: false, lastReceivedAt: null })
    mocks.list.mockResolvedValue(inbox([]))
    mocks.create.mockImplementation(async () => {
      mocks.status.mockResolvedValue({ ...connected, lastReceivedAt: null })
      return { ...connected, lastReceivedAt: null, receiverUrl: 'https://brain.example.com/api/webhooks/crm/abc', secret: 'himitsu' }
    })
    const writeText = vi.fn().mockResolvedValue(undefined)
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } })
    render(<CrmInboxPageView />)

    fireEvent.click(await screen.findByRole('button', { name: '受け口を作る' }))
    const dialog = within(await screen.findByRole('dialog'))
    expect(dialog.getByText('https://brain.example.com/api/webhooks/crm/abc')).toBeInTheDocument()
    expect(dialog.getByText('himitsu')).toBeInTheDocument()
    fireEvent.click(dialog.getByRole('button', { name: '署名の鍵をコピー' }))
    await waitFor(() => expect(writeText).toHaveBeenCalledWith('himitsu'))
    fireEvent.click(dialog.getByRole('button', { name: '貼りました' }))
    await waitFor(() => expect(screen.queryByText('himitsu')).not.toBeInTheDocument())
    expect(await screen.findByText(/まだ何も届いていません/)).toBeInTheDocument()
    vi.unstubAllGlobals()
  })

  it('うまくいっていない理由と、止めていることを出す', async () => {
    mocks.status.mockResolvedValue({ ...connected, lastError: '署名が合いません' })
    const { unmount } = render(<CrmInboxPageView />)
    expect(await screen.findByText(/署名が合いません/)).toBeInTheDocument()
    unmount()
    mocks.status.mockResolvedValue({ ...connected, active: false })
    mocks.setActive.mockResolvedValue(connected)
    render(<CrmInboxPageView />)
    expect(await screen.findByText(/受け取りを止めています/)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '再開する' }))
    await waitFor(() => expect(mocks.setActive).toHaveBeenCalledWith('o1', true))
  })

  it('会社の管理者でなければ、理由だけを出す', async () => {
    mocks.status.mockRejectedValue(new Error('CRM の受け口を扱えるのは、この会社の管理者だけです'))
    render(<CrmInboxPageView />)
    expect(await screen.findByText(/この会社の管理者だけです/)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '受け口を作る' })).not.toBeInTheDocument()
  })
})

describe('CRM受信箱: 割り当て', () => {
  it('お客様ごとにまとめて出し、選んだプロジェクトへ割り当てて読み直す', async () => {
    render(<CrmInboxPageView />)
    const customer = await area('架空商事')
    expect(within(customer).getByText('発注の相談')).toBeInTheDocument()
    expect(screen.queryByRole('region', { name: '見本食品' })).not.toBeInTheDocument()
    await pick('発注の相談の届け先', '発注の見直し', customer)
    await waitFor(() => expect(mocks.assign).toHaveBeenCalledWith('o1', ['t1'], 'p1'))
    await waitFor(() => expect(mocks.list).toHaveBeenCalledTimes(2))
    expect(await screen.findByText('「発注の相談」を「発注の見直し」に入れました')).toBeInTheDocument()
  })

  it('いくつも選んで、一度に割り当てる', async () => {
    render(<CrmInboxPageView />)
    fireEvent.click(await screen.findByRole('checkbox', { name: '架空商事をすべて選ぶ' }))
    await pick('選んだ2件の届け先', '在庫の見直し')
    await waitFor(() => expect(mocks.assign).toHaveBeenCalledWith('o1', ['t1', 't2'], 'p2'))
    await waitFor(() => expect(screen.queryByText('2件を選択中')).not.toBeInTheDocument())
  })

  it('お客様の既定を決める。既定に従っている行には、その名前が出る', async () => {
    mocks.list.mockResolvedValue(inbox([
      row({}),
      row({ id: 't3', companyId: 'c2', title: '在庫の数え方', state: 'ASSIGNED', project: { id: 'p2', name: '在庫の見直し' } }),
    ]))
    render(<CrmInboxPageView />)
    const second = await area('見本食品')
    expect(pickField('在庫の数え方の届け先', second)).toHaveTextContent('お客様の既定（在庫の見直し）')
    await pick('架空商事の既定', '発注の見直し')
    await waitFor(() => expect(mocks.setDefault).toHaveBeenCalledWith('o1', 'c1', 'p1'))
    await pick('見本食品の既定', '既定なし')
    await waitFor(() => expect(mocks.setDefault).toHaveBeenCalledWith('o1', 'c2', null))
  })

  it('元のプロジェクトに残した会議を、理由と一緒に知らせる', async () => {
    mocks.assign.mockResolvedValue({ ...settled, projectId: 'p1', kept: [{ threadId: 't2', title: '第3回 打ち合わせ', project: { id: 'p2', name: '在庫の見直し' }, reasons: ['documents', 'edited'] }] })
    render(<CrmInboxPageView />)
    await pick('第3回 打ち合わせの届け先', '発注の見直し', await area('架空商事'))
    const notice = await screen.findByRole('status', { name: '元のプロジェクトにも残した会議' })
    expect(notice).toHaveTextContent('第3回 打ち合わせ')
    expect(notice).toHaveTextContent('資料が付いている・人が直した')
    expect(within(notice).getByRole('link', { name: '在庫の見直し' })).toHaveAttribute('href', '/dashboard/projects/p2/meeting-occurrences')
  })

  it('取り込まないものは、絞り込みから戻せる', async () => {
    render(<CrmInboxPageView />)
    const customer = await area('架空商事')
    fireEvent.click(within(customer).getAllByRole('button', { name: /取り込まない/ })[0])
    await waitFor(() => expect(mocks.ignore).toHaveBeenCalledWith('o1', ['t1'], true))
    mocks.list.mockResolvedValue(inbox([row({ state: 'IGNORED' })]))
    fireEvent.click(screen.getByRole('radio', { name: '取り込まない' }))
    await waitFor(() => expect(mocks.list).toHaveBeenLastCalledWith('o1', expect.objectContaining({ state: 'ignored', offset: 0 })))
    fireEvent.click(await screen.findByRole('button', { name: '「発注の相談」を取り込みに戻す' }))
    await waitFor(() => expect(mocks.ignore).toHaveBeenLastCalledWith('o1', ['t1'], false))
  })

  it('CRM でお客様が変わった部屋は、そのことを出し、人が決めてから既定に入れる', async () => {
    mocks.list.mockResolvedValue(inbox([row({ companyId: 'c2', customerChanged: true })]))
    render(<CrmInboxPageView />)
    const customer = await area('見本食品')
    expect(pickField('発注の相談の届け先', customer)).toHaveTextContent('未割り当て')
    expect(within(customer).getByText(/お客様が変わりました/)).toBeInTheDocument()
    fireEvent.click(within(customer).getByRole('button', { name: '既定（在庫の見直し）に入れる' }))
    await waitFor(() => expect(mocks.assign).toHaveBeenCalledWith('o1', ['t1'], null))
  })

  it('プロジェクトで消された会議は、もう一度入れられる', async () => {
    mocks.list.mockResolvedValue(inbox([row({ kind: 'MEETING', state: 'ASSIGNED', byHand: true, project: { id: 'p1', name: '発注の見直し' }, removedInProject: true })]))
    render(<CrmInboxPageView />)
    fireEvent.click(await screen.findByRole('button', { name: 'もう一度入れる' }))
    await waitFor(() => expect(mocks.assign).toHaveBeenCalledWith('o1', ['t1'], 'p1'))
  })

  it('写し終えていないものがあれば、開いたときに続ける。失敗したら、そのことを出す', async () => {
    mocks.list.mockResolvedValueOnce(inbox([row({ unfinished: true })], { unfinished: 1 }))
    mocks.resume.mockResolvedValue({ ...settled, unfinished: 1, failed: 1 })
    render(<CrmInboxPageView />)
    expect(await screen.findByText(/1件をまだ入れられていません/)).toBeInTheDocument()
    mocks.resume.mockResolvedValue(settled)
    fireEvent.click(screen.getByRole('button', { name: '続ける' }))
    await waitFor(() => expect(screen.queryByText(/まだ入れられていません/)).not.toBeInTheDocument())
  })

  it('失敗したら、サーバーの説明を出す', async () => {
    mocks.assign.mockRejectedValue(new Error('この会社のプロジェクトではありません'))
    render(<CrmInboxPageView />)
    await pick('発注の相談の届け先', '発注の見直し', await area('架空商事'))
    expect(await screen.findByRole('alert')).toHaveTextContent('この会社のプロジェクトではありません')
  })
})

describe('CRM受信箱: 中身の確認', () => {
  const base = { ...row({}), company: { id: 'c1', name: '架空商事', project: null }, deals: ['発注の見直し支援'] }

  it('チャットは届いた文章をそのままの文字で出す', async () => {
    mocks.preview.mockResolvedValue({ ...base, meeting: null, messages: [{ id: 'm1', author: '佐藤', text: '<b>承認</b>が止まる', sentAt: '2026-12-26T00:00:00.000Z', media: [] }] })
    render(<CrmInboxPageView />)
    fireEvent.click(await screen.findByRole('button', { name: /発注の相談の中身を見る/ }))
    const dialog = within(await screen.findByRole('dialog'))
    expect(await dialog.findByText('<b>承認</b>が止まる')).toBeInTheDocument()
    expect(dialog.getByText(/発注の見直し支援/)).toBeInTheDocument()
    expect(mocks.preview).toHaveBeenCalledWith('o1', 't1')
  })

  it('会議は議事録を出し、その場で割り当てられる', async () => {
    mocks.preview.mockResolvedValue({
      ...base, id: 't2', kind: 'MEETING', title: '第3回 打ち合わせ', messages: null,
      meeting: { minutes: '承認の流れを決めた', decisions: '課長が代理', attendees: ['山田', '佐藤'], url: 'https://crm.example.com/meetings?id=1', startedAt: '2026-12-22T05:00:00.000Z' },
    })
    render(<CrmInboxPageView />)
    fireEvent.click(await screen.findByRole('button', { name: /第3回 打ち合わせの中身を見る/ }))
    const dialog = await screen.findByRole('dialog')
    expect(await within(dialog).findByText('承認の流れを決めた')).toBeInTheDocument()
    expect(within(dialog).getByRole('link', { name: /CRM で開く/ })).toHaveAttribute('rel', 'noopener noreferrer')
    await pick('届け先', '発注の見直し', dialog)
    await waitFor(() => expect(mocks.assign).toHaveBeenCalledWith('o1', ['t2'], 'p1'))
  })
})

it('探す言葉を送り、続きを読み込む', async () => {
  mocks.list.mockResolvedValue(inbox([row({})], { total: 2 }))
  render(<CrmInboxPageView />)
  fireEvent.click(await screen.findByRole('button', { name: 'さらに読み込む（残り1件）' }))
  await waitFor(() => expect(mocks.list).toHaveBeenLastCalledWith('o1', expect.objectContaining({ offset: 1 })))
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: '架空' } })
  await waitFor(() => expect(mocks.list).toHaveBeenLastCalledWith('o1', expect.objectContaining({ q: '架空', offset: 0 })))
})
