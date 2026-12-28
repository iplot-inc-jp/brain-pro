// 選ぶ欄（PickField）の候補を、プロジェクトの資料から作る。

import { createElement } from 'react';
import type { PickOption } from '@/components/ui/pick-field';
import { productsApi, suppliersApi } from './catalog-masters';
import { INFORMATION_CATEGORY_LABELS, type InformationCategory } from './dfd';
import { systemApi } from './masters';
import type { MeetingOccurrence } from './meeting-occurrences';
import { shortDate } from './record-fields';
import { phaseStorageKey, roadmapPhaseApi } from './roadmap-phases';
import { screenApi } from './screens';
import { listMeetings, listStakeholders } from './stakeholders';
import { issueNodeKindOptionLabel, type IssueNodeRef } from './tasks';

/** 言葉そのものが値になる候補。重なりと空は除き、今の値が一覧になければ先頭に足す（登録を消しても見えるように）。 */
export const textOptions = (words: readonly string[], current?: string | null): PickOption[] =>
  Array.from(new Set(current && !words.includes(current) ? [current, ...words] : words)).filter(Boolean).map((w) => ({ value: w, label: w }));

/** 番号と名前を1行に並べる。選んだ後の札は番号だけにする。 */
const code = (value: string, name?: string | null): PickOption => ({ value, label: [value, name].filter(Boolean).join('　'), full: value });

export const requirementOptions = (projectId: string) => async (): Promise<PickOption[]> =>
  (await screenApi.linkOptions(projectId)).requirements.map((r) => code(r.name, r.label));

export const screenOptions = (projectId: string) => async (): Promise<PickOption[]> =>
  (await screenApi.list(projectId)).filter((s) => s.code).map((s) => code(s.code, s.name));

/** 新しい会議から順に並べる。 */
export const occurrenceOptions = (meetings: Pick<MeetingOccurrence, 'id' | 'title' | 'heldAt'>[]): PickOption[] =>
  [...meetings]
    .sort((a, b) => (b.heldAt ?? '').localeCompare(a.heldAt ?? ''))
    .map((m) => ({ value: m.id, label: m.title || '（無題）', full: [shortDate(m.heldAt), m.title].filter(Boolean).join(' '), sub: shortDate(m.heldAt) || null }));

const joined = (...parts: (string | null | undefined)[]) => parts.filter(Boolean).join(' / ') || null;

/** 名前のあるもの（ロール・会議体・領域など）を、もとの順のまま並べる。 */
export const namedOptions = <T extends { id: string; name: string }>(
  items: readonly T[],
  sub?: (item: T) => string | null | undefined,
): PickOption[] => items.map((i) => ({ value: i.id, label: i.name || '（名称未設定）', sub: sub?.(i) || null }));

export const stakeholderOptions = (people: readonly { id: string; name: string; affiliation?: string | null; role?: string | null }[]): PickOption[] =>
  people.map((s) => ({
    value: s.id,
    label: s.name,
    full: s.affiliation ? `${s.name}（${s.affiliation}）` : s.name,
    sub: joined(s.affiliation, s.role),
  }));

export const systemOptions = (systems: readonly { id: string; name: string; kind?: string | null }[]) =>
  namedOptions(systems, (s) => (s.kind === 'TARGET' ? '対象システム' : s.kind === 'PERIPHERAL' ? '周辺システム' : null));

const ROLE_TYPES: Record<string, string> = { HUMAN: '人', SYSTEM: 'システム', OTHER: 'その他' };

/** ロール（業務フローのレーン）。色の丸を付ける。 */
export const roleOptions = (roles: readonly { id: string; name: string; type?: string | null; color?: string | null }[]): PickOption[] =>
  roles.map((r) => ({
    value: r.id,
    label: r.name,
    sub: ROLE_TYPES[r.type ?? ''] ?? null,
    icon: r.color ? createElement('span', { className: 'h-3 w-3 shrink-0 rounded-full', style: { backgroundColor: r.color } }) : undefined,
  }));

/** INPUT/OUTPUT（情報種別）。 */
export const informationTypeOptions = (types: readonly { id: string; name: string; category: InformationCategory }[]) =>
  namedOptions(types, (t) => INFORMATION_CATEGORY_LABELS[t.category]);

/** 業務フローの工程。`except` は選べない工程（矢印の反対側など）。 */
export const nodeOptions = (nodes: readonly { id: string; label: string; roleName?: string | null }[], except?: string): PickOption[] =>
  nodes.map((n) => ({ value: n.id, label: n.label || '（名称未設定）', sub: n.roleName || null, disabled: n.id === except }));

/** 課題ツリーの打ち手・なぜ/調査。 */
export const issueNodeOptions = (nodes: readonly IssueNodeRef[]): PickOption[] =>
  nodes.map((n) => ({
    value: n.id,
    label: n.label,
    full: `[${issueNodeKindOptionLabel(n.kind)}] ${n.label}${n.treeTitle ? `（${n.treeTitle}）` : ''}`,
    sub: joined(issueNodeKindOptionLabel(n.kind), n.treeTitle),
  }));

/** GAP（課題）。 */
export const gapOptions = (gaps: readonly { id: string; businessArea: string; gapDescription?: string | null }[]): PickOption[] =>
  gaps.map((g) => ({ value: g.id, label: g.businessArea, full: [g.businessArea, g.gapDescription?.trim()].filter(Boolean).join('：'), sub: g.gapDescription }));

/** オブジェクト（共通マスタ）。ひもづくテーブルの名前でも探せる。 */
export const objectOptions = (objects: readonly { id: string; name: string; tables?: { name: string; displayName: string | null }[] }[]) =>
  namedOptions(objects, (o) => (o.tables ?? []).map((t) => t.displayName || t.name).join('、'));

/** 親子のあるもの（フォルダ・業務フローなど）。子を親のすぐ下に、字下げして並べる。 */
export function treeOptions<T extends { id: string; name: string; parentId?: string | null }>(
  items: readonly T[],
  sub?: (item: T) => string | null | undefined,
): PickOption[] {
  const ids = new Set(items.map((i) => i.id));
  const children = new Map<string, T[]>();
  items.forEach((i) => {
    const key = i.parentId && ids.has(i.parentId) ? i.parentId : '';
    children.set(key, [...(children.get(key) ?? []), i]);
  });
  const out: PickOption[] = [];
  const walk = (list: T[], parents: string[]) => list.forEach((i) => {
    out.push({ value: i.id, label: i.name || '（名称未設定）', depth: parents.length, sub: joined(...parents, sub?.(i)) });
    walk(children.get(i.id) ?? [], [...parents, i.name]);
  });
  walk(children.get('') ?? [], []);
  return out;
}

/** 業務フロー。ASIS を先に、TOBE を後に並べる。 */
export const flowOptions = (flows: readonly { id: string; name: string; parentId?: string | null; kind?: string | null }[]) =>
  treeOptions(
    [...flows].sort((a, b) => Number(a.kind === 'TOBE') - Number(b.kind === 'TOBE')),
    (f) => f.kind,
  );

/** 「、」や改行で並べた名前を分ける。かっこの中の「、」では分けない。 */
export const splitNames = (text: string | null | undefined): string[] =>
  Array.from(new Set((text ?? '').split(/[、\n](?![^(（]*[)）])/).map((name) => name.trim()).filter(Boolean)));

/** 名前そのものを値にする候補。同じ名前は1つにする。 */
const named = (items: readonly { name: string; sub?: string | null }[]): PickOption[] =>
  Array.from(new Map(items.filter((i) => i.name).map((i) => [i.name, { value: i.name, label: i.name, sub: i.sub || null }])).values());

/** 名前で持つ欄が、どのマスタから選ぶか。 */
export const NAME_SOURCES = {
  person: async (projectId: string) =>
    named((await listStakeholders(projectId)).map((s) => ({ name: s.name, sub: joined(s.affiliation, s.role) }))),
  meeting: async (projectId: string) => named((await listMeetings(projectId)).map((m) => ({ name: m.name, sub: m.purpose }))),
  system: async (projectId: string) => systemOptions(await systemApi.list(projectId)).map((o) => ({ ...o, value: o.label })),
  supplier: async (projectId: string) => named(await suppliersApi.list(projectId)),
  product: async (projectId: string) => named((await productsApi.list(projectId)).map((p) => ({ name: p.name, sub: p.supplierName }))),
  roadmapPhase: async (projectId: string) =>
    (await roadmapPhaseApi.list(projectId)).map((p) => ({ value: phaseStorageKey(p), label: p.name })),
} satisfies Record<string, (projectId: string) => Promise<PickOption[]>>;
