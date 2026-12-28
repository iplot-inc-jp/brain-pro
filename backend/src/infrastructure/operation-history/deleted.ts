import { Prisma } from '@prisma/client';
import { DELETED_MARKS, KEPT_MODELS } from '../persistence/prisma/soft-delete';
import type { RestorePlan } from './changes';
import { nameIn } from './read';
import { columnsOf, modelFields, referencesOf, table, writeOrder, type Db } from './schema';
import { createRows, dropMissingReferences } from './write';

/**
 * 削除した行を、isDeleted の印を付けて同じ表に残す。
 * いったん本当に消してから控えを入れ直すので、ほかの行からのつながりは、これまでの削除と同じように外れる。
 * 控えの id は元と変える。同じ id や同じ名前で作り直しても、ぶつからないようにするため。
 */
const MARK = '~deleted';
const NAMED = /~deleted:.*$/s;
type NewRow = RestorePlan['create'][number];

const copyId = (id: string) => (id.endsWith(MARK) ? id : id + MARK);
export const originalId = (id: string) => (id.endsWith(MARK) ? id.slice(0, -MARK.length) : id);

const indexes = new Map(
  Prisma.dmmf.datamodel.models.map((model) => [
    model.name.charAt(0).toLowerCase() + model.name.slice(1),
    [...model.uniqueFields.map((keys) => [...keys]), ...model.fields.filter((field) => field.isUnique).map((field) => [field.name])],
  ]),
);

/** 同じ値を2つ持てない列に、控えの目印を足す */
function freeUniques(model: string, id: string, data: Record<string, unknown>): Record<string, unknown> {
  const next = { ...data };
  const links = new Set(referencesOf(model).map((reference) => reference.key));
  for (const keys of indexes.get(model) ?? []) {
    if (keys.includes('id') || keys.some((key) => next[key] === null || next[key] === undefined)) continue;
    const field = modelFields(model).find((f) => f.type === 'String' && !links.has(f.name) && f.name !== 'projectId' && keys.includes(f.name));
    if (field && !NAMED.test(String(next[field.name]))) next[field.name] = `${String(next[field.name])}${MARK}:${id}`;
  }
  return next;
}

/** 控えの行から、元の id と名前を読む */
export function originalValues(model: string, data: Record<string, unknown>): Record<string, unknown> {
  const links = new Set(referencesOf(model).map((reference) => reference.key));
  return Object.fromEntries(
    Object.entries(data).map(([key, value]) => {
      if (typeof value !== 'string') return [key, value];
      return [key, key === 'id' || links.has(key) ? originalId(value) : value.replace(NAMED, '')];
    }),
  );
}

/** 消えた行から、残す控えを作る。made は同じ操作でできた行 */
export function deletedCopies(lost: NewRow[], made: { model: string; data: Record<string, unknown> }[], by: { at: Date; by: string | null }): NewRow[] {
  const replaced = new Set(made.map((row) => `${row.model}:${nameIn(row.data)}`));
  const kept = lost.filter(({ model, data }) => {
    if (!KEPT_MODELS.has(model)) return false;
    const name = nameIn(data);
    if (name && replaced.has(`${model}:${name}`)) return false;
    return columnsOf(model).every((key) => key in data || (DELETED_MARKS as readonly string[]).includes(key));
  });
  const gone = new Set(kept.map((row) => `${row.model}:${row.id}`));
  return kept.map(({ model, id, data }) => {
    const next = freeUniques(model, id, data);
    for (const { key, to } of referencesOf(model)) {
      const target = next[key];
      if (typeof target === 'string' && gone.has(`${to}:${target}`)) next[key] = copyId(target);
    }
    const marks = data.isDeleted === true ? {} : { isDeleted: true, deletedAt: by.at, deletedById: by.by };
    return { model, id: copyId(id), data: { ...next, ...marks, id: copyId(id) } };
  });
}

/** 消えた行の控えを書く。人が消したときは by にその人の id、API から消したときは null */
export async function keepDeleted(db: Db, lost: NewRow[], made: { model: string; data: Record<string, unknown> }[], by: string | null): Promise<void> {
  const copies = deletedCopies(lost, made, { at: new Date(), by });
  if (copies.length === 0) return;
  await forgetDeleted(db, copies);
  const { create } = await dropMissingReferences(db, { create: copies, update: [], remove: [], kept: 0 });
  await createRows(db, create);
}

/** 控えを消す。行を元に戻すときと、同じ行をもう一度消すとき */
export async function forgetDeleted(db: Db, rows: { model: string; id: string }[]): Promise<void> {
  const kept = rows.filter((row) => KEPT_MODELS.has(row.model));
  for (const model of writeOrder(kept.map((row) => row.model)).reverse()) {
    const ids = kept.filter((row) => row.model === model).map((row) => copyId(row.id));
    await table(db, model).deleteMany({ where: { id: { in: ids }, isDeleted: true } });
  }
}
