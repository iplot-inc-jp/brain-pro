import { useKeptState } from '@/components/history/page-history';
import type { DeletedItems } from '@/components/known/deleted-filter';
import { CHARTER_LISTS, type CharterList } from '@/lib/charter-lists';
import {
  CRITERION_FIELDS, GOAL_FIELDS, RESOURCE_STATES, SCOPE_FIELDS, SCOPE_KINDS,
  type CharterDeletedRow, type CharterTable,
} from '@/lib/charter-details';

const RESOURCE = [{ key: 'topic', label: '項目' }, ...RESOURCE_STATES];
const FIELDS: Record<CharterTable, readonly { key: string; label: string }[]> = {
  goals: GOAL_FIELDS,
  criteria: CRITERION_FIELDS,
  // 名前にする「項目」を、区分より前に置く
  scope: [SCOPE_FIELDS[1], SCOPE_FIELDS[2], SCOPE_FIELDS[0]],
  people: RESOURCE,
  assets: RESOURCE,
  money: RESOURCE,
  // 名前にする列（内容）を、区分や時期より前に置く
  ...(Object.fromEntries(
    CHARTER_LISTS.map(({ key, fields }) => [key, [...fields].sort((a, b) => Number(b.key === 'item') - Number(a.key === 'item'))]),
  ) as unknown as Record<CharterList, readonly { key: string; label: string }[]>),
};
const wordOf = (value: unknown) => SCOPE_KINDS.find((kind) => kind.value === value)?.label ?? (typeof value === 'string' ? value.trim() : '');
const dayOf = (iso: string) => (iso ? `${new Date(iso).toLocaleDateString('ja-JP')}に削除` : '削除済み');

/** 削除した行を、ほかの一覧と同じ「削除済み」の行にする。名前は、書いてある最初の欄 */
export function deletedItemOf({ table, deletedAt, row }: CharterDeletedRow) {
  const written = FIELDS[table].flatMap(({ key, label }) => (wordOf(row[key]) ? [{ label, value: wordOf(row[key]) }] : []));
  return { model: table, id: row.id, name: written[0]?.value ?? '（名称なし）', status: dayOf(deletedAt), details: written.slice(1) };
}

/** 背景・目的の表の「削除済み」。絞込はページで1つにし、表ごとにその表の分を出す。 */
export function useCharterDeleted(projectId: string, rows: readonly CharterDeletedRow[], restore: (table: CharterTable, id: string) => void) {
  const [shown, setShown] = useKeptState('deleted:charter', false);
  const of = (table?: CharterTable): DeletedItems => ({
    projectId,
    shown,
    setShown,
    items: rows.filter((row) => !table || row.table === table).map(deletedItemOf),
    error: null,
    onRestored: () => {},
    restore: async ({ model, id }) => restore(model as CharterTable, id),
  });
  return { shown, setShown, of, count: rows.length };
}
