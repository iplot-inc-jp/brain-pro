import { api } from './api';

const API_BASE = `${process.env.NEXT_PUBLIC_API_URL || 'http://localhost:5021'}/api/`;

export interface Operation {
  id: string;
  kind: string;
  label: string;
  userName: string;
  mine: boolean;
  viaApi: boolean;
  undone: boolean;
  createdAt: string;
}
export interface HistoryState {
  /** 新しい順 */
  operations: Operation[];
  undo: { id: string; label: string } | null;
  redo: { id: string; label: string } | null;
}
export interface Restored {
  direction: 'undo' | 'redo';
  label: string;
  count: number;
  /** ほかの人がそのあとに変えたため、触らずに残した項目の数 */
  kept: number;
}
export type RestoreAction = { type: 'undo' | 'redo' } | { type: 'go-to'; operationId: string | null };

const path = (projectId: string) => `/projects/${projectId}/operation-history`;

export const operationHistoryApi = {
  list: (projectId: string, on: string) => api<HistoryState>(`${path(projectId)}?on=${encodeURIComponent(on)}`),
  restore: (projectId: string, on: string, action: RestoreAction) =>
    api<HistoryState & { restored: Restored | null }>(`${path(projectId)}/${action.type}`, {
      method: 'POST',
      body: JSON.stringify(action.type === 'go-to' ? { on, operationId: action.operationId } : { on }),
    }),
};

/** 変えるものが無いか、戻すと困るページ。値はその理由 */
const none = (reason: string) => ({ reason });

/** ページ → 操作履歴の範囲。[id] はアドレスの値に置き換える */
export const PAGE_HISTORY: Record<string, string | { reason: string }> = {
  '': 'PROJECT',
  'ai-accuracy': 'KPI',
  'ai-usage': none('利用量を見るだけ'),
  asis: 'ASIS',
  background: 'CHARTER,STAKEHOLDER,ROADMAP',
  'business-definition': 'DEFINITION',
  'business-kpi': 'KPI',
  'business-list': 'FLOW_LIST',
  catalog: 'TABLE',
  'catalog/[tableId]': 'TABLE:[tableId]',
  charter: 'CHARTER,STAKEHOLDER,ROADMAP',
  constraints: 'CONSTRAINT',
  'crud-matrix': 'TABLE',
  'daily-digests': 'DAILY_DIGEST',
  'data-source-locations': 'DATA_SOURCE',
  decisions: 'DECISION',
  dfd: 'DFD_LIST',
  domains: 'SUB_PROJECT',
  'er-diagram': 'ER',
  flows: 'FLOW_LIST',
  'flows/[flowId]': 'FLOW:[flowId]',
  'flows/compare': none('2つの図を見比べるだけ'),
  'flows/folders': 'FLOW_LIST',
  'flows/hierarchy': 'FLOW_LIST',
  'gap-items': 'GAP',
  glossary: 'GLOSSARY',
  history: none('変更の記録を見るだけ'),
  'image-board': 'IMAGE_BOARD',
  inquiries: 'INQUIRY',
  integrations: 'SYSTEM',
  'io-types': 'INFORMATION_TYPE',
  'issue-trees': 'TREE_LIST',
  'issue-trees/[treeId]': 'ISSUE_TREE:[treeId]',
  jobs: none('AI の処理の状況を見るだけ'),
  'knowledge/chat-history': none('会話を見るだけ'),
  'knowledge/documents': 'KNOWLEDGE_DOCUMENT',
  'knowledge/documents/[documentId]': 'KNOWLEDGE_DOCUMENT:[documentId]',
  'knowledge/folders': 'KNOWLEDGE_FOLDER',
  'knowledge/graph': 'KNOWLEDGE_GRAPH',
  'knowledge/ingestion': none('取り込みの処理。取り込んだ文書は「文書閲覧」で戻せる'),
  'knowledge/ingestion/[batchId]': none('取り込みの処理。取り込んだ文書は「文書閲覧」で戻せる'),
  'knowledge/list': 'KNOWLEDGE_GRAPH,KNOWLEDGE_DOCUMENT',
  'knowledge/resource-history': none('使われ方を見るだけ'),
  'knowledge/settings': 'KNOWLEDGE_SETTINGS',
  manual: none('使い方を読むだけ'),
  'meeting-documents': 'MEETING_DOCUMENT,MEETING_RECORD',
  'meeting-occurrences': 'MEETING_RECORD,MEETING_DOCUMENT',
  meetings: 'MEETING',
  members: none('人の出入りと権限。戻すと、外した人がまた見られるようになる'),
  'object-map': 'OBJECT_MAP',
  'overview-matrix': 'OVERVIEW_MATRIX',
  'overview-matrix/[matrixId]': 'OVERVIEW_MATRIX:[matrixId]',
  'page-screenshots': 'SCREEN',
  rag: none('検索するだけ'),
  'rag/settings': none('AI の設定は、設定の版の一覧から戻す'),
  requirements: 'REQUIREMENT',
  'risk-management': 'RISK',
  roadmap: 'ROADMAP',
  roles: 'ROLE',
  screens: 'SCREEN',
  'screens/[screenId]': 'SCREEN:[screenId]',
  settings: 'PROJECT',
  'stakeholder-management': 'STAKEHOLDER',
  systems: 'SYSTEM',
  tasks: 'TASK',
  'tasks/[taskId]': 'TASK:[taskId]',
  'tasks/agile': 'TASK',
  'tasks/gantt': 'TASK',
  tobe: 'TOBE,ROADMAP',
};

/** アドレスから、そのページの操作履歴の範囲を決める。履歴の無いページは null */
export function pageTargets(pathname: string, projectId: string): string | null {
  const root = `/dashboard/projects/${projectId}`;
  if (pathname !== root && !pathname.startsWith(`${root}/`)) return null;
  const route = pathname.slice(root.length + 1).replace(/\/$/, '');
  const fixed = PAGE_HISTORY[route];
  if (fixed !== undefined) return typeof fixed === 'string' ? fixed : null;
  const parts = route.split('/');
  for (const [page, on] of Object.entries(PAGE_HISTORY)) {
    const names = page.split('/');
    if (names.length !== parts.length || !names.every((name, i) => name === parts[i] || name.startsWith('['))) continue;
    if (typeof on !== 'string') return null;
    return names.reduce((text, name, i) => (name.startsWith('[') ? text.replace(name, parts[i]) : text), on);
  }
  return null;
}

/** その画面で起こした操作の範囲を足す。会議の画面で作ったタスクなど、範囲の外の操作も戻せるようにするため */
export function addTargets(on: string | null, seen: string[]): string | null {
  const targets = on ? on.split(',') : [];
  for (const target of seen) {
    const [kind, id] = target.split(':');
    const covered = targets.some((known) => {
      const [name, only] = known.split(':');
      if (kind === 'DATA_MODEL' && (name === 'ER' || name === 'OBJECT_MAP')) return true;
      return name === kind && (!only || !id || only === id);
    });
    if (!covered) targets.push(target);
  }
  return targets.length > 0 ? targets.join(',') : null;
}

// ===== 変更の通信を見張る =====

let writing = 0;
let seen: string[] = [];

/** この画面で起こした操作の範囲。ページを移ったら clearSeenOperations で空にする */
export const seenOperations = (): string[] => seen;
export const clearSeenOperations = () => {
  seen = [];
};

const deleteListeners = new Set<() => void>();
/** このページから何かを削除したときに知らせる。返り値で外す */
export function onDeleted(listener: () => void): () => void {
  deleteListeners.add(listener);
  return () => void deleteListeners.delete(listener);
}

/** window.fetch を包んで、保存の途中かどうかと、どの範囲の操作になったかを知る。返り値で元に戻す */
export function watchOperations(): () => void {
  const original = window.fetch;
  window.fetch = async (...args: Parameters<typeof fetch>) => {
    const [input, init] = args;
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const method = (init?.method ?? (input instanceof Request ? input.method : 'GET')).toUpperCase();
    if (method === 'GET' || method === 'HEAD' || !url.startsWith(API_BASE)) return original.apply(window, args);
    writing += 1;
    try {
      const response = await original.apply(window, args);
      const target = response.headers?.get('X-Operation');
      if (target && !seen.includes(target)) seen = [...seen, target].slice(-10);
      if (method === 'DELETE' && response.ok) deleteListeners.forEach((notify) => notify());
      return response;
    } finally {
      writing -= 1;
    }
  };
  return () => {
    window.fetch = original;
  };
}

/** 1回の操作が続けて送ることがあるので、これだけ間が空いたら終わったとみなす */
const QUIET_MS = 30;
const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** 送っている途中の保存が終わるまで待つ。終わらないときは limitMs であきらめる */
export async function whenWritesSettle(limitMs: number): Promise<void> {
  const until = Date.now() + limitMs;
  let quiet = false;
  while (!quiet && Date.now() < until) {
    const before = writing;
    await pause(QUIET_MS);
    quiet = before === 0 && writing === 0;
  }
}

// ===== 少し待ってから保存する欄 =====

const flushes = new Set<() => void>();

/** まだ送っていない変更を、すぐ送る関数を登録する。戻す前に全部呼ぶ。返り値で外す */
export function onBeforeRestore(flush: () => void): () => void {
  flushes.add(flush);
  return () => void flushes.delete(flush);
}
export const flushPendingSaves = () => flushes.forEach((flush) => flush());
