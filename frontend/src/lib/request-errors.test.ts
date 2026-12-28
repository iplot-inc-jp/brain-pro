import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { clearRequestFailures, installRequestErrors, requestFailures } from './request-errors'
import { responseMessage } from './response-message'

const API = 'http://localhost:5021/api'
const lost = () => Promise.reject(new TypeError('Failed to fetch'))
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

/** 本来の通信の代わり。届くか確かめる通信（no-cors）は reachable で答える。 */
let reachable: boolean
let server: ReturnType<typeof vi.fn>
let restore: () => void
beforeEach(() => {
  vi.useFakeTimers()
  reachable = true
  server = vi.fn()
  vi.stubGlobal('fetch', vi.fn((input: string, init?: RequestInit) =>
    init?.mode === 'no-cors' ? (reachable ? Promise.resolve(new Response()) : lost()) : server(input, init)))
  clearRequestFailures()
  restore = installRequestErrors()
})
afterEach(() => {
  restore()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  vi.useRealTimers()
})

/** 待ち時間を進めながら、結果か失敗の文を取る。 */
async function outcome(path: string, init?: RequestInit): Promise<Response | Error> {
  const result = fetch(path.startsWith('http') ? path : `${API}${path}`, init).catch((error: Error) => error)
  await vi.runAllTimersAsync()
  return result
}
const failure = async (path: string, init?: RequestInit) => ((await outcome(path, init)) as Error).message
const messageIn = async (path: string, init?: RequestInit) => (await ((await outcome(path, init)) as Response).json()).message

describe('通信が切れたとき', () => {
  it('読み込みは自動でやり直し、つながれば何も知らせない', async () => {
    server.mockImplementationOnce(lost).mockImplementation(async () => json(200, { ok: true }))
    expect(((await outcome('/projects')) as Response).status).toBe(200)
    expect(server).toHaveBeenCalledTimes(2)
    expect(requestFailures()).toEqual([])
  })

  it('やり直してもだめなら、英語の「Failed to fetch」ではなく、起きたことと次にすることを伝える', async () => {
    server.mockImplementation(lost)
    const message = await failure('/projects')
    expect(message).toMatch(/途中で切断されました/)
    expect(message).toMatch(/サーバーは稼働しています/)
    expect(message).toMatch(/3回/)
    expect(message).not.toMatch(/Failed/)
    expect(server).toHaveBeenCalledTimes(3)
  })

  it('保存や追加は勝手にやり直さず、届いたかどうか分からないことを伝える', async () => {
    server.mockImplementation(lost)
    const message = await failure('/projects', { method: 'POST', body: '{}' })
    expect(message).toMatch(/反映されているか/)
    expect(server).toHaveBeenCalledTimes(1)
  })

  it('インターネットにつながっていないとき、サーバーに届かないときは、そう伝える', async () => {
    server.mockImplementation(lost)
    reachable = false
    expect(await failure('/projects')).toMatch(/サーバーに接続できません/)
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
    expect(await failure('/projects')).toMatch(/インターネットに接続されていません/)
  })

  it('大きすぎるもの、5分で打ち切られたものは、その理由を伝える', async () => {
    server.mockImplementation(lost)
    expect(await failure('/tasks/import', { method: 'POST', body: 'あ'.repeat(2_000_000) })).toMatch(/大きすぎ/)
    server.mockImplementation(() => new Promise((_, reject) => setTimeout(() => reject(new TypeError('Failed to fetch')), 299_000)))
    expect(await failure('/ai/run', { method: 'POST', body: '{}' })).toMatch(/5分/)
  })

  it('画面の側で取りやめたものは、失敗として扱わない', async () => {
    const stop = new AbortController()
    server.mockImplementation(async () => {
      stop.abort()
      throw new DOMException('aborted', 'AbortError')
    })
    const error = (await outcome('/projects', { signal: stop.signal })) as Error
    expect(error.name).toBe('AbortError')
    expect(server).toHaveBeenCalledTimes(1)
    expect(requestFailures()).toEqual([])
  })
})

describe('サーバーがエラーを返したとき', () => {
  it('日本語の説明が付いていれば、そのまま渡す', async () => {
    server.mockImplementation(async () => json(409, { message: '同じ名前があります' }))
    expect(await messageIn('/projects')).toBe('同じ名前があります')
    expect(requestFailures()).toEqual([])
  })

  it.each([
    [403, 'Forbidden resource', /権限がありません/],
    [404, 'Cannot GET /api/x', /見つかりません/],
    [413, 'request entity too large', /大きすぎ/],
    [429, 'Too Many Requests', /待って/],
    [500, 'Internal server error', /サーバー内でエラー.*500/],
    [504, 'Gateway Timeout', /時間内に完了しません.*504/],
  ])('%i の英語は、理由とネクストアクションに言い換える', async (status, message, expected) => {
    server.mockImplementation(async () => json(status, { message }))
    expect(await messageIn('/projects', { method: 'POST' })).toMatch(expected)
  })

  it('入力の誤りは、サーバーの言葉も添える。JSON でない応答も言い換える', async () => {
    server.mockImplementation(async () => json(400, { message: ['name should not be empty'] }))
    expect(await messageIn('/projects', { method: 'POST' })).toMatch(/受け付けませんでした.*name should not be empty/)
    server.mockImplementation(async () => new Response('<html>Bad Gateway</html>', { status: 502 }))
    expect(await messageIn('/projects', { method: 'POST' })).toMatch(/502/)
  })

  it('混み合っているだけの読み込みは、自動でやり直す', async () => {
    server.mockImplementationOnce(async () => new Response('', { status: 503 })).mockImplementation(async () => json(200, []))
    expect(((await outcome('/projects')) as Response).status).toBe(200)
  })

  it('画面が用意した文があれば、その後ろに理由を添える', async () => {
    server.mockImplementation(async () => json(500, { message: 'Internal server error' }))
    const res = (await outcome('/projects', { method: 'POST' })) as Response
    expect(await responseMessage(res, '保存できませんでした')).toMatch(/^保存できませんでした。サーバー内でエラー/)
  })

  it('ログインの「パスワード違い」と、他のサイトへの通信には手を加えない', async () => {
    server.mockImplementation(async () => json(401, { message: 'Invalid credentials' }))
    expect(await messageIn('/auth/login', { method: 'POST' })).toBe('Invalid credentials')
    expect(await messageIn('https://example.com/x')).toBe('Invalid credentials')
    expect(await messageIn('/projects')).toMatch(/ログイン/)
  })
})

describe('くわしい内容', () => {
  it('いつ・何を・どこへ・何が返ったかを残し、鍵になりうる長い文字列と検索の言葉は残さない', async () => {
    server.mockImplementation(async () => json(500, { message: 'Internal server error' }))
    await outcome('/public/share/abcdefghijklmnopqrstuvwxyz0123?q=himitsu', { method: 'PATCH' })
    server.mockImplementation(lost)
    await outcome('/projects/p1')
    const [last, first] = requestFailures()
    expect(last).toMatchObject({ method: 'GET', path: '/projects/p1', status: null, tries: 3, raw: 'Failed to fetch' })
    expect(first).toMatchObject({ method: 'PATCH', path: '/public/share/…', status: 500, tries: 1, raw: 'Internal server error' })
    expect(JSON.stringify(first)).not.toContain('himitsu')
  })
})
