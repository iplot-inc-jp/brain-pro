import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { pick, pickField } from '@/components/ui/pick-field.fixture'
import type { CrmDeal, CrmDestination, CrmInboxRow, CrmInboxTree, CrmTreeCustomer } from '@/lib/crm-inbox'

const mocks = vi.hoisted(() => ({
  status: vi.fn(), create: vi.fn(), keys: vi.fn(), rotate: vi.fn(), setActive: vi.fn(), remove: vi.fn(),
  tree: vi.fn(), list: vi.fn(), preview: vi.fn(), assign: vi.fn(), ignore: vi.fn(), setDefault: vi.fn(), setDeal: vi.fn(), resume: vi.fn(), projects: vi.fn(), saveApi: vi.fn(), clearApi: vi.fn(),
}))
vi.mock('next/navigation', () => ({ useParams: () => ({ orgId: 'o1' }) }))
vi.mock('@/contexts/ProjectContext', () => ({ useProject: () => ({ organizations: [{ id: 'o1', name: 'A社', slug: 'a' }] }) }))
vi.mock('@/lib/crm-inbox', async (original) => {
  const actual = await original<typeof import('@/lib/crm-inbox')>()
  Object.assign(actual.crmInboxApi, mocks)
  return actual
})

const projectStatus = vi.hoisted(() => vi.fn())
vi.mock('@/lib/crm-project', async (original) => {
  const actual = await original<typeof import('@/lib/crm-project')>()
  Object.assign(actual.crmProjectApi, { status: projectStatus })
  return actual
})

import { ApiError } from '@/lib/api'
import CrmInboxPageView from './page'

const connected = { connected: true, active: true, lastReceivedAt: '2026-12-27T00:00:00.000Z', lastError: null, createdAt: '2026-12-01T00:00:00.000Z', api: null }
const settled = { projectId: null, changed: 1, unfinished: 0, failed: 0, kept: [] }
const [A, B] = [{ id: 'p1', name: '発注の見直し' }, { id: 'p2', name: '在庫の見直し' }]
const at = '2026-12-26T00:00:00.000Z'
const sfa: CrmDeal = { id: 'd1', externalId: '345', name: '新SFA', project: null }
const stock: CrmDeal = { id: 'd2', externalId: '346', name: '棚卸し', project: B }
const row = (over: Partial<CrmInboxRow>): CrmInboxRow => ({
  id: 't1', companyId: 'c1', kind: 'CHAT', platform: 'slack', title: '発注の相談', lastAt: at, count: 3, deals: [sfa], dealNames: [], state: 'UNASSIGNED',
  project: null, via: null, attention: null, unfinished: false, removedInProject: false, ...over,
})
const meeting = row({ id: 't2', kind: 'MEETING', platform: null, title: '第3回 打合せ', count: 1 })
const stats = { count: 2, unassigned: 1, lastAt: at }
const customer = (over: Partial<CrmTreeCustomer> = {}): CrmTreeCustomer => ({
  id: 'c1', name: '架空商事', project: null, ...stats, count: 5,
  groups: [{ deal: sfa, ...stats }, { deal: stock, ...stats, unassigned: 0 }, { deal: null, ...stats }], ...over,
})
const treeOf = (customers: CrmTreeCustomer[], destinations: CrmDestination[] = []): CrmInboxTree => ({
  connected: true, customers, destinations, total: 5, unassigned: 3, unfinished: 0,
})
/** 案件ごとの中身。ここにない案件は空。 */
const rowsIn = (byDeal: Record<string, CrmInboxRow[]>) =>
  mocks.list.mockImplementation(async (_org: string, { dealId }: { dealId: string | null }) => {
    const threads = byDeal[dealId ?? 'none'] ?? []
    return { connected: true, threads, companies: [], total: threads.length, unassigned: 0, unfinished: 0 }
  })
const area = (name: string) => screen.findByRole('region', { name })
const open = async (group: string | RegExp) => fireEvent.click(await screen.findByRole('button', { name: group, expanded: false }))
const SFA = /^新SFA #345/
/** 行をつかんで、右のプロジェクトの上で離す。 */
async function drop(from: HTMLElement, project: string) {
  const dataTransfer = { setData: vi.fn(), effectAllowed: '', dropEffect: '' }
  fireEvent.dragStart(from.closest('[draggable="true"]')!, { dataTransfer })
  await screen.findByText(/ドロップします/)
  const target = within(screen.getByRole('list', { name: '割当先のプロジェクト' })).getByRole('listitem', { name: project })
  fireEvent.dragOver(target, { dataTransfer })
  fireEvent.drop(target, { dataTransfer })
}

beforeEach(() => {
  Object.values(mocks).forEach((mock) => mock.mockReset())
  mocks.status.mockResolvedValue(connected)
  mocks.projects.mockResolvedValue([A, B])
  mocks.tree.mockResolvedValue(treeOf([customer()]))
  rowsIn({ d1: [row({}), meeting] })
  for (const write of [mocks.assign, mocks.ignore, mocks.setDefault, mocks.setDeal, mocks.resume]) write.mockResolvedValue(settled)
})

describe('CRM受信箱: 受け口', () => {
  it('まだつないでいなければ、手順と「受け口を作る」だけを出し、作ると URL と鍵を見せる', async () => {
    mocks.status.mockResolvedValue({ ...connected, connected: false, lastReceivedAt: null })
    mocks.tree.mockResolvedValue(treeOf([]))
    mocks.create.mockImplementation(async () => {
      mocks.status.mockResolvedValue({ ...connected, lastReceivedAt: null })
      return { ...connected, lastReceivedAt: null, receiverUrl: 'https://brain.example.com/api/webhooks/crm/abc', secret: 'himitsu' }
    })
    const writeText = vi.fn().mockResolvedValue(undefined)
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } })
    render(<CrmInboxPageView />)

    expect(await screen.findByText(/CRM の「設定・管理」→「外部連携」に/)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '受信設定を作成' }))
    const dialog = within(await screen.findByRole('dialog'))
    expect(dialog.getByText('https://brain.example.com/api/webhooks/crm/abc')).toBeInTheDocument()
    expect(dialog.getByText('himitsu')).toBeInTheDocument()
    fireEvent.click(dialog.getByRole('button', { name: '署名キーをコピー' }))
    await waitFor(() => expect(writeText).toHaveBeenCalledWith('himitsu'))
    fireEvent.click(dialog.getByRole('button', { name: '閉じる' }))
    await waitFor(() => expect(screen.queryByText('himitsu')).not.toBeInTheDocument())
    expect(await screen.findByText(/まだ受信していません/)).toBeInTheDocument()
    vi.unstubAllGlobals()
  })

  it('URL と鍵は、あとからいつでも表示できる', async () => {
    mocks.keys.mockResolvedValue({ receiverUrl: 'https://brain.example.com/api/webhooks/crm/abc', secret: 'himitsu' })
    render(<CrmInboxPageView />)
    const show = await screen.findByRole('button', { name: 'URL とキーを表示' })
    for (let i = 0; i < 2; i += 1) {
      fireEvent.click(show)
      const dialog = within(await screen.findByRole('dialog'))
      expect(dialog.getByText('himitsu')).toBeInTheDocument()
      expect(dialog.getByText(/いつでも/)).toBeInTheDocument()
      fireEvent.click(dialog.getByRole('button', { name: '閉じる' }))
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    }
  })

  it('URL が残っていなくて表示できないときは、行き止まりにせず、その場で作れる', async () => {
    mocks.keys.mockRejectedValue(new ApiError('この受信URLは保存されていないため、表示できません', 409))
    mocks.rotate.mockResolvedValue({ ...connected, receiverUrl: 'https://brain.example.com/api/webhooks/crm/new', secret: 'atarashii' })
    render(<CrmInboxPageView />)
    fireEvent.click(await screen.findByRole('button', { name: 'URL とキーを表示' }))
    const dialog = within(await screen.findByRole('dialog', { name: 'URL とキーを新規発行しますか？' }))
    expect(dialog.getByText(/URLは保存されていない/)).toBeInTheDocument()
    expect(mocks.rotate).not.toHaveBeenCalled()
    fireEvent.click(dialog.getByRole('button', { name: '新規発行' }))
    expect(await screen.findByText('atarashii')).toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('CRM を読む鍵を入れると、メンバーが自分で入れられるようになる。入れた鍵は画面に残さない', async () => {
    mocks.saveApi.mockImplementation(async () => { mocks.status.mockResolvedValue({ ...connected, api: { url: 'https://crm.example.test', error: null } }) })
    render(<CrmInboxPageView />)
    expect(await screen.findByText(/APIキーを1つ登録すると/)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'CRM の APIキーを登録' }))
    const dialog = within(await screen.findByRole('dialog'))
    const save = dialog.getByRole('button', { name: '保存' })
    expect(save).toBeDisabled()
    fireEvent.change(dialog.getByLabelText('CRM のアドレス'), { target: { value: 'https://crm.example.test' } })
    const key = dialog.getByLabelText('API キー')
    // ブラウザに保存したログイン情報が、勝手に入らないようにする
    expect(key).toHaveAttribute('autocomplete', 'new-password')
    expect(dialog.getByLabelText('CRM のアドレス')).toHaveAttribute('autocomplete', 'url')
    expect(key).toHaveAttribute('type', 'password')
    fireEvent.change(key, { target: { value: 'crmk_mihon' } })
    fireEvent.click(save)
    await waitFor(() => expect(mocks.saveApi).toHaveBeenCalledWith('o1', { url: 'https://crm.example.test', key: 'crmk_mihon' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    fireEvent.click(await screen.findByRole('button', { name: 'CRM の APIキーを再設定' }))
    expect(within(await screen.findByRole('dialog')).getByLabelText('API キー')).toHaveValue('')
  })

  it('鍵が使えないときは、閉じずに理由を出す。使えなくなった鍵の理由も、開かなくても見える', async () => {
    mocks.status.mockResolvedValue({ ...connected, api: { url: 'https://crm.example.test', error: '鍵が無効です' } })
    mocks.saveApi.mockRejectedValue(new Error('この鍵では読めませんでした'))
    render(<CrmInboxPageView />)
    expect(await screen.findByText(/鍵が無効です/)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'CRM の APIキーを再設定' }))
    const dialog = within(await screen.findByRole('dialog'))
    expect(dialog.getByLabelText('CRM のアドレス')).toHaveValue('https://crm.example.test')
    fireEvent.change(dialog.getByLabelText('API キー'), { target: { value: 'crmk_mihon' } })
    fireEvent.click(dialog.getByRole('button', { name: '保存' }))
    expect(await dialog.findByRole('alert')).toHaveTextContent('この鍵では読めませんでした')
    // 伏せ字で前の鍵が見えないので、貼ると後ろにつながず入れ替わる
    fireEvent.paste(dialog.getByLabelText('API キー'), { clipboardData: { getData: () => ' crmk_atarashii\n' } })
    expect(dialog.getByLabelText('API キー')).toHaveValue('crmk_atarashii')
    fireEvent.click(dialog.getByRole('button', { name: 'キーを削除' }))
    await waitFor(() => expect(mocks.clearApi).toHaveBeenCalledWith('o1'))
  })

  it('「URL と鍵を作り直す」は、いつも見えるところにある', async () => {
    mocks.rotate.mockResolvedValue({ ...connected, receiverUrl: 'https://brain.example.com/api/webhooks/crm/new', secret: 'atarashii' })
    render(<CrmInboxPageView />)
    fireEvent.click(await screen.findByRole('button', { name: 'URL とキーを再発行' }))
    fireEvent.click(within(await screen.findByRole('dialog', { name: 'URL とキーを再発行しますか？' })).getByRole('button', { name: '再発行' }))
    expect(await screen.findByText('atarashii')).toBeInTheDocument()
  })

  it('通信できずに表示できないときは、作り直しを勧めず、理由を出す', async () => {
    mocks.keys.mockRejectedValue(new Error('サーバーとの通信が途中で切断されました'))
    render(<CrmInboxPageView />)
    fireEvent.click(await screen.findByRole('button', { name: 'URL とキーを表示' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('途中で切断されました')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('うまくいっていない理由と、止めていることを出す', async () => {
    mocks.status.mockResolvedValue({ ...connected, lastError: '署名が一致しません' })
    const { unmount } = render(<CrmInboxPageView />)
    expect(await screen.findByText(/署名が一致しません/)).toBeInTheDocument()
    unmount()
    mocks.status.mockResolvedValue({ ...connected, active: false })
    mocks.setActive.mockResolvedValue(connected)
    render(<CrmInboxPageView />)
    expect(await screen.findByText(/受信を停止しています/)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '再開' }))
    await waitFor(() => expect(mocks.setActive).toHaveBeenCalledWith('o1', true))
  })

  it('会社の管理者でなければ、受け口や鍵は出さず、参画しているプロジェクトに割り振れる', async () => {
    mocks.status.mockRejectedValue(new ApiError('CRM の受信設定を操作できるのは、この会社の管理者だけです', 403))
    projectStatus.mockResolvedValue({ organizationId: 'o1', connected: true, blocked: null, admin: false, links: [], byHand: 0, unfinished: 0 })
    render(<CrmInboxPageView />)
    const card = within(await area('発注の見直し の CRM'))
    expect(card.getByRole('button', { name: '顧客・案件を追加' })).toBeInTheDocument()
    expect(screen.queryByText(/管理者だけです/)).not.toBeInTheDocument()
    for (const name of ['受信設定を作成', 'URL とキーを表示', 'CRM の APIキーを登録', '受信設定を削除']) {
      expect(screen.queryByRole('button', { name })).not.toBeInTheDocument()
    }
    expect(mocks.tree).not.toHaveBeenCalled()
  })

  it('読み込めなかったときは、理由だけを出す', async () => {
    mocks.status.mockRejectedValue(new Error('サーバーに接続できません'))
    render(<CrmInboxPageView />)
    expect(await screen.findByText('サーバーに接続できません')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '受信設定を作成' })).not.toBeInTheDocument()
  })
})

describe('CRM受信箱: 案件で振り分ける', () => {
  it('お客様 → 案件 → 部屋と会議の順に並べ、案件は ID と件数を付けて畳んでおく。開いたときに中身を読む', async () => {
    render(<CrmInboxPageView />)
    const area1 = await area('架空商事')
    expect(within(area1).getAllByRole('button', { expanded: false }).map((button) => button.textContent)).toEqual([
      expect.stringMatching(/新SFA\s*#345.*2件.*未割当1/), expect.stringMatching(/棚卸し\s*#346.*2件/), expect.stringMatching(/案件なし.*2件/),
    ])
    expect(mocks.list).not.toHaveBeenCalled()
    await open(SFA)
    expect(await within(area1).findByText('発注の相談')).toBeInTheDocument()
    expect(mocks.list).toHaveBeenCalledWith('o1', { state: 'unassigned', q: '', companyId: 'c1', dealId: 'd1' }, 0, 50)
    fireEvent.click(screen.getByRole('button', { name: SFA, expanded: true }))
    expect(screen.queryByText('発注の相談')).not.toBeInTheDocument()
  })

  it('案件をプロジェクトに運ぶと、何件動いたかを言い、元に戻せる', async () => {
    mocks.setDeal.mockResolvedValue({ ...settled, changed: 3 })
    render(<CrmInboxPageView />)
    await drop(await screen.findByText('棚卸し'), '発注の見直し')
    await waitFor(() => expect(mocks.setDeal).toHaveBeenCalledWith('o1', 'd2', 'p1'))
    expect(await screen.findByText('案件「棚卸し」#346を「発注の見直し」に割り当てました（3件を移動しました）')).toBeInTheDocument()
    expect(mocks.tree).toHaveBeenCalledTimes(2)
    fireEvent.click(screen.getByRole('button', { name: '元に戻す' }))
    await waitFor(() => expect(mocks.setDeal).toHaveBeenLastCalledWith('o1', 'd2', 'p2'))
    expect(await screen.findByText('元に戻しました')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '元に戻す' })).not.toBeInTheDocument()
  })

  it('お客様も、部屋1つも運べる', async () => {
    render(<CrmInboxPageView />)
    await drop(await screen.findByRole('heading', { name: '架空商事' }), '在庫の見直し')
    await waitFor(() => expect(mocks.setDefault).toHaveBeenCalledWith('o1', 'c1', 'p2'))
    await screen.findByText(/顧客「架空商事」を「在庫の見直し」に割り当てました/)
    await open(SFA)
    await drop(await screen.findByText('発注の相談'), '発注の見直し')
    await waitFor(() => expect(mocks.assign).toHaveBeenCalledWith('o1', ['t1'], 'p1', undefined))
    expect(await screen.findByText('「発注の相談」を「発注の見直し」に割り当てました')).toBeInTheDocument()
  })

  it('印を付けた行は、一緒に運ばれる。印のない行を運んだときは、その行だけが動く', async () => {
    render(<CrmInboxPageView />)
    await open(SFA)
    fireEvent.click(await screen.findByRole('checkbox', { name: '発注の相談を選択' }))
    fireEvent.click(screen.getByRole('checkbox', { name: '第3回 打合せを選択' }))
    fireEvent.click(screen.getByRole('checkbox', { name: '案件「棚卸し」#346を選択' }))
    expect(screen.getByText('案件1件・部屋や会議2件を選択中')).toBeInTheDocument()
    await drop(screen.getByText('発注の相談'), '発注の見直し')
    await waitFor(() => expect(mocks.assign).toHaveBeenCalledWith('o1', ['t1', 't2'], 'p1', undefined))
    expect(mocks.setDeal).toHaveBeenCalledWith('o1', 'd2', 'p1')
    await waitFor(() => expect(screen.queryByText(/を選択中/)).not.toBeInTheDocument())

    fireEvent.click(screen.getByRole('checkbox', { name: '発注の相談を選択' }))
    await drop(screen.getByText('第3回 打合せ'), '在庫の見直し')
    await waitFor(() => expect(mocks.assign).toHaveBeenLastCalledWith('o1', ['t2'], 'p2', undefined))
  })

  it('運ばなくても、案件・お客様・行・選んだものの欄から決められる', async () => {
    render(<CrmInboxPageView />)
    await area('架空商事')
    await pick('案件「新SFA」#345 のプロジェクト', '発注の見直し')
    await waitFor(() => expect(mocks.setDeal).toHaveBeenCalledWith('o1', 'd1', 'p1'))
    await pick('顧客「架空商事」の既定', '在庫の見直し')
    await waitFor(() => expect(mocks.setDefault).toHaveBeenCalledWith('o1', 'c1', 'p2'))
    await open(SFA)
    await screen.findByText('発注の相談')
    await pick('発注の相談の割当先', '発注の見直し')
    await waitFor(() => expect(mocks.assign).toHaveBeenCalledWith('o1', ['t1'], 'p1', undefined))
    fireEvent.click(await screen.findByRole('checkbox', { name: 'この案件の2件をすべて選択' }))
    await pick('選択したものの割当先', '在庫の見直し')
    await waitFor(() => expect(mocks.assign).toHaveBeenLastCalledWith('o1', ['t1', 't2'], 'p2', undefined))
    // 案件のプロジェクトは、同じ欄から外せる
    await pick('案件「棚卸し」#346 のプロジェクト', '未割当')
    await waitFor(() => expect(mocks.setDeal).toHaveBeenLastCalledWith('o1', 'd2', null))
  })

  it('案件に従っているのか、お客様の既定か、個別に選んだものかが分かり、個別の選択は外せる', async () => {
    const at2 = { state: 'ASSIGNED' as const, deals: [stock] }
    mocks.tree.mockResolvedValue(treeOf([customer({ project: A })]))
    rowsIn({
      d2: [row({ ...at2, title: '案件の部屋', via: 'DEAL', project: B }), row({ ...at2, id: 't3', title: '選んだ部屋', via: 'HAND', project: A })],
      none: [row({ id: 't4', state: 'ASSIGNED', deals: [], title: '既定の部屋', via: 'CUSTOMER', project: A })],
    })
    render(<CrmInboxPageView />)
    expect(pickField('案件「新SFA」#345 のプロジェクト', await area('架空商事'))).toHaveTextContent('顧客の既定に従う（発注の見直し）')
    await open(/^棚卸し/)
    await open(/^案件なし/)
    await screen.findByText('既定の部屋')
    expect(pickField('案件の部屋の割当先')).toHaveTextContent('案件に従う（在庫の見直し）')
    expect(pickField('既定の部屋の割当先')).toHaveTextContent('顧客の既定に従う（発注の見直し）')
    expect(pickField('選んだ部屋の割当先')).toHaveTextContent('発注の見直し')
    expect(screen.getAllByText('個別に選択')).toHaveLength(1)
    fireEvent.click(screen.getByRole('button', { name: '「選んだ部屋」の選択を解除して案件に従う' }))
    await waitFor(() => expect(mocks.assign).toHaveBeenCalledWith('o1', ['t3'], null, undefined))
    expect(await screen.findByText('「選んだ部屋」の割当を解除しました')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '元に戻す' }))
    await waitFor(() => expect(mocks.assign).toHaveBeenLastCalledWith('o1', ['t3'], 'p1', undefined))
  })

  it('右の列に、プロジェクトごとに何が入ってくるかを出す', async () => {
    mocks.tree.mockResolvedValue(treeOf([customer()], [{
      projectId: 'p2', customers: [{ id: 'c9', name: '見本食品' }], deals: [{ id: 'd2', externalId: '346', name: '棚卸し', customer: '架空商事' }], byHand: 4,
    }]))
    render(<CrmInboxPageView />)
    const list = await screen.findByRole('list', { name: '割当先のプロジェクト' })
    const card = within(list).getByRole('listitem', { name: '在庫の見直し' })
    expect(card).toHaveTextContent(/見本食品.*棚卸し\s*#346.*架空商事.*個別に選択 4件/)
    expect(within(list).getByRole('listitem', { name: '発注の見直し' })).toHaveTextContent('割当はまだありません')
    expect(screen.queryByRole('searchbox', { name: 'プロジェクトを検索' })).not.toBeInTheDocument()
  })

  it('プロジェクトが多いときは、右の列も探せる', async () => {
    mocks.projects.mockResolvedValue(Array.from({ length: 12 }, (_, i) => ({ id: `x${i}`, name: `見本${i}` })))
    render(<CrmInboxPageView />)
    fireEvent.change(await screen.findByRole('searchbox', { name: 'プロジェクトを検索' }), { target: { value: '見本11' } })
    expect(within(screen.getByRole('list', { name: '割当先のプロジェクト' })).getAllByRole('listitem')).toHaveLength(1)
  })

  it('元のプロジェクトに残した会議を、理由と一緒に知らせる', async () => {
    mocks.assign.mockResolvedValue({ ...settled, projectId: 'p1', kept: [{ threadId: 't2', title: '第3回 打合せ', project: B, reasons: ['documents', 'edited'] }] })
    render(<CrmInboxPageView />)
    await open(SFA)
    await screen.findByText('第3回 打合せ')
    await pick('第3回 打合せの割当先', '発注の見直し')
    const notice = await screen.findByRole('status', { name: '元のプロジェクトにも残した会議' })
    expect(notice).toHaveTextContent('第3回 打合せ')
    expect(notice).toHaveTextContent('資料あり・手動で修正済み')
    expect(within(notice).getByRole('link', { name: '在庫の見直し' })).toHaveAttribute('href', '/dashboard/projects/p2/meeting-occurrences')
  })

  it('取り込まないものは、すぐ元に戻せて、絞り込みからも戻せる', async () => {
    render(<CrmInboxPageView />)
    await open(SFA)
    fireEvent.click(await screen.findByRole('button', { name: '「発注の相談」を取込対象外に変更' }))
    await waitFor(() => expect(mocks.ignore).toHaveBeenCalledWith('o1', ['t1'], true))
    fireEvent.click(await screen.findByRole('button', { name: '元に戻す' }))
    await waitFor(() => expect(mocks.ignore).toHaveBeenLastCalledWith('o1', ['t1'], false))

    rowsIn({ d1: [row({ state: 'IGNORED' })] })
    fireEvent.click(screen.getByRole('tab', { name: '取込対象外' }))
    await waitFor(() => expect(mocks.tree).toHaveBeenLastCalledWith('o1', { state: 'ignored', q: '' }))
    fireEvent.click(await screen.findByRole('button', { name: '「発注の相談」を取込対象に戻す' }))
    await waitFor(() => expect(mocks.ignore).toHaveBeenCalledTimes(3))
  })

  it.each([
    ['お客様が変わった部屋', { attention: 'CUSTOMER_CHANGED' as const }, /CRM で顧客が変更されました。変更前の顧客の発言も含まれています/, '在庫の見直しに割当', null],
    ['案件が変わった部屋', { attention: 'DEAL_CHANGED' as const }, /CRM で案件が変更されました。変更前の案件の発言も含まれています/, '在庫の見直しに割当', null],
    ['案件が変わり、従うプロジェクトがまだない部屋', { attention: 'DEAL_CHANGED' as const, deals: [sfa] }, /CRM で案件が変更されました/, '現在の案件に従う', null],
    ['割当先を選んである会議', { attention: 'DEAL_CHANGED' as const, kind: 'MEETING' as const, state: 'ASSIGNED' as const, via: 'HAND' as const, project: A }, /CRM で案件が変更されました。割当先は変更していません/, 'このまま維持', 'p1'],
    ['プロジェクトで削除された会議', { removedInProject: true, state: 'ASSIGNED' as const, via: 'HAND' as const, project: A }, /プロジェクトで削除された会議です/, '再度追加', 'p1'],
  ])('%s は、そのことと、ネクストアクションを出す', async (_name, over, text, action, projectId) => {
    rowsIn({ d1: [row({ deals: [stock], ...over })] })
    render(<CrmInboxPageView />)
    await open(SFA)
    expect(await screen.findByText(text)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: action }))
    await waitFor(() => expect(mocks.assign).toHaveBeenCalledWith('o1', ['t1'], projectId, undefined))
  })

  it('案件ごとにプロジェクトが違う部屋は、入れていない理由を言う', async () => {
    rowsIn({ d2: [row({ deals: [{ ...sfa, project: A }, stock], attention: 'DEALS_DISAGREE' })] })
    render(<CrmInboxPageView />)
    await open(/^棚卸し/)
    expect(await screen.findByText(/案件ごとにプロジェクトが異なります（新SFA #345 → 発注の見直し、棚卸し #346 → 在庫の見直し）/)).toBeInTheDocument()
    expect(pickField('発注の相談の割当先')).toHaveTextContent('未割当')
  })

  it('写し終えていないものがあれば、開いたときに続ける。失敗したら、そのことを出す', async () => {
    mocks.tree.mockResolvedValueOnce({ ...treeOf([customer()]), unfinished: 1 })
    mocks.resume.mockResolvedValue({ ...settled, unfinished: 1, failed: 1 })
    render(<CrmInboxPageView />)
    expect(await screen.findByText(/1件をまだ割り当てられていません/)).toBeInTheDocument()
    mocks.resume.mockResolvedValue(settled)
    fireEvent.click(screen.getByRole('button', { name: '続行' }))
    await waitFor(() => expect(screen.queryByText(/まだ割り当てられていません/)).not.toBeInTheDocument())
  })

  it('失敗したら、サーバーの説明を出す', async () => {
    mocks.setDeal.mockRejectedValue(new Error('この会社のプロジェクトではありません'))
    render(<CrmInboxPageView />)
    await screen.findByText('新SFA')
    await pick('案件「新SFA」#345 のプロジェクト', '発注の見直し')
    expect(await screen.findByRole('alert')).toHaveTextContent('この会社のプロジェクトではありません')
  })
})

describe('CRM受信箱: 中身の確認', () => {
  const base = { ...row({}), company: { id: 'c1', name: '架空商事', project: null } }

  it('チャットは届いた文章をそのままの文字で出す', async () => {
    mocks.preview.mockResolvedValue({ ...base, meeting: null, messages: [{ id: 'm1', author: '佐藤', text: '<b>承認</b>が止まる', sentAt: at, media: [] }] })
    render(<CrmInboxPageView />)
    await open(SFA)
    fireEvent.click(await screen.findByRole('button', { name: /発注の相談の内容を表示/ }))
    const dialog = within(await screen.findByRole('dialog'))
    expect(await dialog.findByText('<b>承認</b>が止まる')).toBeInTheDocument()
    expect(dialog.getByText('架空商事 ／ 案件：新SFA #345')).toBeInTheDocument()
    expect(mocks.preview).toHaveBeenCalledWith('o1', 't1')
  })

  it('会議は議事録を出し、その場で割り当てられる。ID のない前からの案件も名前を出す', async () => {
    mocks.preview.mockResolvedValue({
      ...base, id: 't2', kind: 'MEETING', title: '第3回 打合せ', deals: [], dealNames: ['保守'], messages: null,
      meeting: { minutes: '承認の流れを決めた', decisions: '課長が代理', attendees: ['山田', '佐藤'], url: 'https://crm.example.com/meetings?id=1', startedAt: '2026-12-22T05:00:00.000Z' },
    })
    render(<CrmInboxPageView />)
    await open(SFA)
    fireEvent.click(await screen.findByRole('button', { name: /第3回 打合せの内容を表示/ }))
    const dialog = await screen.findByRole('dialog')
    expect(await within(dialog).findByText('承認の流れを決めた')).toBeInTheDocument()
    expect(within(dialog).getByText('架空商事 ／ 案件：保守')).toBeInTheDocument()
    expect(within(dialog).getByRole('link', { name: /CRM で開く/ })).toHaveAttribute('rel', 'noopener noreferrer')
    await pick('割当先', '発注の見直し', dialog)
    await waitFor(() => expect(mocks.assign).toHaveBeenCalledWith('o1', ['t2'], 'p1', undefined))
  })
})

describe('CRM受信箱: 探す・続きを読む', () => {
  it('探すと、当てはまる案件だけを開いて見せる', async () => {
    render(<CrmInboxPageView />)
    await area('架空商事')
    mocks.tree.mockResolvedValue(treeOf([customer({ groups: [{ deal: sfa, ...stats }] })]))
    fireEvent.change(screen.getByRole('searchbox', { name: /名前か案件の ID で検索/ }), { target: { value: '345' } })
    expect(await screen.findByText('発注の相談')).toBeInTheDocument()
    expect(mocks.tree).toHaveBeenLastCalledWith('o1', { state: 'unassigned', q: '345' })
    expect(mocks.list).toHaveBeenLastCalledWith('o1', { state: 'unassigned', q: '345', companyId: 'c1', dealId: 'd1' }, 0, 50)
  })

  it('多い案件は続きを読み、割り当てたあとも読んだところまで出す', async () => {
    const many = Array.from({ length: 120 }, (_, i) => row({ id: `t${i}`, title: `部屋${i}` }))
    mocks.list.mockImplementation(async (_org: string, _query: object, offset: number, limit: number) =>
      ({ connected: true, threads: many.slice(offset, offset + limit), companies: [], total: many.length, unassigned: 0, unfinished: 0 }))
    render(<CrmInboxPageView />)
    await open(SFA)
    fireEvent.click(await screen.findByRole('button', { name: 'さらに読み込む（残り70件）' }))
    fireEvent.click(await screen.findByRole('button', { name: 'さらに読み込む（残り20件）' }))
    expect(await screen.findByText('部屋119')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '「部屋0」を取込対象外に変更' }))
    await waitFor(() => expect(mocks.list).toHaveBeenLastCalledWith('o1', expect.anything(), 100, 50))
    expect(screen.getByText('部屋119')).toBeInTheDocument()
  })
})
