import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  applyChanges, changesBack, changesTo, crmInboxApi, describeItems, followed, fullReceiverUrl, runToEnd, shortDate,
  type CrmAssignResult, type CrmInboxRow, type CrmItem,
} from './crm-inbox'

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

const [A, B] = [{ id: 'p1', name: '発注の見直し' }, { id: 'p2', name: '在庫の見直し' }]
const deal = (externalId: string, project: typeof A | null = null) => ({ id: `d${externalId}`, externalId, name: '新SFA', project })
const thread = (id: string, over: Partial<CrmInboxRow> = {}): CrmItem => ({
  kind: 'thread', id,
  row: {
    id, companyId: 'c1', kind: 'CHAT', platform: 'slack', title: `部屋${id}`, lastAt: '2026-12-26T00:00:00.000Z', count: 1, deals: [], dealNames: [],
    state: 'UNASSIGNED', project: null, via: null, attention: null, unfinished: false, removedInProject: false, ...over,
  },
})
const customer: CrmItem = { kind: 'customer', id: 'c1', name: '架空商事', project: B }
const sfa: CrmItem = { kind: 'deal', ...deal('345') }

describe('プロジェクトへ入れる・元に戻す', () => {
  it('お客様・案件は1つずつ、部屋と会議はまとめて（200件ずつ）決める', () => {
    expect(changesTo([thread('t1'), sfa, thread('t2'), customer], 'p1')).toEqual([
      { kind: 'customer', id: 'c1', projectId: 'p1' },
      { kind: 'deal', id: 'd345', projectId: 'p1' },
      { kind: 'threads', ids: ['t1', 't2'], projectId: 'p1' },
    ])
    const many = changesTo(Array.from({ length: 401 }, (_, i) => thread(`t${i}`)), null)
    expect(many.map((change) => 'ids' in change && change.ids.length)).toEqual([200, 200, 1])
  })

  it('元に戻すときは、前に選んでいたもの・従っていたもの・確かめ待ち・取り込まない、のそれぞれに戻す', () => {
    const items = [
      thread('hand', { via: 'HAND', project: A }), thread('follow', { via: 'DEAL', project: B }), thread('none'),
      thread('moved', { attention: 'DEAL_CHANGED' }), thread('split', { attention: 'DEALS_DISAGREE' }), thread('off', { state: 'IGNORED' }), customer, sfa,
    ]
    expect(changesBack(items)).toEqual([
      { kind: 'threads', ids: ['hand'], projectId: 'p1' },
      { kind: 'threads', ids: ['follow', 'none', 'split'], projectId: null },
      { kind: 'threads', ids: ['moved'], projectId: null, attention: 'DEAL_CHANGED' },
      { kind: 'ignore', ids: ['off'], ignored: true },
      { kind: 'deal', id: 'd345', projectId: null },
      { kind: 'customer', id: 'c1', projectId: 'p2' },
    ])
  })

  it('順に送り、移った件数と、元に残した会議をまとめる', async () => {
    const calls: unknown[] = []
    const answer = (name: string, result: CrmAssignResult) => async (...args: unknown[]) => (calls.push([name, ...args.slice(1)]), result)
    vi.spyOn(crmInboxApi, 'setDeal').mockImplementation(answer('deal', settled({ changed: 3, kept: [keptOf('a')] })))
    vi.spyOn(crmInboxApi, 'assign').mockImplementation(answer('threads', settled({ changed: 1, unfinished: 1 })))
    vi.spyOn(crmInboxApi, 'resume').mockResolvedValue(settled({ kept: [keptOf('b')] }))
    const result = await applyChanges('o1', [{ kind: 'deal', id: 'd', projectId: 'p1' }, { kind: 'threads', ids: ['t'], projectId: null, attention: 'DEAL_CHANGED' }])
    expect(calls).toEqual([['deal', 'd', 'p1'], ['threads', ['t'], null, 'DEAL_CHANGED']])
    expect(result).toMatchObject({ changed: 4, unfinished: 0, kept: [{ threadId: 'a' }, { threadId: 'b' }] })
  })

  it('何を動かしたかを短く言う', () => {
    expect(describeItems([thread('1')])).toBe('「部屋1」')
    expect(describeItems([sfa])).toBe('案件「新SFA」#345')
    expect(describeItems([customer])).toBe('お客様「架空商事」')
    expect(describeItems([sfa, thread('1'), thread('2')])).toBe('案件1つ・部屋や会議2件')
  })
})

it('個別に選ばないときに、何に従うかが分かる', () => {
  const row = (deals: ReturnType<typeof deal>[]) => ({ deals })
  expect(followed(row([deal('1', A), deal('2')]), B)).toEqual({ via: 'DEAL', project: A })
  expect(followed(row([deal('1', A), deal('2', A)]), null)).toEqual({ via: 'DEAL', project: A })
  expect(followed(row([deal('1')]), B)).toEqual({ via: 'CUSTOMER', project: B })
  expect(followed(row([deal('1', A), deal('2', B)]), A)).toBeNull()
  expect(followed(row([]), null)).toBeNull()
})
