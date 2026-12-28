// Google のファイルを読み込めるように、共有（閲覧者として招待）するアカウント。
const API_URL = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:5021';

export type GoogleShareAccount = {
  kind: 'SERVICE_ACCOUNT' | 'CONNECTED_ACCOUNT';
  email: string;
};

export const SHARE_ACCOUNT_LABEL: Record<GoogleShareAccount['kind'], string> = {
  SERVICE_ACCOUNT: 'サービスアカウント',
  CONNECTED_ACCOUNT: 'このプロジェクトに接続した Google アカウント',
};

async function request<T>(path: string, fallback: string, init?: { method: string; body?: unknown }): Promise<T> {
  const token = typeof window !== 'undefined' ? localStorage.getItem('accessToken') : null;
  const res = await fetch(`${API_URL}/api/${path}`, {
    method: init?.method,
    headers: {
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(init?.body ? { 'Content-Type': 'application/json' } : {}),
    },
    body: init?.body ? JSON.stringify(init.body) : undefined,
  });
  if (!res.ok) {
    const message = (await res.json().catch(() => null))?.message;
    throw new Error((Array.isArray(message) ? message.join(' / ') : message) || fallback);
  }
  return (res.status === 204 ? undefined : await res.json()) as T;
}

export async function listGoogleShareAccounts(projectId: string): Promise<GoogleShareAccount[]> {
  const { accounts } = await request<{ accounts: GoogleShareAccount[] }>(
    `projects/${projectId}/google-share-accounts`,
    '招待するアカウントを取得できませんでした',
  );
  return accounts;
}

/** 会社に1つ登録する、招待用のアカウント（Google のサービスアカウント）。鍵は返らない。 */
export interface ServiceAccountState {
  account: { email: string; source: 'ORGANIZATION' | 'SYSTEM'; updatedAt: string | null } | null;
  canManage: boolean;
}

export const serviceAccountApi = {
  /** プロジェクトの会社の招待用アカウントを読む。 */
  async getForProject(projectId: string): Promise<ServiceAccountState & { organizationId: string }> {
    const { organizationId } = await request<{ organizationId: string }>(
      `projects/${projectId}`,
      'プロジェクトを取得できませんでした',
    );
    const state = await request<ServiceAccountState>(
      `organizations/${organizationId}/google-service-account`,
      '招待用アカウントを取得できませんでした',
    );
    return { ...state, organizationId };
  },
  save: (organizationId: string, keyJson: string) =>
    request<ServiceAccountState>(
      `organizations/${organizationId}/google-service-account`,
      '招待用アカウントを登録できませんでした',
      { method: 'PUT', body: { keyJson } },
    ),
  remove: (organizationId: string) =>
    request<void>(`organizations/${organizationId}/google-service-account`, '登録を解除できませんでした', {
      method: 'DELETE',
    }),
};

export type GoogleCheck =
  | { ok: true; name: string; mimeType: string; kind: string; via: GoogleShareAccount['kind'] }
  | { ok: false; reason: string; message: string };

export const checkGoogleUrl = (projectId: string, url: string) =>
  request<GoogleCheck>(`projects/${projectId}/google-check`, '確認できませんでした', { method: 'POST', body: { url } });

/** Google のファイルかフォルダの URL らしいか（つなぐ前の確認用）。 */
export const isGoogleUrl = (url: string) => /^https:\/\/(docs|drive|sheets|slides)\.google\.com\/\S+/i.test(url.trim());

/** どれか1つを招待すれば読める。迷わないように、招待する1件を選んで返す（残りは候補として見せる）。 */
export function recommendShareAccount(accounts: GoogleShareAccount[]): GoogleShareAccount | null {
  return accounts.find((account) => account.kind === 'SERVICE_ACCOUNT') ?? accounts[0] ?? null;
}
