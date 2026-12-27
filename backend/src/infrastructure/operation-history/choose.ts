import { BadRequestException } from '@nestjs/common';
import type { Direction, RowChange } from './changes';

export interface OperationHead {
  id: string;
  /** 記録した順の番号 */
  seq: number;
  userId: string | null;
  undoneAt: Date | null;
  undoneById: string | null;
}

const newestFirst = (a: OperationHead, b: OperationHead) => b.seq - a.seq;

/** ⌘Z の相手。ほかの人の操作は戻さない */
export function chooseUndo<T extends OperationHead>(operations: T[], userId: string): T | null {
  return operations.filter((op) => !op.undoneAt && op.userId === userId).sort(newestFirst)[0] ?? null;
}

/** ⌘⇧Z の相手。最後に戻したものから。まとめて戻したものは古い順 */
export function chooseRedo<T extends OperationHead>(operations: T[], userId: string): T | null {
  return (
    operations
      .filter((op) => op.undoneAt && op.undoneById === userId)
      .sort((a, b) => b.undoneAt!.getTime() - a.undoneAt!.getTime() || a.seq - b.seq)[0] ?? null
  );
}

/** 一覧で選んだ操作の直後の状態にする。operationId が null なら、記録のいちばん前の状態 */
export function chooseGoTo(
  operations: OperationHead[],
  operationId: string | null,
): { direction: Direction; ids: string[] } | null {
  const ordered = [...operations].sort((a, b) => a.seq - b.seq);
  const target = operationId === null ? null : ordered.find((op) => op.id === operationId);
  if (target === undefined) return null;
  if (target?.undoneAt) {
    return { direction: 'redo', ids: ordered.filter((op) => op.undoneAt && op.seq <= target.seq).map((op) => op.id) };
  }
  return { direction: 'undo', ids: ordered.filter((op) => !op.undoneAt && op.seq > (target?.seq ?? -1)).map((op) => op.id) };
}

export type HistoryScope = 'ER' | 'OBJECT_MAP' | 'SETTINGS' | 'DEFINITION' | null;

const ONLY_ON_OBJECT_MAP = new Set(['dataObjectRelation', 'dataObjectAnnotation', 'diagramElement']);
const OBJECT_LOOK = new Set(['positionX', 'positionY', 'color', 'order', 'subProjectId', 'description']);

/** 図そのものの行。これだけが変わった操作は、図の一覧の画面でも見える */
const SELF: Record<string, string> = { FLOW: 'businessFlow', DFD: 'dfdDiagram', ISSUE_TREE: 'issueTree' };

/**
 * DATA_MODEL では、同じデータを描く2つの図のうち、どちらで見える操作か。両方なら null。
 * ほかの図では、名前や置き場所だけを変えた操作なら SETTINGS、業務フローの個別定義だけなら DEFINITION。
 */
export function scopeOf(kind: string, changes: RowChange[]): HistoryScope {
  if (kind === 'FLOW' && changes.every((change) => change.model === 'flowDefinition')) return 'DEFINITION';
  if (SELF[kind]) return changes.every((change) => change.model === SELF[kind]) ? 'SETTINGS' : null;
  if (kind !== 'DATA_MODEL') return null;
  const keysIn = (change: RowChange, allowed: (key: string) => boolean) =>
    change.before !== null && change.after !== null && Object.keys(change.after).every(allowed);
  if (changes.every((c) => c.model === 'table' && keysIn(c, (key) => key.startsWith('erPosition')))) return 'ER';
  const onMap = (c: RowChange) =>
    ONLY_ON_OBJECT_MAP.has(c.model) || (c.model === 'dataObject' && keysIn(c, (key) => OBJECT_LOOK.has(key)));
  return changes.every(onMap) ? 'OBJECT_MAP' : null;
}

export interface HistoryTarget {
  name: string;
  id?: string;
}

/** 図の一覧の画面 → その図の種類 */
const LIST_OF: Record<string, string> = { FLOW_LIST: 'FLOW', DFD_LIST: 'DFD', TREE_LIST: 'ISSUE_TREE' };

/** 画面が指定する範囲（例: FLOW:<id>,FILE:<id>,TASK）を読む */
export function parseTargets(on: unknown): HistoryTarget[] {
  const parts = typeof on === 'string' ? on.split(',') : [];
  const targets = parts.map((part) => /^([A-Z_]{2,40})(?::([0-9A-Za-z-]{1,64}))?$/.exec(part));
  if (targets.length === 0 || targets.length > 20 || targets.some((found) => !found)) {
    throw new BadRequestException('on には、操作履歴の範囲を「TASK」「FLOW:<id>」のようにカンマ区切りで指定してください');
  }
  return targets.map((found) => ({ name: found![1], ...(found![2] ? { id: found![2] } : {}) }));
}

/** その画面で見える操作の条件 */
export function visibleOn(projectId: string, targets: HistoryTarget[]) {
  return {
    projectId,
    OR: targets.flatMap(({ name, id }): object[] => {
      if (name === 'ER' || name === 'OBJECT_MAP') return [{ kind: 'DATA_MODEL', OR: [{ scope: name }, { scope: null }] }];
      if (name === 'DEFINITION') return [{ kind: 'FLOW', scope: name }];
      if (LIST_OF[name]) return [{ kind: name }, { kind: LIST_OF[name], scope: 'SETTINGS' }];
      return [{ kind: name, ...(id ? { OR: [{ targetId: id }, { touches: { has: id } }] } : {}) }];
    }),
  };
}
