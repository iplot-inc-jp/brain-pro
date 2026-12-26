import { expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import { projectsApi } from '@/lib/api'
import { CrmInboxLink } from './inbox-link'

it('プロジェクトの会社の CRM受信箱へ案内する。会社が分かるまではリンクにしない', async () => {
  vi.spyOn(projectsApi, 'get').mockResolvedValue({ id: 'p1', organizationId: 'o1' })
  render(<CrmInboxLink projectId="p1" />)
  expect(screen.queryByRole('link')).not.toBeInTheDocument()
  expect(await screen.findByRole('link', { name: 'CRM受信箱を開く' })).toHaveAttribute('href', '/dashboard/companies/o1/crm-inbox')
})
