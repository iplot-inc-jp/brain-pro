import type { Row, Snapshot } from './changes';
import { DIAGRAMS, type DiagramTarget } from './diagrams';
import type { DiagramKind } from './routes';
import { withDeleted } from '../persistence/prisma/soft-delete';
import { columnsOf, inProject, modelFields, referrersOf, selectAll, table, type Db } from './schema';

/** 本文や画像を抱えていて、全部は読みたくない表。直す行と、新しくできた行だけを読む */
const HEAVY = new Set(['meetingOccurrence', 'knowledgeDocument', 'imageBoard', 'flowSnapshot']);

const plain = (rows: Row[]) => JSON.parse(JSON.stringify(rows)) as Row[];
export const NAME_KEYS = ['label', 'displayName', 'name', 'title', 'topic', 'area', 'measure', 'event', 'filename', 'caption', 'slug', 'businessArea', 'code'];

export function nameIn(row: Record<string, unknown> | null | undefined): string | null {
  for (const key of NAME_KEYS) {
    const value = row?.[key];
    if (typeof value === 'string' && value.trim()) return value;
  }
  return null;
}

export interface Reading {
  snapshot: Snapshot;
  /** 操作の文に使う名前（行の id → 名前） */
  names: Map<string, string>;
  /** 重い表に前からあった行の id。あとで、新しくできた行を見分ける */
  known: Record<string, string[]>;
}

/**
 * 図の行を読む。seen を渡すと、前に読んだ行も id で読む
 * （削除でつながりが外れた行は where に当たらなくなり、消えたように見えてしまうため）。
 */
export async function readDiagram(
  db: Db,
  kind: DiagramKind,
  target: DiagramTarget,
  seen?: Snapshot,
  narrow?: { model: string; id: string },
): Promise<Reading> {
  const names = new Map<string, string>();
  const snapshot: Snapshot = {};
  const specs = DIAGRAMS[kind].filter((spec) => !narrow || spec.model === narrow.model);
  const lists = await Promise.all(
    specs.map(({ model, where, only }) => {
      const mine = where(target);
      const ids = only ? (seen?.[model] ?? []).map((row) => row.id) : [];
      const base = ids.length > 0 ? { OR: [mine, { id: { in: ids } }] } : mine;
      const shown = NAME_KEYS.filter((key) => modelFields(model).some((field) => field.name === key));
      return table(db, model).findMany({
        where: narrow ? { AND: [base, { id: narrow.id }] } : base,
        ...(only ? { select: Object.fromEntries(['id', ...only, ...shown].map((key) => [key, true])) } : {}),
      });
    }),
  );
  specs.forEach(({ model, only }, index) => {
    const rows = plain(lists[index]);
    for (const row of rows) {
      const name = nameIn(row);
      if (name) names.set(row.id, name);
    }
    snapshot[model] = only
      ? rows.map((row) => Object.fromEntries(['id', ...only].map((key) => [key, row[key] ?? null])) as Row)
      : rows;
  });
  return { snapshot, names, known: {} };
}

/** 一覧の画面の行を読む。focus は、直す・消す行の id。before を渡すと、そのあとの状態として読む */
export async function readArea(db: Db, models: string[], projectId: string, focus: string[], before?: Reading): Promise<Reading> {
  const snapshot: Snapshot = {};
  const known: Record<string, string[]> = {};
  await Promise.all(
    models.map(async (model) => {
      const where = inProject(model, projectId);
      const rows = (condition: object) => table(db, model).findMany({ where: condition, select: selectAll(model) });
      if (!HEAVY.has(model)) {
        snapshot[model] = plain(await rows(where));
        return;
      }
      if (before) {
        snapshot[model] = plain(await rows({ AND: [where, { OR: [{ id: { in: focus } }, { id: { notIn: before.known[model] ?? [] } }] }] }));
        return;
      }
      const [ids, mine] = await Promise.all([
        table(db, model).findMany({ where, select: { id: true } }),
        focus.length > 0 ? rows({ AND: [where, { id: { in: focus } }] }) : [],
      ]);
      known[model] = ids.map((row) => row.id);
      snapshot[model] = plain(mine);
    }),
  );
  return { snapshot, names: namesOf(snapshot), known };
}

function namesOf(snapshot: Snapshot): Map<string, string> {
  const names = new Map<string, string>();
  for (const rows of Object.values(snapshot)) {
    for (const row of rows) {
      const name = nameIn(row);
      if (name) names.set(row.id, name);
    }
  }
  return names;
}

/**
 * その行を消すと変わる行。道連れで消える行はすべての列、つながりが外れるだけの行はその列だけを読む。
 * 起点の行そのものは含まない。
 */
export async function readDependents(db: Db, roots: Record<string, string[]>): Promise<Snapshot> {
  const whole = new Map<string, Map<string, Row>>();
  const loose = new Map<string, Map<string, Row>>();
  const visited = new Set(Object.entries(roots).flatMap(([model, ids]) => ids.map((id) => `${model}:${id}`)));
  let level = roots;
  while (Object.values(level).some((ids) => ids.length > 0)) {
    const next: Record<string, string[]> = {};
    const jobs = Object.entries(level).flatMap(([model, ids]) =>
      ids.length === 0 ? [] : referrersOf(model).map((from) => ({ ...from, ids })),
    );
    await Promise.all(
      jobs.map(async ({ model, key, cascades, ids }) => {
        const rows = plain(
          await table(db, model).findMany({
            // 前に消して控えにした行も、親と一緒に消える
            where: cascades ? withDeleted(model, { [key]: { in: ids } }) : { [key]: { in: ids } },
            select: cascades ? selectAll(model) : { id: true, [key]: true },
          }),
        );
        for (const row of rows) {
          if (visited.has(`${model}:${row.id}`)) continue;
          if (cascades) {
            visited.add(`${model}:${row.id}`);
            whole.set(model, (whole.get(model) ?? new Map()).set(row.id, row));
            (next[model] ??= []).push(row.id);
          } else {
            const list = loose.get(model) ?? new Map<string, Row>();
            loose.set(model, list.set(row.id, { ...list.get(row.id), ...row }));
          }
        }
      }),
    );
    level = next;
  }
  const snapshot: Snapshot = {};
  whole.forEach((rows, model) => (snapshot[model] = Array.from(rows.values())));
  loose.forEach((rows, model) => {
    const left = Array.from(rows.values()).filter((row) => !visited.has(`${model}:${row.id}`));
    if (left.length > 0) snapshot[model] = [...(snapshot[model] ?? []), ...left];
  });
  return snapshot;
}

/** 前に読んだのと同じ行を、同じ列でもう一度読む。deleted は、消して控えにした行も読むとき */
export async function readSame(db: Db, before: Snapshot, deleted = false): Promise<Snapshot> {
  const after: Snapshot = {};
  await Promise.all(
    Object.entries(before).map(async ([model, rows]) => {
      const groups = new Map<string, string[]>();
      for (const row of rows) {
        const columns = Object.keys(row).sort().join();
        groups.set(columns, [...(groups.get(columns) ?? []), row.id]);
      }
      const lists = await Promise.all(
        Array.from(groups, ([columns, ids]) =>
          table(db, model).findMany({
            where: deleted ? withDeleted(model, { id: { in: ids } }) : { id: { in: ids } },
            select: Object.fromEntries(columns.split(',').map((key) => [key, true])),
          }),
        ),
      );
      after[model] = plain(lists.flat());
    }),
  );
  return after;
}

/** 2つの読み取りを合わせる。同じ行があれば、列の多いほうを残す */
export function combine(a: Snapshot, b: Snapshot): Snapshot {
  const merged: Snapshot = { ...a };
  for (const [model, rows] of Object.entries(b)) {
    const have = new Set((a[model] ?? []).map((row) => row.id));
    merged[model] = [...(a[model] ?? []), ...rows.filter((row) => !have.has(row.id))];
  }
  return merged;
}

/** 記録にある行の、いまの値。変わった列だけを読む（できた・消えた行は、すべての列） */
export async function readCurrent(db: Db, changes: { model: string; id: string; before: object | null; after: object | null }[]): Promise<Snapshot> {
  const wanted: Snapshot = {};
  for (const { model, id, before, after } of changes) {
    const all = before === null || after === null;
    const have = new Set(columnsOf(model));
    const keys = all ? columnsOf(model) : Object.keys(after).filter((key) => have.has(key));
    (wanted[model] ??= []).push(Object.fromEntries(['id', ...keys].map((key) => [key, null])) as Row);
    wanted[model][wanted[model].length - 1].id = id;
  }
  return readSame(db, wanted);
}
