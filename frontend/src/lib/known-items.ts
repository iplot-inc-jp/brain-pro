import { api } from './api';

/** AI が見つけたが、もう登録されて進んでいるもの・前に削除したもの。新しい候補には入らない */
export interface KnownItem {
  model: string;
  id: string;
  name: string;
  state: 'ACTIVE' | 'DONE' | 'DELETED';
  /** 画面に出す状態（例: 対応中、2026-12-21に人が削除） */
  status: string;
  /** AI の判断の根拠 */
  reason: string | null;
}
export type DeletedItem = Pick<KnownItem, 'model' | 'id' | 'name' | 'status'>;

export const deletedItemsApi = {
  list: async (projectId: string, models: readonly string[]) =>
    (await api<{ items: DeletedItem[] }>(`/projects/${projectId}/deleted-items?model=${models.join(',')}`)).items,
  /** 一緒に消えた行と、外れたつながりも戻る */
  restore: (projectId: string, { model, id }: Pick<KnownItem, 'model' | 'id'>) =>
    api<unknown>(`/projects/${projectId}/deleted-items/restore`, { method: 'POST', body: JSON.stringify({ model, id }) }),
};

/** 操作履歴の範囲 → そのページで復元できる種類 */
const AREA_MODELS: Record<string, string[]> = {
  CONSTRAINT: ['constraint'],
  DECISION: ['decision'],
  ER: ['table'],
  FLOW_LIST: ['businessFlow'],
  GAP: ['gapItem'],
  GLOSSARY: ['glossaryTerm'],
  INFORMATION_TYPE: ['informationType'],
  INQUIRY: ['inquiry'],
  ISSUE_TREE: ['issueNode'],
  KNOWLEDGE_GRAPH: ['knowledgeNode'],
  KPI: ['kpi'],
  MEETING: ['meeting'],
  OBJECT_MAP: ['dataObject'],
  REQUIREMENT: ['requirement'],
  RISK: ['risk'],
  ROADMAP: ['roadmapPhase'],
  ROLE: ['role'],
  SCREEN: ['screen'],
  STAKEHOLDER: ['stakeholder'],
  SYSTEM: ['system'],
  TABLE: ['table', 'apiEndpoint'],
  TASK: ['task'],
};
/** 範囲（'TASK' や 'CHARTER,STAKEHOLDER'、'ISSUE_TREE:id'）で復元できる種類 */
export const modelsOn = (targets: string | null): string[] =>
  Array.from(new Set((targets ?? '').split(',').flatMap((target) => AREA_MODELS[target.split(':')[0]] ?? [])));
