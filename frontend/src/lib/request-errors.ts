/**
 * サーバーとの通信の失敗を、「何が起きたか」と「次にすること」が分かる日本語にする。
 *
 * API の呼び出しは画面ごとに直接 fetch しているため、1か所で効くよう window.fetch を包む（session.ts と同じ理由）。
 * 読み込み（GET）が途中で切れたときは、自動でやり直す。保存や追加は、二重に入るおそれがあるのでやり直さない。
 */

const API = `${process.env.NEXT_PUBLIC_API_URL || 'http://localhost:5021'}/api`

/** 読み込みをやり直すまでの待ち時間（ミリ秒）。 */
const RETRY_AFTER = [500, 1500]
/** これより長くかかって切れたものは、やり直しても同じ結果になりやすい。 */
const RETRY_WITHIN_SECONDS = 20
const PROBE_TIMEOUT = 4000
/** サーバー（Vercel）が受け取れる大きさと、1回の処理を打ち切るまでの時間。 */
const MAX_BODY_BYTES = 4.5 * 1000 * 1000
const MAX_SECONDS = 295
const KEEP = 20

/** 「くわしく」に出す1件。鍵になりうる長い文字列と検索の言葉は入れない。 */
export interface RequestFailure {
  id: number
  at: string
  method: string
  path: string
  /** サーバーの返事。返事が無かったら null */
  status: number | null
  seconds: number
  tries: number
  message: string
  /** ブラウザかサーバーの元の言葉 */
  raw: string
}

let failures: RequestFailure[] = []
let nextId = 1
const listeners = new Set<() => void>()
const publish = (next: RequestFailure[]) => {
  failures = next
  listeners.forEach((listener) => listener())
}
/** 新しい順。 */
export const requestFailures = (): RequestFailure[] => failures
export const clearRequestFailures = () => publish([])
export const onRequestFailures = (listener: () => void) => {
  listeners.add(listener)
  return () => void listeners.delete(listener)
}

const isJapanese = (text: string) => /[ぁ-んァ-ヶ一-龠]/.test(text)
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
const isWrite = (method: string) => method !== 'GET' && method !== 'HEAD'

/** 検索の言葉を落とし、ID は頭だけ、トークンらしい長い文字列は「…」にする。 */
function safePath(url: string): string {
  return url
    .slice(API.length)
    .replace(/[?#].*$/, '')
    .split('/')
    .map((part) => (/^[0-9a-f]{8}-[0-9a-f-]{27}$/i.test(part) ? `${part.slice(0, 8)}…` : part.length > 24 && !/^[a-z-]+$/.test(part) ? '…' : part))
    .join('/')
}

function sizeOf(body: BodyInit | null | undefined): number {
  if (typeof body === 'string') return new Blob([body]).size
  if (body instanceof Blob) return body.size
  if (body instanceof FormData) {
    let total = 0
    body.forEach((value) => (total += typeof value === 'string' ? value.length : value.size))
    return total
  }
  return 0
}

function explainStatus(status: number, raw: string): string {
  if (status === 400 || status === 422) return `入力の内容をサーバーが受け付けませんでした${raw ? `（${raw}）` : ''}。`
  if (status === 401) return 'ログインの有効期限が切れています。ログインし直してください。'
  if (status === 403) return 'この操作をする権限がありません。会社かプロジェクトの管理者に確認してください。'
  if (status === 404) return '対象が見つかりません。消されたか、移されたかもしれません。画面を読み込み直してください。'
  if (status === 409) return 'ほかの変更と重なりました。画面を読み込み直してから、もう一度お試しください。'
  if (status === 413) return '送ったものが大きすぎて、サーバーが受け取れませんでした。小さく分けてお試しください。'
  if (status === 429) return '短い時間にたくさん送ったため、止められました。1分ほど待ってから、もう一度お試しください。'
  if (status === 504) return 'サーバーの処理が時間内に終わりませんでした（504）。対象を減らすか、少し待ってからお試しください。'
  if (status === 502 || status === 503) return `サーバーが混み合っているか、入れ替え中です（${status}）。少し待ってから、もう一度お試しください。`
  if (status >= 500) return `サーバーの中でエラーが起きました（${status}）。もう一度試しても同じなら、「くわしく」の内容を管理者に送ってください。`
  return `サーバーがエラーを返しました（${status}）。`
}

function explainLost(lost: { write: boolean; online: boolean; reachable: boolean; seconds: number; bytes: number; tries: number }): string {
  if (!lost.online) return 'インターネットにつながっていません。つながってから、もう一度お試しください。'
  if (!lost.reachable) return 'Brain Pro のサーバーにつながりません。Wi-Fi、VPN、社内ネットワークの制限を確かめてください。'
  if (lost.bytes > MAX_BODY_BYTES) return '送ったものが大きすぎて、サーバーが受け取れませんでした（約4.5MBまで）。小さく分けてお試しください。'
  if (lost.seconds >= MAX_SECONDS) return '5分たっても終わらなかったため、サーバーが処理を打ち切りました。対象を減らしてお試しください。'
  const cut = 'サーバーとの通信が途中で切れました。サーバーは動いています。'
  if (lost.write) return `${cut}届いたかどうか分からないので、画面を読み込み直して、反映されているか確かめてください。`
  return `${cut}${lost.tries > 1 ? `自動で${lost.tries}回試しましたが、つながりませんでした。` : ''}回線が不安定なときに起きます。少し待って、もう一度お試しください。`
}

/** サーバーまで届くかだけを確かめる（中身は読まない）。 */
async function isReachable(send: typeof fetch): Promise<boolean> {
  const stop = new AbortController()
  const timer = setTimeout(() => stop.abort(), PROBE_TIMEOUT)
  try {
    await send(API, { mode: 'no-cors', cache: 'no-store', signal: stop.signal })
    return true
  } catch {
    return false
  } finally {
    clearTimeout(timer)
  }
}

/** エラーの本文の英語を言い換える。日本語の説明が付いていれば、そのまま返す。 */
async function translate(res: Response): Promise<{ res: Response; message: string; raw: string } | null> {
  const text = await res.clone().text().catch(() => '')
  let body: Record<string, unknown> = {}
  try {
    const parsed: unknown = JSON.parse(text)
    if (parsed && typeof parsed === 'object') body = parsed as Record<string, unknown>
  } catch {
    // JSON でない（入れ替え中の HTML など）。中身は出さない
  }
  const raw = [body.message].flat().filter((part): part is string => typeof part === 'string').join(' / ')
  if (isJapanese(raw)) return null
  const message = explainStatus(res.status, raw)
  const next = new Response(JSON.stringify({ ...body, statusCode: res.status, message, explained: true }), {
    status: res.status,
    statusText: res.statusText,
    headers: { 'Content-Type': 'application/json' },
  })
  return { res: next, message, raw: raw || res.statusText }
}

/** window.fetch を包む。返り値の関数で元に戻す。 */
export function installRequestErrors(): () => void {
  const original = window.fetch
  const send: typeof fetch = (...args) => original.apply(window, args)

  window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
    const request = typeof input === 'object' && 'method' in input ? input : null
    // ログインの失敗（パスワード違い）は、ログイン画面が伝える
    if (!url.startsWith(`${API}/`)) return send(input, init)
    const signingIn = url.startsWith(`${API}/auth/`) && !url.startsWith(`${API}/auth/me`)

    const method = (init?.method ?? request?.method ?? 'GET').toUpperCase()
    const signal = init?.signal ?? request?.signal
    const started = Date.now()
    const record = (status: number | null, tries: number, message: string, raw: string) => publish([{
      id: nextId++, at: new Date(started).toISOString(), method, path: safePath(url), status, seconds: Math.round((Date.now() - started) / 100) / 10, tries, message, raw,
    }, ...failures].slice(0, KEEP))

    for (let tries = 1; ; tries += 1) {
      const canRetry = () => !isWrite(method) && tries <= RETRY_AFTER.length && !signal?.aborted
        && navigator.onLine && (Date.now() - started) / 1000 < RETRY_WITHIN_SECONDS
      try {
        const res = await send(input, init)
        if (res.ok || res.status < 400) return res
        if ((res.status === 502 || res.status === 503) && canRetry()) {
          await wait(RETRY_AFTER[tries - 1])
          continue
        }
        if (signingIn && res.status < 500) return res
        const translated = await translate(res)
        if (!translated) return res
        if (res.status >= 500) record(res.status, tries, translated.message, translated.raw)
        return translated.res
      } catch (error) {
        if (signal?.aborted || (error instanceof Error && error.name === 'AbortError')) throw error
        if (canRetry()) {
          await wait(RETRY_AFTER[tries - 1])
          continue
        }
        const seconds = (Date.now() - started) / 1000
        const online = navigator.onLine
        const message = explainLost({
          write: isWrite(method), online, reachable: online && (await isReachable(send)), seconds, bytes: sizeOf(init?.body), tries,
        })
        record(null, tries, message, error instanceof Error ? error.message : String(error))
        throw new Error(message)
      }
    }
  }
  return () => {
    window.fetch = original
  }
}
