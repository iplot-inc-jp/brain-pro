import { splitKnown, type KnownItem, type KnownMatch } from '../../infrastructure/known-items/known-items';
import type { RequirementParseResult } from '../../infrastructure/services/claude.service';
/** 並び順（order）の昇順に並んだ要求の行を、深さの制限なく children の入れ子にする。 */
export type RequirementTreeNode<T> = T & { children: RequirementTreeNode<T>[] };

export function buildRequirementTree<
  T extends { id: string; parentId: string | null },
>(rows: T[]): Map<string, RequirementTreeNode<T>> {
  const byId = new Map<string, RequirementTreeNode<T>>(
    rows.map((r) => [r.id, { ...r, children: [] }]),
  );
  for (const node of byId.values()) {
    if (node.parentId) byId.get(node.parentId)?.children.push(node);
  }
  return byId;
}

/**
 * 次の要求番号の数値部分（既存の REQ-xxx の最大値 + 1）。
 * 件数 + 1 だと、途中を削除した後に既存の番号と重なる。
 */
export function nextRequirementNumber(codes: Array<string | null>): number {
  return codes.reduce((max, code) => {
    const m = code?.match(/^REQ-(\d+)$/);
    return m ? Math.max(max, Number(m[1]) + 1) : max;
  }, 1);
}

export function formatRequirementCode(n: number): string {
  return `REQ-${String(n).padStart(3, '0')}`;
}

type ParsedRequirements = RequirementParseResult['requirements'];

/**
 * AI が読み取った要求から、登録済み・削除済みと同じものを除き、保存する場所ごとに分ける。
 * 登録済みの要求の下に新しい子があれば、その要求の下に入れる。削除済みの要求の子は、1つ上に入れる。
 */
export function sortRequirements(
  requirements: ParsedRequirements,
  registered: readonly KnownItem[],
  parentId: string | null,
): { groups: { parentId: string | null; requirements: ParsedRequirements }[]; known: KnownMatch[] } {
  const under = new Map<string | null, ParsedRequirements>([[parentId, []]]);
  const matches = new Map<string, KnownMatch>();

  const keep = (list: ParsedRequirements, place: (requirement: ParsedRequirements[number]) => void) => {
    for (const requirement of list) {
      const children = requirement.children ?? [];
      const [match] = splitKnown([requirement], registered, (item) => item.title).known;
      if (!match) {
        if (!requirement.title?.trim()) continue;
        const own = { ...requirement, children: [] as ParsedRequirements };
        place(own);
        keep(children, (child) => own.children.push(child));
        continue;
      }
      matches.set(match.id, match);
      keep(
        children,
        match.state === 'DELETED' ? place : (child) => under.set(match.id, [...(under.get(match.id) ?? []), child]),
      );
    }
  };
  keep(requirements, (requirement) => under.get(parentId)!.push(requirement));
  return {
    groups: Array.from(under, ([parent, list]) => ({ parentId: parent, requirements: list })).filter((group) => group.requirements.length > 0),
    known: Array.from(matches.values()),
  };
}
