// 課題ツリーの「原因 → 打ち手 → タスク」のつながりを調べる（React に依存しない）。

import type { IssueNodeKind } from './issue-tree-patterns';

export interface ChainNode {
  id: string;
  parentId: string | null;
  kind: IssueNodeKind;
  recommendation: string;
  verification: string;
}

/** タスクにできる種別（打ち手・行動）。バックエンドの ACTIONABLE_KINDS と同じ。 */
export const isActionKind = (kind: IssueNodeKind): boolean =>
  kind === 'ACTION' || kind === 'COUNTERMEASURE' || kind === 'OPTION';

const isSetAside = (n: ChainNode) => n.recommendation === 'HOLD' || n.recommendation === 'REJECT';

/** 自分から上へたどる（輪になっていても止まる）。 */
function lineage<T extends ChainNode>(node: T, byId: ReadonlyMap<string, T>): T[] {
  const line: T[] = [];
  const seen = new Set<string>();
  for (let at: T | undefined = node; at && !seen.has(at.id); at = at.parentId ? byId.get(at.parentId) : undefined) {
    seen.add(at.id);
    line.push(at);
  }
  return line;
}

/**
 * つながりの抜け。どちらも、いちばん下のカードだけを出す。
 *  - causes: 打ち手がまだ無い原因（上の原因に打ち手があれば、それで足りているとみなす）
 *  - actions: タスクがまだ無い打ち手・行動（上の打ち手にタスクがあれば、それで足りているとみなす）
 */
export function chainGaps(
  nodes: readonly ChainNode[],
  taskCounts: Readonly<Record<string, number>>,
): { causes: string[]; actions: string[] } {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const live = (n: ChainNode) => !lineage(n, byId).some(isSetAside);
  const covered = new Set<string>();
  const parents = { cause: new Set<string>(), action: new Set<string>() };
  for (const n of nodes) {
    if (!n.parentId) continue;
    if (n.kind === 'CAUSE') parents.cause.add(n.parentId);
    if (isActionKind(n.kind)) {
      parents.action.add(n.parentId);
      if (live(n)) covered.add(n.parentId);
    }
  }
  return {
    causes: nodes
      .filter((n) => n.kind === 'CAUSE' && !parents.cause.has(n.id))
      .filter((n) => !lineage(n, byId).some((at) => covered.has(at.id) && at.kind === 'CAUSE' || at.verification === 'REJECTED'))
      .map((n) => n.id),
    actions: nodes
      .filter((n) => isActionKind(n.kind) && !parents.action.has(n.id) && live(n))
      .filter((n) => !lineage(n, byId).some((at) => (taskCounts[at.id] ?? 0) > 0 && isActionKind(at.kind)))
      .map((n) => n.id),
  };
}

// ES5 向けの型検査では u の付いた正規表現を直に書けない
const NOT_LETTERS = new RegExp('[^\\p{L}]+', 'gu');

const pairs = (text: string): Map<string, number> => {
  // 番号（1-1 など）と記号は、言い回しの近さに数えない
  const plain = text.normalize('NFKC').toLowerCase().replace(NOT_LETTERS, '');
  const out = new Map<string, number>();
  for (let i = 0; i < plain.length - 1; i++) {
    const pair = plain.slice(i, i + 2);
    out.set(pair, (out.get(pair) ?? 0) + 1);
  }
  return out;
};

/** 文にある番号（1-1、A-2、3-1〜3-3）。範囲は間の番号も出す。 */
function codesIn(text: string): Set<string> {
  const plain = text.normalize('NFKC').replace(/[~∼〜]/g, '~');
  const codes = new Set<string>();
  for (const m of Array.from(plain.matchAll(/(?:^|[^\w-])([A-Z]|\d{1,2})-(\d{1,2})(?:\s*~\s*(?:\1-)?(\d{1,2})(?![\d-]))?(?![\d-])/g))) {
    const [from, to] = [Number(m[2]), Number(m[3] ?? m[2])];
    for (let n = from; n <= Math.max(from, to); n++) codes.add(`${m[1]}-${n}`);
  }
  return codes;
}

/** そのカードのことらしいタスク。番号が合うもの、なければ名前がはっきり近いもの1件。 */
export function likelyTasks<T extends { title: string }>(label: string, tasks: readonly T[]): T[] {
  const codes = codesIn(label);
  const numbered = tasks.filter((t) => {
    const code = /^\s*([A-Z]|\d{1,2})-(\d{1,2})(?![\d-])/.exec(t.title.normalize('NFKC'));
    return code !== null && codes.has(`${code[1]}-${Number(code[2])}`);
  });
  if (numbered.length > 0) return numbered;

  const wanted = pairs(label);
  const size = (m: Map<string, number>) => Array.from(m.values()).reduce((a, b) => a + b, 0);
  let best: { task: T; score: number } | null = null;
  for (const task of tasks) {
    const have = pairs(task.title);
    let shared = 0;
    wanted.forEach((count, pair) => (shared += Math.min(count, have.get(pair) ?? 0)));
    const score = (2 * shared) / Math.max(1, size(wanted) + size(have));
    if (score >= 0.5 && (!best || score > best.score)) best = { task, score };
  }
  return best ? [best.task] : [];
}

/** このカードをつなげられる先（自分と、自分の下にあるカードは除く）。 */
export function movableUnder<T extends { id: string; parentId: string | null }>(id: string, nodes: readonly T[]): T[] {
  const blocked = new Set([id]);
  for (let grew = true; grew; ) {
    grew = false;
    for (const n of nodes) {
      if (n.parentId && blocked.has(n.parentId) && !blocked.has(n.id)) {
        blocked.add(n.id);
        grew = true;
      }
    }
  }
  return nodes.filter((n) => !blocked.has(n.id));
}
