import { describe, expect, it, vi } from 'vitest'
import { render, screen, within } from '@testing-library/react'

vi.mock('@/contexts/ProjectContext', () => ({
  useProject: () => ({ organizations: [{ id: 'o1', name: 'A社', slug: 'a-sha' }] }),
}))

import { CompanyHeader } from './company-header'

const tabs = () => within(screen.getByRole('navigation', { name: '会社の設定' })).getAllByRole('link')

describe('会社の画面の題名とタブ', () => {
  it('AIモデルとプロンプト・CRM受信箱も、ほかの設定と同じ並びのタブにする', () => {
    render(<CompanyHeader orgId="o1" current="crm" />)
    expect(tabs().map((tab) => [tab.textContent, tab.getAttribute('href')])).toEqual([
      ['AI設定', '/dashboard/companies/o1'],
      ['AIモデルとプロンプト', '/dashboard/companies/o1/ai-settings'],
      ['CRM受信箱', '/dashboard/companies/o1/crm-inbox'],
      ['ステータス', '/dashboard/companies/o1?tab=status'],
      ['メンバー', '/dashboard/companies/o1?tab=members'],
    ])
  })

  it('開いているタブだけに印を付ける', () => {
    render(<CompanyHeader orgId="o1" current="crm" />)
    expect(tabs().filter((tab) => tab.getAttribute('aria-current') === 'page').map((tab) => tab.textContent)).toEqual(['CRM受信箱'])
  })

  it('どのタブでも、題名は会社の名前にする', () => {
    render(<CompanyHeader orgId="o1" current="prompts" />)
    expect(screen.getByRole('heading', { level: 1, name: 'A社' })).toBeInTheDocument()
    expect(screen.getByText('a-sha')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: '会社一覧へ' })).toHaveAttribute('href', '/dashboard/organizations')
  })

  it('自分が入っていない会社は、渡された名前を出す', () => {
    render(<CompanyHeader orgId="o2" current="ai" company={{ name: 'B社', slug: 'b-sha' }} />)
    expect(screen.getByRole('heading', { level: 1, name: 'B社' })).toBeInTheDocument()
  })
})
