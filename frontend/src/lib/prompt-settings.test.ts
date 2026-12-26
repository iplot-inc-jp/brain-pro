import { beforeEach, describe, expect, it, vi } from 'vitest'
import { promptApi } from './prompt-settings'

describe('prompt settings API', () => {
  const fetchMock = vi.fn()
  const sent = () => {
    const [url, init] = fetchMock.mock.calls[0]
    return [init?.method ?? 'GET', new URL(url).pathname + new URL(url).search, init?.body && JSON.parse(init.body)]
  }

  beforeEach(() => {
    fetchMock.mockReset()
    vi.stubGlobal('fetch', fetchMock)
    vi.stubGlobal('localStorage', { getItem: () => 'token' })
    fetchMock.mockResolvedValue({ ok: true, json: async () => ({}) })
  })

  it('一覧は認証つきで取り、使用量は頼んだときだけ数えてもらう', async () => {
    await promptApi({ projectId: 'p1' }).list()
    expect(sent()).toEqual(['GET', '/api/projects/p1/prompts', undefined])
    expect(fetchMock.mock.calls[0][1].headers.Authorization).toBe('Bearer token')
    fetchMock.mockClear()
    await promptApi({ projectId: 'p1' }).list(true)
    expect(sent()).toEqual(['GET', '/api/projects/p1/prompts?usage=1', undefined])
  })

  it('会社の標準も、同じ形で読み書きする', async () => {
    const api = promptApi({ organizationId: 'o1' })
    await api.get('rag')
    expect(sent()).toEqual(['GET', '/api/organizations/o1/prompts/rag', undefined])
    fetchMock.mockClear()
    await api.update('rag', { model: 'claude-haiku-5-5', note: '速さを優先' })
    expect(sent()).toEqual(['PUT', '/api/organizations/o1/prompts/rag', { model: 'claude-haiku-5-5', note: '速さを優先' }])
    fetchMock.mockClear()
    await api.reset('rag')
    expect(sent()).toEqual(['POST', '/api/organizations/o1/prompts/rag/reset', undefined])
  })

  it('断られたら、サーバーの理由を伝える', async () => {
    fetchMock.mockResolvedValue({ ok: false, json: async () => ({ message: ['理由1', '理由2'] }) })
    await expect(promptApi({ projectId: 'p1' }).get('rag')).rejects.toThrow('理由1 / 理由2')
  })
})
