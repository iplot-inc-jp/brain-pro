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
export interface DeletedItem extends Pick<KnownItem, 'model' | 'id' | 'name' | 'status'> {
  /** 同じ種類が別の一覧に分かれているときの、どちらか（KPI の BUSINESS / AI_QUALITY、フローの ASIS / TOBE） */
  group?: string;
  /** 削除したときの中身 */
  details?: { label: string; value: string }[];
}

export const deletedItemsApi = {
  /** treeId は、課題ツリーの項目をそのツリーの分に絞る */
  list: async (projectId: string, models: readonly string[], treeId?: string) =>
    (await api<{ items: DeletedItem[] }>(`/projects/${projectId}/deleted-items?model=${models.join(',')}${treeId ? `&treeId=${treeId}` : ''}`)).items,
  /** 一緒に消えた行と、外れたつながりも戻る */
  restore: (projectId: string, { model, id }: Pick<KnownItem, 'model' | 'id'>) =>
    api<unknown>(`/projects/${projectId}/deleted-items/restore`, { method: 'POST', body: JSON.stringify({ model, id }) }),
};

/** 表の無い、図のページで復元できる種類（操作履歴の範囲 → 種類）。表のページは、絞込「削除済みを除く」で見る */
const CANVAS_MODELS: Record<string, string> = { ER: 'table', ISSUE_TREE: 'issueNode', KNOWLEDGE_GRAPH: 'knowledgeNode', OBJECT_MAP: 'dataObject' };
/** 図のページの範囲（'ISSUE_TREE:id' など）で、削除した項目を読む条件。図のページでなければ null */
export function canvasDeleted(targets: string | null): { models: string[]; treeId?: string } | null {
  const areas = (targets ?? '').split(',').map((target) => target.split(':'));
  const models = Array.from(new Set(areas.flatMap(([area]) => CANVAS_MODELS[area] ?? [])));
  const treeId = areas.find(([area]) => area === 'ISSUE_TREE')?.[1];
  return models.length > 0 ? { models, ...(treeId && { treeId }) } : null;
}
