import { Prisma } from '@prisma/client';
import type { RestorePlan } from './changes';
import { modelFields, referencesOf, referrersOf, table, writeOrder, type Db } from './schema';

/** 記録（JSON）から DB へ書く形にする。日時は Date に、Json 列の空は DB の NULL に */
function toColumns(model: string, data: Record<string, unknown>): Record<string, unknown> {
  const types = new Map(modelFields(model).map((field) => [field.name, field.type]));
  return Object.fromEntries(
    Object.entries(data)
      .filter(([key]) => types.has(key))
      .map(([key, value]) => {
        const type = types.get(key);
        if (type === 'DateTime' && typeof value === 'string') return [key, new Date(value)];
        if (type === 'Json' && value === null) return [key, Prisma.DbNull];
        return [key, value];
      }),
  );
}

/**
 * 記録したあとに、つながり先（情報種別・画像など）が図の外で消されていることがある。
 * 空にできるつながりは空にし、できないものはその行をあきらめる。そうしないと、以後の⌘Z がすべて失敗する。
 */
export async function dropMissingReferences(db: Db, plan: RestorePlan): Promise<RestorePlan> {
  const created = new Set(plan.create.map((row) => `${row.model}:${row.id}`));
  const wanted = new Map<string, Set<string>>();
  const rows = [...plan.create, ...plan.update];
  for (const row of rows) {
    for (const { key, to } of referencesOf(row.model)) {
      const id = row.data[key];
      if (typeof id === 'string' && !created.has(`${to}:${id}`)) wanted.set(to, (wanted.get(to) ?? new Set()).add(id));
    }
  }
  const present = new Set(created);
  await Promise.all(
    Array.from(wanted, async ([model, ids]) => {
      const found = await table(db, model).findMany({ where: { id: { in: Array.from(ids) } }, select: { id: true } });
      for (const { id } of found) present.add(`${model}:${id}`);
    }),
  );

  let dropped = 0;
  const repair = <T extends { model: string; id: string; data: Record<string, unknown> }>(row: T): T[] => {
    const data = { ...row.data };
    for (const { key, to, optional } of referencesOf(row.model)) {
      const id = data[key];
      if (typeof id !== 'string' || present.has(`${to}:${id}`)) continue;
      if (!optional) {
        dropped += 1;
        present.delete(`${row.model}:${row.id}`);
        return [];
      }
      data[key] = null;
    }
    return [{ ...row, data }];
  };
  const create = plan.create.flatMap(repair);
  // 作れなかった行を指している行も、もう一度確かめる
  const createAgain = dropped > 0 ? create.flatMap(repair) : create;
  const update = plan.update.flatMap(repair);
  return { ...plan, create: createAgain, update, kept: plan.kept + dropped };
}

/** 同じ番号を2つ持てないもの。先に消すと付いているものまで消えるので、番号だけを空けておき、最後に消す */
const NUMBERED: Record<string, string> = { overviewMatrixAxis: 'axisIndex' };

/** 指される側から順に、行を作る */
export async function createRows(db: Db, rows: RestorePlan['create']): Promise<void> {
  for (const model of writeOrder(rows.map((row) => row.model))) {
    const data = rows.filter((row) => row.model === model).map((row) => toColumns(model, row.data));
    await table(db, model).createMany({ data });
  }
}

const updatable = (db: Db, model: string) => table(db, model) as unknown as { updateMany(args: object): Promise<unknown> };

/** 足す前に消すのは、ほかから指されない行（同じ組み合わせを2つ持てない紐付けなど）だけ。ほかは、つながりを移してから最後に消す */
export async function writePlan(db: Db, plan: RestorePlan): Promise<void> {
  const order = writeOrder([...plan.create, ...plan.remove].map((row) => row.model));
  const remove = async (first: boolean) => {
    for (const model of [...order].reverse()) {
      if ((referrersOf(model).length === 0) !== first) continue;
      const ids = plan.remove.filter((row) => row.model === model).map((row) => row.id);
      if (ids.length > 0) await table(db, model).deleteMany({ where: { id: { in: ids } } });
    }
  };
  await remove(true);
  for (const [index, row] of plan.remove.entries()) {
    const number = NUMBERED[row.model];
    if (number) await updatable(db, row.model).updateMany({ where: { id: row.id }, data: { [number]: -1 - index } });
  }
  await createRows(db, plan.create);
  for (const row of plan.update) {
    // 記録したあとに消えた行は、直せないのでそのままにする
    await updatable(db, row.model).updateMany({ where: { id: row.id }, data: toColumns(row.model, row.data) });
  }
  await remove(false);
}

const idsIn = (rows: { model: string; id: string }[]) => rows.filter((row) => row.model === 'attachment').map((row) => row.id);

/** 消す前に、ファイルの中身を控えておく（大きいので、DB の中だけで写す） */
export async function keepFiles(db: Db, rows: { model: string; id: string }[]): Promise<void> {
  const ids = idsIn(rows);
  if (ids.length === 0) return;
  await db.$executeRaw`
    INSERT INTO deleted_files (id, project_id, data)
    SELECT id, project_id, data FROM attachments WHERE id IN (${Prisma.join(ids)}) AND data IS NOT NULL
    ON CONFLICT (id) DO NOTHING`;
}

/** 作り直したファイルの行に、控えておいた中身を戻す */
export async function returnFiles(db: Db, rows: { model: string; id: string }[]): Promise<void> {
  const ids = idsIn(rows);
  if (ids.length === 0) return;
  await db.$executeRaw`
    UPDATE attachments SET data = kept.data FROM deleted_files kept
    WHERE attachments.id = kept.id AND attachments.id IN (${Prisma.join(ids)}) AND attachments.data IS NULL`;
}
