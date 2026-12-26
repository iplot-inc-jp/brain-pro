import { afterEach, describe, expect, it, vi } from 'vitest'
import { crmInboxApi, fullReceiverUrl, runToEnd, shortDate, type CrmAssignResult } from './crm-inbox'

const settled = (over: Partial<CrmAssignResult> = {}): CrmAssignResult => ({ projectId: 'p1', changed: 1, unfinished: 0, failed: 0, kept: [], ...over })
const keptOf = (threadId: string) => ({ threadId, title: threadId, project: { id: 'p', name: 'P' }, reasons: ['edited' as const] })

afterEach(() => vi.restoreAllMocks())

describe('runToEnd', () => {
  it('写し終わるまで続きを呼び、元に残した会議をまとめる', async () => {
    const resume = vi.spyOn(crmInboxApi, 'resume')
      .mockResolvedValueOnce(settled({ unfinished: 1, kept: [keptOf('b')] }))
      .mockResolvedValueOnce(settled())
    const left: number[] = []
    const result = await runToEnd('o1', Promise.resolve(settled({ changed: 3, unfinished: 2, kept: [keptOf('a')] })), (n) => left.push(n))
    expect(result).toMatchObject({ changed: 3, unfinished: 0, kept: [{ threadId: 'a' }, { threadId: 'b' }] })
    expect(resume).toHaveBeenCalledTimes(2)
    expect(left).toEqual([2, 1])
  })

  it('続きを呼んでも減らなければ止める', async () => {
    const resume = vi.spyOn(crmInboxApi, 'resume').mockResolvedValue(settled({ unfinished: 1, failed: 1 }))
    expect(await runToEnd('o1', Promise.resolve(settled({ unfinished: 1 })))).toMatchObject({ unfinished: 1, failed: 1 })
    expect(resume).toHaveBeenCalledTimes(1)
  })
})

it('サーバーの公開 URL が決まっていないときは、いまの API の URL を補う', () => {
  expect(fullReceiverUrl('/api/webhooks/crm/t')).toMatch(/^https?:\/\/[^/]+\/api\/webhooks\/crm\/t$/)
  expect(fullReceiverUrl('https://brain.example.com/api/webhooks/crm/t')).toBe('https://brain.example.com/api/webhooks/crm/t')
})

it('日時は、今年なら年を省く', () => {
  const now = new Date(2026, 11, 27)
  expect(shortDate(new Date(2026, 11, 5, 9, 3).toISOString(), now)).toBe('12/5 9:03')
  expect(shortDate(new Date(2025, 0, 5, 19, 30).toISOString(), now)).toBe('2025/1/5 19:30')
})
