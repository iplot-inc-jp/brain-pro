import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { PromptSettingsResponse, PromptSummary } from '@/lib/prompt-settings'
import { AiSettings } from './ai-settings'

const nav = vi.hoisted(() => ({ key: null as string | null, push: vi.fn() }))
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: nav.push }),
  usePathname: () => '/here',
  useSearchParams: () => new URLSearchParams(nav.key ? { key: nav.key } : {}),
}))
const api = vi.hoisted(() => ({ list: vi.fn(), get: vi.fn(), update: vi.fn(), reset: vi.fn(), owner: vi.fn() }))
vi.mock('@/lib/prompt-settings', () => ({
  promptApi: (owner: unknown) => {
    api.owner(owner)
    return api
  },
}))

const info = { key: 'risk', label: 'リスクの洗い出し', description: '説明', category: 'リスク', variables: [], usedIn: [{ label: 'リスクマネジメント', path: 'risk-management' }] }
const summary = (over: Partial<PromptSummary> = {}): PromptSummary => ({
  ...info, model: 'claude-sonnet-5-6', version: 3, updatedAt: '2026-12-01T01:00:00Z', updatedBy: '山田', customized: false,
  standard: { model: 'claude-sonnet-5-6', version: 2 }, usage: { calls: 12, costUsd: 0.034 }, ...over,
})
const version = (n: number, over = {}) => ({
  id: `v${n}`, key: 'risk', version: n, model: 'claude-sonnet-5-6', systemPrompt: `前置き\n${n}版の指示`, isActive: false,
  createdBy: { id: 'u1', name: '山田', email: 'y@example.com' }, createdAt: '2026-12-01T01:00:00Z', usage: { calls: 0, costUsd: 0 }, ...over,
})
const settings = (): PromptSettingsResponse => {
  const active = version(3, { isActive: true })
  return {
    definition: info, active, customized: true, history: [active, version(2, { note: '短くした' }), version(1, { model: 'claude-haiku-5-5' })],
    defaults: { model: 'claude-sonnet-5-6', systemPrompt: '標準', version: null }, allowedModels: ['claude-sonnet-5-6', 'claude-haiku-5-5'], maxLength: 100,
  }
}

beforeEach(() => {
  vi.clearAllMocks()
  nav.key = null
  api.list.mockResolvedValue({ prompts: [summary()], allowedModels: ['claude-sonnet-5-6', 'claude-haiku-5-5'] })
  api.get.mockResolvedValue(settings())
  api.update.mockResolvedValue(version(4))
  api.reset.mockResolvedValue(version(4))
})

describe('AI の一覧', () => {
  it('どの画面で、どのモデルの何版を使っているかと、直近30日の使用量を1行で見せる', async () => {
    render(<AiSettings owner={{ projectId: 'p1' }} canEdit />)
    const row = within((await screen.findByRole('button', { name: 'リスクの洗い出し' })).closest('tr')!)
    expect(row.getByRole('link', { name: 'リスクマネジメント' })).toHaveAttribute('href', '/dashboard/projects/p1/risk-management')
    expect(row.getByRole('combobox', { name: 'リスクの洗い出しのモデル' })).toHaveTextContent('Sonnet 5.6')
    expect(row.getByText('会社の標準')).toBeInTheDocument()
    expect(row.getByText('v3')).toBeInTheDocument()
    expect(row.getByText(/山田/)).toBeInTheDocument()
    expect(row.getByText('12回')).toBeInTheDocument()
    expect(api.list).toHaveBeenCalledWith(true)
    fireEvent.click(row.getByRole('button', { name: 'リスクの洗い出し' }))
    expect(nav.push).toHaveBeenCalledWith('/here?key=risk')
  })

  it('独自・会社の標準・はじめの設定を言い分ける', async () => {
    api.list.mockResolvedValue({
      prompts: [
        summary({ key: 'a', label: 'A', customized: true }),
        summary({ key: 'b', label: 'B', standard: { model: 'claude-sonnet-5-6', version: null } }),
      ],
      allowedModels: [],
    })
    render(<AiSettings owner={{ projectId: 'p1' }} canEdit />)
    expect(await screen.findByText('このプロジェクト独自')).toBeInTheDocument()
    expect(screen.getByText('はじめの設定')).toBeInTheDocument()
  })

  it('会社の一覧には、独自に変えているプロジェクトが出て、その設定へ行ける', async () => {
    api.list.mockResolvedValue({
      prompts: [summary({ standard: undefined, customProjects: [{ id: 'p9', name: '受注の見直し' }] })],
      allowedModels: ['claude-sonnet-5-6'],
    })
    render(<AiSettings owner={{ organizationId: 'o1' }} canEdit />)
    expect(await screen.findByRole('link', { name: '受注の見直し' })).toHaveAttribute('href', '/dashboard/projects/p9/rag/settings?key=risk')
    expect(api.owner).toHaveBeenCalledWith({ organizationId: 'o1' })
  })

  it('読めないときは、理由を出す', async () => {
    api.list.mockRejectedValue(new Error('この会社の管理者だけです'))
    render(<AiSettings owner={{ organizationId: 'o1' }} canEdit />)
    expect(await screen.findByRole('alert')).toHaveTextContent('この会社の管理者だけです')
  })
})

describe('1つの AI の設定', () => {
  beforeEach(() => {
    nav.key = 'risk'
  })

  it('本文を直し、理由をつけて新しい版にする', async () => {
    render(<AiSettings owner={{ projectId: 'p1' }} canEdit />)
    const body = await screen.findByLabelText('AI への指示')
    const save = screen.getByRole('button', { name: '新しい版として保存' })
    expect(save).toBeDisabled()
    fireEvent.change(body, { target: { value: '新しい指示' } })
    fireEvent.change(screen.getByLabelText('変えた理由'), { target: { value: '用語をそろえる' } })
    fireEvent.click(save)
    await waitFor(() =>
      expect(api.update).toHaveBeenCalledWith('risk', { model: 'claude-sonnet-5-6', systemPrompt: '新しい指示', note: '用語をそろえる' }),
    )
    expect(await screen.findByRole('status')).toHaveTextContent('v4')
  })

  it('前の版と今の版の違いを見て、その版に戻せる', async () => {
    render(<AiSettings owner={{ projectId: 'p1' }} canEdit />)
    const old = within(await screen.findByRole('listitem', { name: 'v1' }))
    fireEvent.click(old.getByRole('button', { name: '今の版とくらべる' }))
    const diff = within(screen.getByRole('region', { name: 'v1 と今の版の違い' }))
    expect(diff.getByText('Haiku 5.5 → Sonnet 5.6')).toBeInTheDocument()
    expect(diff.getByText('1版の指示')).toBeInTheDocument()
    expect(diff.getByText('3版の指示')).toBeInTheDocument()
    fireEvent.click(diff.getByRole('button', { name: 'v1 に戻す' }))
    await waitFor(() =>
      expect(api.update).toHaveBeenCalledWith('risk', { model: 'claude-haiku-5-5', systemPrompt: '前置き\n1版の指示', note: 'v1 に戻した' }),
    )
  })

  it('標準に戻せる。すでに標準どおりなら押せない', async () => {
    const { unmount } = render(<AiSettings owner={{ projectId: 'p1' }} canEdit />)
    fireEvent.click(await screen.findByRole('button', { name: 'はじめの設定に戻す' }))
    await waitFor(() => expect(api.reset).toHaveBeenCalledWith('risk'))
    unmount()
    api.get.mockResolvedValue({ ...settings(), customized: false, defaults: { ...settings().defaults, version: 2 } })
    render(<AiSettings owner={{ projectId: 'p1' }} canEdit />)
    expect(await screen.findByRole('button', { name: '会社の標準に戻す' })).toBeDisabled()
  })

  it('見るだけの人には、保存も戻すも出さない', async () => {
    render(<AiSettings owner={{ projectId: 'p1' }} canEdit={false} />)
    expect(await screen.findByLabelText('AI への指示')).toBeDisabled()
    expect(screen.queryByRole('button', { name: '新しい版として保存' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /戻す/ })).not.toBeInTheDocument()
  })
})
