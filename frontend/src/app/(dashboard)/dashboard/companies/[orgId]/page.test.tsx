import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'

vi.mock('next/navigation', () => ({
  useParams: () => ({ orgId: 'o1' }),
  useRouter: () => ({ push: vi.fn() }),
}))
vi.mock('@/components/company/InviteLinksPanel', () => ({ InviteLinksPanel: () => null }))
vi.mock('@/components/company/IproBotPanel', () => ({ IproBotPanel: () => null }))
// Radix のタブは jsdom のクリックで切り替わらないため、全タブの中身をそのまま出す
vi.mock('@/components/ui/tabs', () => {
  const Pass = ({ children }: { children?: React.ReactNode }) => <div>{children}</div>
  return { Tabs: Pass, TabsContent: Pass, TabsList: Pass, TabsTrigger: Pass }
})

import CompanySettingsPage from './page'

const members = [
  { userId: 'me', email: 'me@a.jp', name: '自分', role: 'OWNER', claimed: true, accountEditable: false },
  { userId: 'u2', email: 'claimed@a.jp', name: '登録済', role: 'MEMBER', claimed: true, accountEditable: false },
  { userId: 'u3', email: 'invited@a.jp', name: '招待', role: 'MEMBER', claimed: false, accountEditable: true },
]

describe('会社設定', () => {
  const fetchMock = vi.fn()
  let isSuperAdmin: boolean
  let written: { ok: boolean; status: number; body: unknown }

  beforeEach(() => {
    isSuperAdmin = false
    written = { ok: true, status: 200, body: {} }
    fetchMock.mockReset().mockImplementation(async (url: string, init?: RequestInit) => {
      if (init?.method) return { ...written, json: async () => written.body }
      const body = url.endsWith('/auth/me')
        ? { id: 'me', isSuperAdmin }
        : url.endsWith('/settings')
          ? { id: 'o1', name: 'A社', slug: 'a', status: 'active', anthropicApiKeyConfigured: true }
          : members
      return { ok: true, status: 200, json: async () => body }
    })
    vi.stubGlobal('fetch', fetchMock)
  })
  afterEach(() => vi.unstubAllGlobals())

  it('会社の名前と、APIキーが設定済みであることを表示する', async () => {
    render(<CompanySettingsPage />)
    expect(await screen.findByText('設定済み')).toBeInTheDocument()
    expect(screen.getByText('A社')).toBeInTheDocument()
  })

  it('CRM受信箱への入口がある', async () => {
    render(<CompanySettingsPage />)
    expect(await screen.findByRole('link', { name: 'CRM受信箱' })).toHaveAttribute('href', '/dashboard/companies/o1/crm-inbox')
  })

  it('登録済みの人のパスワードは変更できず、招待中の人だけ設定できる', async () => {
    render(<CompanySettingsPage />)
    const buttons = await screen.findAllByRole('button', { name: 'パスワードを設定' })
    expect(buttons.map((b) => (b as HTMLButtonElement).disabled)).toEqual([true, true, false])
    expect(screen.getAllByText('招待中')).toHaveLength(1)
  })

  it.each([
    [false, true],
    [true, false],
  ])('稼働・停止の切り替えは全体管理者だけ（全体管理者=%s）', async (superAdmin, disabled) => {
    isSuperAdmin = superAdmin
    render(<CompanySettingsPage />)
    expect(((await screen.findByRole('button', { name: '停止する' })) as HTMLButtonElement).disabled).toBe(disabled)
  })

  it('既存アカウントを追加したら、そのまま追加したことを伝える', async () => {
    written.body = { invited: false, existingAccount: true, message: '既存のアカウントをそのまま会社に追加しました' }
    render(<CompanySettingsPage />)
    fireEvent.change(await screen.findByPlaceholderText('user@example.com'), { target: { value: 'x@b.jp' } })
    fireEvent.click(screen.getByRole('button', { name: '追加' }))
    expect(await screen.findByText('既存のアカウントをそのまま会社に追加しました')).toBeInTheDocument()
  })

  it('削除を断られたら、サーバーの説明を見せる', async () => {
    vi.stubGlobal('confirm', () => true)
    written = { ok: false, status: 400, body: { message: '会社管理者（OWNER）は最低1人必要です' } }
    render(<CompanySettingsPage />)
    fireEvent.click((await screen.findAllByRole('button', { name: '会社から削除' }))[0])
    expect(await screen.findByText('会社管理者（OWNER）は最低1人必要です')).toBeInTheDocument()
  })
})
