'use client';

import { useMemo } from 'react';
import type { SubProjectMaster } from '@/lib/masters';
import { PickField, type PickOption } from './pick-field';

/**
 * 領域（SubProject）の共通ピッカー。
 * 押すと検索つきのモーダルが開き、親子を字下げして並べる。
 *
 * value:
 *   ''        … 未選択（フィルタ用途では「すべて」）
 *   noneValue … 「（未設定）」を選択（noneValue prop を渡した場合のみ表示）
 *   その他    … SubProject の id
 */
interface SubProjectPickerProps {
  subProjects: SubProjectMaster[];
  value: string;
  onChange: (value: string) => void;
  /** フィルタ用「（未設定）」の内部値（例: '__NONE__'）。未指定なら項目を出さない */
  noneValue?: string;
  /** 未選択時にボタンへ出す文言 */
  placeholder?: string;
  /** 「すべて」（=未選択 ''）の選択肢を出すか（フィルタ用途） */
  allowAll?: boolean;
  className?: string;
  disabled?: boolean;
}

interface TreeNode extends SubProjectMaster {
  children: TreeNode[];
}

function buildTree(items: SubProjectMaster[]): TreeNode[] {
  const byId = new Map<string, TreeNode>();
  items.forEach((s) => byId.set(s.id, { ...s, children: [] }));
  const roots: TreeNode[] = [];
  for (const node of Array.from(byId.values())) {
    const parent = node.parentId ? byId.get(node.parentId) : undefined;
    if (parent && parent.id !== node.id) parent.children.push(node);
    else roots.push(node);
  }
  const sortRec = (nodes: TreeNode[]) => {
    nodes.sort((a, b) => a.order - b.order || a.name.localeCompare(b.name, 'ja'));
    nodes.forEach((n) => sortRec(n.children));
  };
  sortRec(roots);
  return roots;
}

/** 選択中領域の「親 / 子」パス表示を作る */
export function subProjectPath(
  id: string | null | undefined,
  subProjects: SubProjectMaster[]
): string {
  if (!id) return '';
  const byId = new Map(subProjects.map((s) => [s.id, s]));
  const parts: string[] = [];
  let cur = byId.get(id);
  const seen = new Set<string>();
  while (cur && !seen.has(cur.id)) {
    seen.add(cur.id);
    parts.unshift(cur.name);
    cur = cur.parentId ? byId.get(cur.parentId) : undefined;
  }
  return parts.join(' / ');
}

/** 領域の候補。子を親のすぐ下に、字下げして並べる */
export function subProjectOptions(subProjects: SubProjectMaster[]): PickOption[] {
  const rows: PickOption[] = [];
  const walk = (node: TreeNode, depth: number, parents: string[]) => {
    rows.push({
      value: node.id,
      label: node.name,
      full: [...parents, node.name].join(' / '),
      sub: parents.join(' / ') || null,
      depth,
    });
    node.children.forEach((c) => walk(c, depth + 1, [...parents, node.name]));
  };
  buildTree(subProjects).forEach((n) => walk(n, 0, []));
  return rows;
}

/** 指定領域の子孫 id 集合（自身を含む）。親で絞ると配下も含めたい場面で使う */
export function collectSubProjectDescendants(
  id: string,
  subProjects: SubProjectMaster[]
): Set<string> {
  const childrenByParent = new Map<string, string[]>();
  subProjects.forEach((s) => {
    if (!s.parentId) return;
    const arr = childrenByParent.get(s.parentId) ?? [];
    arr.push(s.id);
    childrenByParent.set(s.parentId, arr);
  });
  const out = new Set<string>([id]);
  const stack = [id];
  while (stack.length) {
    const cur = stack.pop()!;
    for (const c of childrenByParent.get(cur) ?? []) {
      if (!out.has(c)) {
        out.add(c);
        stack.push(c);
      }
    }
  }
  return out;
}

export function SubProjectPicker({
  subProjects,
  value,
  onChange,
  noneValue,
  placeholder = '領域を選択',
  allowAll = false,
  className = '',
  disabled = false,
}: SubProjectPickerProps) {
  const options = useMemo(
    () => [...(noneValue ? [{ value: noneValue, label: '（未設定）' }] : []), ...subProjectOptions(subProjects)],
    [subProjects, noneValue],
  );

  return (
    <div className={`inline-block max-w-full ${className}`}>
      <PickField
        label="領域"
        options={options}
        value={value}
        onChange={onChange}
        emptyLabel={allowAll ? 'すべて' : '（選ばない）'}
        placeholder={placeholder}
        disabled={disabled}
        className="min-h-9 min-w-[140px]"
      />
    </div>
  );
}
