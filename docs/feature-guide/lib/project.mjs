import { API } from './common.mjs'

const NAME = process.env.GUIDE_PROJECT ?? '発注業務DX'

/** 画面と同じ API を呼ぶ。get(path) で読み、post(path, body) などで見本データを足す。 */
function client(token) {
  const call = (method) => async (path, body) => {
    const response = await fetch(`${API}/api${path}`, {
      method, headers: { Authorization: `Bearer ${token}`, ...(body && { 'Content-Type': 'application/json' }) }, body: body && JSON.stringify(body),
    })
    const text = await response.text()
    if (!response.ok) throw new Error(`${method} ${path} → ${response.status} ${text.slice(0, 200)}`)
    return text ? JSON.parse(text) : null
  }
  /** ファイルを添える。data は Buffer（大きさだけ見せたいときは Buffer.alloc(大きさ)）。 */
  const attach = async (path, { filename, mimeType, data }) => {
    const body = new FormData()
    body.append('file', new File([data], filename, { type: mimeType }))
    const response = await fetch(`${API}/api${path}`, { method: 'POST', headers: { Authorization: `Bearer ${token}` }, body })
    if (!response.ok) throw new Error(`POST ${path} → ${response.status} ${(await response.text()).slice(0, 200)}`)
    return response.json()
  }
  return { get: call('GET'), post: call('POST'), put: call('PUT'), patch: call('PATCH'), attach }
}

/** 撮影に使う案件のID。 */
export async function project({ token }) {
  const { get } = client(token)
  for (const organization of await get('/organizations')) {
    const found = (await get(`/organizations/${organization.id}/projects`)).find((item) => item.name === NAME)
    if (found) return found.id
  }
  throw new Error(`案件「${NAME}」がありません`)
}

/** 台本から使う案件のURLとID（base・ASIS/TOBEフロー・課題ツリー）と、API（get・post・put・patch・attach）。 */
export async function context(stage) {
  const api = client(stage.token)
  const { get } = api
  const id = await project(stage)
  const flows = await get(`/business-flows/project/${id}`)
  const trees = await get(`/projects/${id}/issue-trees`)
  return {
    ...api,
    id,
    base: `/dashboard/projects/${id}`,
    asis: flows.find((flow) => flow.kind === 'ASIS')?.id,
    tobe: flows.find((flow) => flow.kind === 'TOBE')?.id,
    tree: (trees.trees ?? trees)[0]?.id,
  }
}
