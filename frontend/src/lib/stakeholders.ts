// ステークホルダーマネジメント（REAL tables）用の型・APIヘルパー。
//
// 旧来の RecordSheet（projectId × templateKey, {rows}）ではなく、
// 専用テーブル Stakeholder / Meeting / Role を直接 CRUD する。
// 既存の他ページと同じく API_URL + /api への raw fetch（localStorage の accessToken）を使う。

export const API_URL =
  process.env.NEXT_PUBLIC_API_URL || 'http://localhost:5021';

function getHeaders(): Record<string, string> {
  const token =
    typeof window !== 'undefined' ? localStorage.getItem('accessToken') : null;
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (token) headers['Authorization'] = `Bearer ${token}`;
  return headers;
}

// ---------------------------------------------------------------------------
// 型
// ---------------------------------------------------------------------------

/** ステークホルダー（Stakeholder テーブル） */
export interface Stakeholder {
  id: string;
  projectId: string;
  name: string;
  affiliation: string | null;
  role: string | null;
  interest: string | null;
  concern: string | null;
  influence: string | null;
  support: string | null;
  engagement: string | null;
  reportFrequency: string | null;
  contactMethod: string | null;
  owner: string | null;
  reportLine: string | null;
  asisHearing: string | null;
  tobeSparring: string | null;
  note: string | null;
  /**
   * 内部/外部区分（INTERNAL=内部(自社) / EXTERNAL=外部(お客様・パートナー)）。
   * バックエンド（StakeholderOutput）は常に返すが、既存テスト・既存呼び出しの
   * 後方互換のためフロント型では任意にしている。
   */
  side?: string | null;
  order: number;
  createdAt?: string;
  updatedAt?: string;
}

/** 作成・更新で送る入力（name 以外は任意） */
export type StakeholderInput = Partial<
  Omit<Stakeholder, 'id' | 'projectId' | 'createdAt' | 'updatedAt'>
> & { name: string };

/** 内部/外部区分。 */
export type Side = 'INTERNAL' | 'EXTERNAL';

export const SIDES: Side[] = ['EXTERNAL', 'INTERNAL'];

/** 生値を INTERNAL / EXTERNAL に正規化する（未設定・不明は INTERNAL 扱い）。 */
export function normalizeSide(raw: string | null | undefined): Side {
  return raw === 'EXTERNAL' ? 'EXTERNAL' : 'INTERNAL';
}

/** 側バッジ表示（内部=emerald / 外部=blue）。 */
export const sideMeta: Record<Side, { label: string; short: string; badge: string; chip: string }> = {
  INTERNAL: {
    label: '内部（自社）',
    short: '内部',
    badge: 'border-emerald-200 bg-emerald-50 text-emerald-700',
    chip: 'border-emerald-200 bg-emerald-50 text-emerald-800 hover:bg-emerald-100',
  },
  EXTERNAL: {
    label: '外部（顧客）',
    short: '外部',
    badge: 'border-blue-200 bg-blue-50 text-blue-700',
    chip: 'border-blue-200 bg-blue-50 text-blue-800 hover:bg-blue-100',
  },
};

// ---------------------------------------------------------------------------
// 担当領域（ステークホルダー × SubProject の RACI）
// ---------------------------------------------------------------------------

/** RACI 区分（PMBOK の責任分担マトリクス）。 */
export type Raci = 'R' | 'A' | 'C' | 'I';

export const RACI_VALUES: Raci[] = ['R', 'A', 'C', 'I'];

/** RACI バッジ表示。A（説明責任）は1人が原則なので強調色。 */
export const raciMeta: Record<Raci, { label: string; chip: string }> = {
  R: { label: '実行', chip: 'border-blue-200 bg-blue-50 text-blue-700' },
  A: { label: '説明責任', chip: 'border-amber-300 bg-amber-50 text-amber-800' },
  C: { label: '相談', chip: 'border-violet-200 bg-violet-50 text-violet-700' },
  I: { label: '報告', chip: 'border-gray-200 bg-gray-50 text-gray-600' },
};

/** 生値が RACI のいずれかならその値、それ以外（未割当等）は null。純粋関数。 */
export function pickRaci(raw: string | null | undefined): Raci | null {
  return raw === 'R' || raw === 'A' || raw === 'C' || raw === 'I' ? raw : null;
}

/** セルクリックで R→A→C→I→なし(null)→R… と循環させる。純粋関数（テスト可能）。 */
export function cycleRaci(current: string | null | undefined): Raci | null {
  const cur = pickRaci(current);
  if (cur == null) return 'R';
  const idx = RACI_VALUES.indexOf(cur);
  return idx >= RACI_VALUES.length - 1 ? null : RACI_VALUES[idx + 1];
}

/** ステークホルダー × 領域（SubProject）の RACI 割当1件。 */
export interface DomainAssignment {
  stakeholderId: string;
  subProjectId: string;
  raci: string | null;
}

/** setDomainAssignments で送る1件（raci は R/A/C/I のみ）。 */
export interface DomainAssignmentItem {
  subProjectId: string;
  raci: Raci;
}

/**
 * 親子（parentId 自己参照）でツリー化し、親→その子 の順に並べ替える。
 * ルートは parentId==null、または親が一覧に存在しないもの（孤児はルート扱い）。
 * 兄弟間は元の並びを保つ。循環は訪問済みセットで防ぎ、取りこぼしは末尾に救済。
 * 領域（SubProject）の入れ子表示用。純粋関数（テスト可能）。
 */
export function orderDomainTree<T extends { id: string; parentId: string | null }>(
  rows: T[],
): { row: T; depth: number }[] {
  const byId = new Map<string, T>(rows.map((r) => [r.id, r]));
  const childrenOf = new Map<string, T[]>();
  const roots: T[] = [];

  for (const r of rows) {
    const isRoot = r.parentId == null || !byId.has(r.parentId);
    if (isRoot) {
      roots.push(r);
    } else {
      const list = childrenOf.get(r.parentId!) ?? [];
      list.push(r);
      childrenOf.set(r.parentId!, list);
    }
  }

  const ordered: { row: T; depth: number }[] = [];
  const visited = new Set<string>();
  const walk = (node: T, depth: number) => {
    if (visited.has(node.id)) return; // 循環防止
    visited.add(node.id);
    ordered.push({ row: node, depth });
    for (const child of childrenOf.get(node.id) ?? []) walk(child, depth + 1);
  };
  for (const root of roots) walk(root, 0);
  // 循環の輪に含まれて未訪問のものは末尾に救済
  for (const r of rows) if (!visited.has(r.id)) ordered.push({ row: r, depth: 0 });

  return ordered;
}

/** 会議体（Meeting テーブル） */
export interface Meeting {
  id: string;
  projectId: string;
  name: string;
  purpose: string | null;
  frequency: string | null;
  dayTime: string | null;
  requiredAttendees: string | null;
  optionalAttendees: string | null;
  agendaTemplate: string | null;
  preMaterials: string | null;
  minutesOwner: string | null;
  decisionMaker: string | null;
  /** 形式（対面 / オンライン / ハイブリッド、自由文字列） */
  format: string | null;
  /** 所要時間（分） */
  durationMinutes: number | null;
  /** 場所 or 会議URL */
  locationUrl: string | null;
  /** 主催/ファシリテーター（Stakeholder の FK） */
  ownerStakeholderId: string | null;
  /** ステータス（ACTIVE=開催中 / SUSPENDED=休止） */
  status: string | null;
  /** この会議のゴール/アウトプット */
  goal: string | null;
  note: string | null;
  order: number;
  stakeholderIds: string[];
  /**
   * 対象領域（SubProject の ID 配列）。
   * バックエンド（MeetingOutput）は常に返すが、既存テスト・既存呼び出しの
   * 後方互換のためフロント型では任意にしている。
   */
  subProjectIds?: string[];
  createdAt?: string;
  updatedAt?: string;
}

/** 作成・更新で送る入力（name 以外は任意） */
export type MeetingInput = Partial<
  Omit<
    Meeting,
    | 'id'
    | 'projectId'
    | 'stakeholderIds'
    | 'subProjectIds'
    | 'createdAt'
    | 'updatedAt'
  >
> & { name: string };

/** ロール（Role テーブル）。責務・決裁範囲・KPI・領域（SubProject）を含む。 */
export interface Role {
  id: string;
  projectId: string;
  name: string;
  type: string;
  description: string | null;
  color: string | null;
  order?: number;
  laneHeight?: number;
  responsibility?: string | null;
  decisionScope?: string | null;
  kpi?: string | null;
  /** 領域（SubProject の FK。未割当は null）。 */
  subProjectId?: string | null;
  createdAt?: string;
  updatedAt?: string;
}

/**
 * 役割一覧を読み込み直したときの表示。saved（前回読み込んだ値）から変えた
 * 「役割と責任」の入力は、保存ボタンを押すまで残す。
 */
export function rebaseRoleDrafts(drafts: Role[], saved: Role[], next: Role[]): Role[] {
  return next.map((role) => {
    const draft = drafts.find((r) => r.id === role.id);
    const prev = saved.find((r) => r.id === role.id);
    if (!draft || !prev) return role;
    const merged = { ...role };
    for (const key of ['responsibility', 'decisionScope', 'kpi'] as const) {
      if ((draft[key] ?? '') !== (prev[key] ?? '')) merged[key] = draft[key];
    }
    return merged;
  });
}

/** 報告・連絡カレンダー（ReportCalendar テーブル） */
export interface ReportCalendar {
  id: string;
  projectId: string;
  /** 報告対象（誰に）。Stakeholder の FK。 */
  stakeholderId: string | null;
  /** 報告対象のフリーテキスト fallback（stakeholderId が無いとき） */
  reportTo: string | null;
  /** 関連会議。Meeting の FK。 */
  meetingId: string | null;
  reportContent: string | null;
  frequency: string | null;
  dayTime: string | null;
  format: string | null;
  medium: string | null;
  drafter: string | null;
  approver: string | null;
  templateRef: string | null;
  note: string | null;
  order: number;
  createdAt?: string;
  updatedAt?: string;
}

/** 作成・更新で送る入力（全項目任意） */
export type ReportCalendarInput = Partial<
  Omit<ReportCalendar, 'id' | 'projectId' | 'createdAt' | 'updatedAt'>
>;

/** 関心ごとマトリクス行（InterestMatrixRow テーブル、フェーズ×視点） */
export interface InterestMatrixRow {
  id: string;
  projectId: string;
  /** フェーズ */
  phase: string | null;
  /** 期間目安 */
  duration: string | null;
  /** 主要ミーティング体 */
  mainMeetings: string | null;
  /** 現場（実務担当） */
  fieldStaff: string | null;
  /** 先方プロマネ */
  clientPm: string | null;
  /** 役員（経営層） */
  executive: string | null;
  order: number;
  createdAt?: string;
  updatedAt?: string;
}

/** 作成・更新で送る入力（全項目任意） */
export type InterestMatrixRowInput = Partial<
  Omit<InterestMatrixRow, 'id' | 'projectId' | 'createdAt' | 'updatedAt'>
>;

// ---------------------------------------------------------------------------
// 導入状況（AdoptionStatus テーブル：ステークホルダー × システム の定着度）
// ---------------------------------------------------------------------------

/** 定着度の6段階（ファネル順）。 */
export type AdoptionStage =
  | 'NOT_STARTED'
  | 'INFORMED'
  | 'TRAINED'
  | 'TRIAL'
  | 'LIVE'
  | 'ESTABLISHED';

/** 段階メタ。badge=バッジ/チップ/段階select、bar=割合バーの塗り。 */
export interface AdoptionStageMeta {
  key: AdoptionStage;
  label: string;
  badge: string;
  bar: string;
}

/** 定着度6段階のメタ（ファネル順。未着手→説明済→…→定着）。 */
export const ADOPTION_STAGES: AdoptionStageMeta[] = [
  {
    key: 'NOT_STARTED',
    label: '未着手',
    badge: 'border-gray-200 bg-gray-50 text-gray-600',
    bar: 'bg-gray-300',
  },
  {
    key: 'INFORMED',
    label: '説明済',
    badge: 'border-sky-200 bg-sky-50 text-sky-700',
    bar: 'bg-sky-400',
  },
  {
    key: 'TRAINED',
    label: 'トレーニング済',
    badge: 'border-indigo-200 bg-indigo-50 text-indigo-700',
    bar: 'bg-indigo-400',
  },
  {
    key: 'TRIAL',
    label: '試行中',
    badge: 'border-amber-200 bg-amber-50 text-amber-800',
    bar: 'bg-amber-400',
  },
  {
    key: 'LIVE',
    label: '本稼働',
    badge: 'border-emerald-200 bg-emerald-50 text-emerald-700',
    bar: 'bg-emerald-500',
  },
  {
    key: 'ESTABLISHED',
    label: '定着',
    badge: 'border-green-400 bg-green-100 text-green-900',
    bar: 'bg-green-600',
  },
];

/** key → 段階メタの逆引き。 */
export const adoptionStageMeta = Object.fromEntries(
  ADOPTION_STAGES.map((s) => [s.key, s]),
) as Record<AdoptionStage, AdoptionStageMeta>;

/** 生値を AdoptionStage に正規化する（未設定・不明は未着手扱い）。 */
export function normalizeAdoptionStage(
  raw: string | null | undefined,
): AdoptionStage {
  return ADOPTION_STAGES.some((s) => s.key === raw)
    ? (raw as AdoptionStage)
    : 'NOT_STARTED';
}

/** 導入状況（AdoptionStatus テーブル）。systemId=null はプロジェクト全体。 */
export interface AdoptionStatus {
  id: string;
  projectId: string;
  stakeholderId: string;
  /** 対象システム（System の FK）。null = プロジェクト全体。 */
  systemId: string | null;
  /** 定着度段階（ADOPTION_STAGES のいずれか。未設定は未着手扱い）。 */
  stage: string | null;
  /** 阻害要因 */
  blockers: string | null;
  /** 次のアクション */
  nextAction: string | null;
  note: string | null;
  /** 最終接触日時（ISO 8601） */
  lastContactAt: string | null;
  order: number;
  createdAt?: string;
  updatedAt?: string;
}

/** (stakeholderId, systemId) の検索キー。systemId null（全体）は ''。 */
export function adoptionKey(stakeholderId: string, systemId: string | null): string {
  return `${stakeholderId}__${systemId ?? ''}`;
}

/** 検索キー → 導入状況。重複があれば先頭の行を使う（サーバーが更新するのも同じ行）。 */
export function indexAdoptions(adoptions: AdoptionStatus[]): Map<string, AdoptionStatus> {
  const map = new Map<string, AdoptionStatus>();
  for (const a of adoptions) {
    const key = adoptionKey(a.stakeholderId, a.systemId);
    if (!map.has(key)) map.set(key, a);
  }
  return map;
}

/** upsert で送る入力（(projectId, stakeholderId, systemId) で一意）。 */
export interface AdoptionStatusInput {
  stakeholderId: string;
  systemId?: string | null;
  stage?: AdoptionStage;
  blockers?: string | null;
  nextAction?: string | null;
  note?: string | null;
  lastContactAt?: string | null;
}

// ---------------------------------------------------------------------------
// Stakeholder API
// ---------------------------------------------------------------------------

export async function listStakeholders(
  projectId: string,
): Promise<Stakeholder[]> {
  const res = await fetch(`${API_URL}/api/projects/${projectId}/stakeholders`, {
    headers: getHeaders(),
  });
  if (!res.ok) throw new Error('ステークホルダーの読込に失敗しました');
  return res.json();
}

export async function createStakeholder(
  projectId: string,
  input: StakeholderInput,
): Promise<Stakeholder> {
  const res = await fetch(`${API_URL}/api/projects/${projectId}/stakeholders`, {
    method: 'POST',
    headers: getHeaders(),
    body: JSON.stringify(input),
  });
  if (!res.ok) throw new Error('ステークホルダーの作成に失敗しました');
  return res.json();
}

export async function updateStakeholder(
  id: string,
  input: Partial<StakeholderInput>,
): Promise<Stakeholder> {
  const res = await fetch(`${API_URL}/api/stakeholders/${id}`, {
    method: 'PATCH',
    headers: getHeaders(),
    body: JSON.stringify(input),
  });
  if (!res.ok) throw new Error('ステークホルダーの更新に失敗しました');
  return res.json();
}

export async function deleteStakeholder(id: string): Promise<void> {
  const res = await fetch(`${API_URL}/api/stakeholders/${id}`, {
    method: 'DELETE',
    headers: getHeaders(),
  });
  if (!res.ok) throw new Error('ステークホルダーの削除に失敗しました');
}

/**
 * 担当領域（領域×RACI）をまるごと置き換える
 * （PUT /stakeholders/:id/domain-assignments）。
 */
export async function setDomainAssignments(
  id: string,
  items: DomainAssignmentItem[],
): Promise<{
  stakeholderId: string;
  items: { subProjectId: string; raci: string | null }[];
}> {
  const res = await fetch(
    `${API_URL}/api/stakeholders/${id}/domain-assignments`,
    {
      method: 'PUT',
      headers: getHeaders(),
      body: JSON.stringify({ items }),
    },
  );
  if (!res.ok) throw new Error('担当領域の更新に失敗しました');
  return res.json();
}

/**
 * プロジェクト全体のステークホルダー×領域 RACI 割当一覧
 * （GET /projects/:projectId/stakeholder-assignments）。
 */
export async function listAssignments(
  projectId: string,
): Promise<DomainAssignment[]> {
  const res = await fetch(
    `${API_URL}/api/projects/${projectId}/stakeholder-assignments`,
    { headers: getHeaders() },
  );
  if (!res.ok) throw new Error('担当領域の読込に失敗しました');
  return res.json();
}

// ---------------------------------------------------------------------------
// Meeting API
// ---------------------------------------------------------------------------

export async function listMeetings(projectId: string): Promise<Meeting[]> {
  const res = await fetch(`${API_URL}/api/projects/${projectId}/meetings`, {
    headers: getHeaders(),
  });
  if (!res.ok) throw new Error('会議体の読込に失敗しました');
  return res.json();
}

export async function createMeeting(
  projectId: string,
  input: MeetingInput,
): Promise<Meeting> {
  const res = await fetch(`${API_URL}/api/projects/${projectId}/meetings`, {
    method: 'POST',
    headers: getHeaders(),
    body: JSON.stringify(input),
  });
  if (!res.ok) throw new Error('会議体の作成に失敗しました');
  return res.json();
}

export async function updateMeeting(
  id: string,
  input: Partial<MeetingInput>,
): Promise<Meeting> {
  const res = await fetch(`${API_URL}/api/meetings/${id}`, {
    method: 'PATCH',
    headers: getHeaders(),
    body: JSON.stringify(input),
  });
  if (!res.ok) throw new Error('会議体の更新に失敗しました');
  return res.json();
}

export async function deleteMeeting(id: string): Promise<void> {
  const res = await fetch(`${API_URL}/api/meetings/${id}`, {
    method: 'DELETE',
    headers: getHeaders(),
  });
  if (!res.ok) throw new Error('会議体の削除に失敗しました');
}

/** 会議体の対象ステークホルダーを置き換える（PUT /meetings/:id/stakeholders）。 */
export async function setMeetingStakeholders(
  id: string,
  stakeholderIds: string[],
): Promise<Meeting> {
  const res = await fetch(`${API_URL}/api/meetings/${id}/stakeholders`, {
    method: 'PUT',
    headers: getHeaders(),
    body: JSON.stringify({ stakeholderIds }),
  });
  if (!res.ok) throw new Error('対象ステークホルダーの更新に失敗しました');
  return res.json();
}

/** 会議体の対象領域（SubProject）を置き換える（PUT /meetings/:id/sub-projects）。 */
export async function setMeetingSubProjects(
  id: string,
  subProjectIds: string[],
): Promise<Meeting> {
  const res = await fetch(`${API_URL}/api/meetings/${id}/sub-projects`, {
    method: 'PUT',
    headers: getHeaders(),
    body: JSON.stringify({ subProjectIds }),
  });
  if (!res.ok) throw new Error('対象領域の更新に失敗しました');
  return res.json();
}

// ---------------------------------------------------------------------------
// Role API（責務・決裁範囲・KPI の参照／更新のみここで使う）
// ---------------------------------------------------------------------------

export async function listRoles(projectId: string): Promise<Role[]> {
  const res = await fetch(`${API_URL}/api/roles/project/${projectId}`, {
    headers: getHeaders(),
  });
  if (!res.ok) throw new Error('ロールの読込に失敗しました');
  return res.json();
}

export async function updateRole(
  id: string,
  input: Partial<
    Pick<
      Role,
      | 'responsibility'
      | 'decisionScope'
      | 'kpi'
      | 'name'
      | 'description'
      | 'subProjectId'
    >
  >,
): Promise<Role> {
  const res = await fetch(`${API_URL}/api/roles/${id}`, {
    method: 'PATCH',
    headers: getHeaders(),
    body: JSON.stringify(input),
  });
  if (!res.ok) throw new Error('ロールの更新に失敗しました');
  return res.json();
}

// ---------------------------------------------------------------------------
// ReportCalendar API（報告・連絡カレンダー）
// ---------------------------------------------------------------------------

export const reportCalendarsApi = {
  async list(projectId: string): Promise<ReportCalendar[]> {
    const res = await fetch(
      `${API_URL}/api/projects/${projectId}/report-calendars`,
      { headers: getHeaders() },
    );
    if (!res.ok) throw new Error('報告・連絡カレンダーの読込に失敗しました');
    return res.json();
  },

  async create(
    projectId: string,
    input: ReportCalendarInput = {},
  ): Promise<ReportCalendar> {
    const res = await fetch(
      `${API_URL}/api/projects/${projectId}/report-calendars`,
      {
        method: 'POST',
        headers: getHeaders(),
        body: JSON.stringify(input),
      },
    );
    if (!res.ok) throw new Error('報告・連絡カレンダーの作成に失敗しました');
    return res.json();
  },

  async update(
    id: string,
    input: ReportCalendarInput,
  ): Promise<ReportCalendar> {
    const res = await fetch(`${API_URL}/api/report-calendars/${id}`, {
      method: 'PATCH',
      headers: getHeaders(),
      body: JSON.stringify(input),
    });
    if (!res.ok) throw new Error('報告・連絡カレンダーの更新に失敗しました');
    return res.json();
  },

  async delete(id: string): Promise<void> {
    const res = await fetch(`${API_URL}/api/report-calendars/${id}`, {
      method: 'DELETE',
      headers: getHeaders(),
    });
    if (!res.ok) throw new Error('報告・連絡カレンダーの削除に失敗しました');
  },
};

// ---------------------------------------------------------------------------
// InterestMatrixRow API（関心ごとマトリクス）
// ---------------------------------------------------------------------------

export const interestRowsApi = {
  async list(projectId: string): Promise<InterestMatrixRow[]> {
    const res = await fetch(
      `${API_URL}/api/projects/${projectId}/interest-rows`,
      { headers: getHeaders() },
    );
    if (!res.ok) throw new Error('関心事マトリクスの読込に失敗しました');
    return res.json();
  },

  async create(
    projectId: string,
    input: InterestMatrixRowInput = {},
  ): Promise<InterestMatrixRow> {
    const res = await fetch(
      `${API_URL}/api/projects/${projectId}/interest-rows`,
      {
        method: 'POST',
        headers: getHeaders(),
        body: JSON.stringify(input),
      },
    );
    if (!res.ok) throw new Error('関心事マトリクスの作成に失敗しました');
    return res.json();
  },

  async update(
    id: string,
    input: InterestMatrixRowInput,
  ): Promise<InterestMatrixRow> {
    const res = await fetch(`${API_URL}/api/interest-rows/${id}`, {
      method: 'PATCH',
      headers: getHeaders(),
      body: JSON.stringify(input),
    });
    if (!res.ok) throw new Error('関心事マトリクスの更新に失敗しました');
    return res.json();
  },

  async delete(id: string): Promise<void> {
    const res = await fetch(`${API_URL}/api/interest-rows/${id}`, {
      method: 'DELETE',
      headers: getHeaders(),
    });
    if (!res.ok) throw new Error('関心事マトリクスの削除に失敗しました');
  },
};

// ---------------------------------------------------------------------------
// AdoptionStatus API（導入状況）
// ---------------------------------------------------------------------------

export const adoptionApi = {
  async list(projectId: string): Promise<AdoptionStatus[]> {
    const res = await fetch(
      `${API_URL}/api/projects/${projectId}/adoption-statuses`,
      { headers: getHeaders() },
    );
    if (!res.ok) throw new Error('導入状況の読込に失敗しました');
    return res.json();
  },

  /** (projectId, stakeholderId, systemId) で一意に upsert する。 */
  async upsert(
    projectId: string,
    input: AdoptionStatusInput,
  ): Promise<AdoptionStatus> {
    const res = await fetch(
      `${API_URL}/api/projects/${projectId}/adoption-statuses/upsert`,
      {
        method: 'PUT',
        headers: getHeaders(),
        body: JSON.stringify(input),
      },
    );
    if (!res.ok) throw new Error('導入状況の保存に失敗しました');
    return res.json();
  },

  async remove(id: string): Promise<void> {
    const res = await fetch(`${API_URL}/api/adoption-statuses/${id}`, {
      method: 'DELETE',
      headers: getHeaders(),
    });
    if (!res.ok) throw new Error('導入状況の削除に失敗しました');
  },
};

// ---------------------------------------------------------------------------
// 影響度 × 支持度 マトリクスの区分定義（純粋・テスト可能）
// ---------------------------------------------------------------------------

export const INFLUENCE_LEVELS = ['高', '中', '低'] as const;
export const SUPPORT_LEVELS = ['支持', '中立', '反対'] as const;
export type Influence = (typeof INFLUENCE_LEVELS)[number];
export type Support = (typeof SUPPORT_LEVELS)[number];

/**
 * セル値から区分語を取り出す。完全一致のみ採用（前後空白は許容）。
 * 区分に一致しない値（未設定・冗長表記等）は '' を返し、未配置として扱う。
 */
export function pickLevel<T extends string>(
  raw: string | null | undefined,
  levels: readonly T[],
): T | '' {
  const t = (raw ?? '').trim();
  return (levels as readonly string[]).includes(t) ? (t as T) : '';
}

/**
 * 影響度×支持度のセルキー（`影響__支持`）ごとにステークホルダーIDを束ねる。
 * いずれかが未区分の場合は未配置として除外する。純粋関数（テスト可能）。
 */
export function buildInfluenceSupportGrid(
  stakeholders: Stakeholder[],
): Map<string, string[]> {
  const map = new Map<string, string[]>();
  for (const s of stakeholders) {
    const inf = pickLevel(s.influence, INFLUENCE_LEVELS);
    const sup = pickLevel(s.support, SUPPORT_LEVELS);
    if (!inf || !sup) continue;
    const key = `${inf}__${sup}`;
    const arr = map.get(key) ?? [];
    arr.push(s.id);
    map.set(key, arr);
  }
  return map;
}
