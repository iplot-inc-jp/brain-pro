import { randomUUID } from 'crypto';
import { Prisma } from '@prisma/client';

/**
 * spec 用のインメモリ Prisma（本番コードからは使わない）。
 *
 * schema.prisma（DMMF）どおりに @@unique・外部キー・onDelete を効かせ、Postgres の
 * 「1 文でも失敗したらトランザクション全体が中断し、以後の文は失敗、COMMIT しても保存されない」
 * 挙動と SAVEPOINT、実行時に作る部分索引（CREATE UNIQUE INDEX … WHERE …）を再現する。取り込み系の「成功と返したのに保存されていない」類の
 * 不具合を DB 無しで確かめるためのもの。
 */

type Row = Record<string, any>;
type Field = Prisma.DMMF.Field;

const lower = (s: string) => s[0].toLowerCase() + s.slice(1);
const MODELS = new Map(
  Prisma.dmmf.datamodel.models.map((m) => [lower(m.name), m] as const),
);
const ENUMS = new Map(
  Prisma.dmmf.datamodel.enums.map((e) => [e.name, new Set(e.values.map((v) => v.name))]),
);

function dbError(code: string, message: string, meta?: unknown): Error {
  return Object.assign(new Error(message), {
    name: 'PrismaClientKnownRequestError',
    code,
    meta,
    db: true,
  });
}

function validationError(message: string): Error {
  return Object.assign(new Error(message), { name: 'PrismaClientValidationError' });
}

export class FakePrisma {
  [model: string]: any;

  private data = new Map<string, Map<string, Row>>();
  private aborted = false;
  private inTx = false;
  private savepoints: Array<{ name: string; data: Map<string, Map<string, Row>> }> = [];
  private partialIndexes = new Map<string, { model: string; fields: string[]; covers: (r: Row) => boolean }>();
  /** 発行した文の数（SAVEPOINT を含む） */
  statements = 0;

  constructor() {
    for (const name of MODELS.keys()) {
      this.data.set(name, new Map());
      this[name] = this.delegate(name);
    }
  }

  /** 行を入れる（既定値は補う。必須列の漏れや列名の間違いはエラーにする）。 */
  seed(model: string, ...rows: Row[]): void {
    for (const r of rows) {
      this.validate(model, Object.fromEntries(Object.entries(r).filter(([, v]) => v !== null)), true);
      const full = this.withDefaults(model, r);
      this.tableOf(model).set(full.id, full);
    }
  }

  rows(model: string): Row[] {
    return [...this.tableOf(model).values()];
  }

  row(model: string, id: string): Row | undefined {
    return this.tableOf(model).get(id);
  }

  /** 今ある部分索引の名前 */
  indexNames(): string[] {
    return [...this.partialIndexes.keys()];
  }

  /** 部分索引を作る・消す文。該当しなければ false */
  private runIndexSql(sql: string): boolean {
    const drop = sql.match(/^DROP INDEX IF EXISTS "(\w+)"$/);
    if (drop) {
      this.partialIndexes.delete(drop[1]);
      return true;
    }
    const create = sql.match(/^CREATE UNIQUE INDEX IF NOT EXISTS "(\w+)" ON "(\w+)" \("(\w+)"\) WHERE (.+)$/);
    if (!create) return false;
    const [, name, table, column, where] = create;
    if (this.partialIndexes.has(name)) return true;
    const [model, m] = [...MODELS].find(([, x]) => x.dbName === table)!;
    const field = (dbName: string) => m.fields.find((f) => (f.dbName ?? f.name) === dbName)!.name;
    const tests = where.split(' AND ').map((part) => {
      const [, col, rule] = part.match(/^"(\w+)" (IS NULL|= false)$/)!;
      return (r: Row) => r[field(col)] === (rule === 'IS NULL' ? null : false);
    });
    const index = { model, fields: [field(column)], covers: (r: Row) => tests.every((t) => t(r)) };
    const keys = this.rows(model).filter(index.covers).map((r) => r[index.fields[0]]);
    if (new Set(keys).size !== keys.length) {
      throw dbError('P2010', `could not create unique index "${name}" (23505)`);
    }
    this.partialIndexes.set(name, index);
    return true;
  }

  async $executeRawUnsafe(sql: string): Promise<number> {
    this.statements++;
    if (this.runIndexSql(sql)) return 0;
    const m = sql.match(/^(SAVEPOINT|ROLLBACK TO SAVEPOINT|RELEASE SAVEPOINT) (\w+)$/);
    if (!m) throw new Error(`unsupported sql: ${sql}`);
    if (!this.inTx) throw dbError('P2010', 'SAVEPOINT can only be used in transaction blocks');
    if (m[1] === 'SAVEPOINT') {
      this.assertAlive();
      this.savepoints.push({ name: m[2], data: this.snapshot() });
      return 0;
    }
    let i = this.savepoints.length - 1;
    while (i >= 0 && this.savepoints[i].name !== m[2]) i--;
    if (i < 0) throw dbError('P2010', 'savepoint does not exist');
    if (m[1] === 'ROLLBACK TO SAVEPOINT') {
      this.data = this.savepoints[i].data;
      this.savepoints[i].data = this.snapshot();
      this.savepoints.length = i + 1;
      this.aborted = false;
    } else {
      this.assertAlive();
      this.savepoints.length = i;
    }
    return 0;
  }

  async $transaction<T>(arg: ((tx: this) => Promise<T>) | Promise<unknown>[]): Promise<any> {
    if (Array.isArray(arg)) return Promise.all(arg);
    const before = this.snapshot();
    this.inTx = true;
    this.aborted = false;
    this.savepoints = [];
    try {
      const out = await arg(this);
      // 中断中の COMMIT は ROLLBACK として扱われ、クライアントには成功が返る。
      if (this.aborted) this.data = before;
      return out;
    } catch (e) {
      this.data = before;
      throw e;
    } finally {
      this.inTx = false;
      this.aborted = false;
    }
  }

  // ---- 内部 ----

  private tableOf(model: string): Map<string, Row> {
    const t = this.data.get(model);
    if (!t) throw new Error(`unknown model ${model}`);
    return t;
  }

  private snapshot(): Map<string, Map<string, Row>> {
    return new Map(
      [...this.data].map(([k, t]) => [
        k,
        new Map([...t].map(([id, r]) => [id, { ...r }])),
      ]),
    );
  }

  private assertAlive(): void {
    if (this.inTx && this.aborted) {
      throw dbError('P2010', 'current transaction is aborted, commands ignored until end of transaction block (25P02)');
    }
  }

  private async run<T>(fn: () => T): Promise<T> {
    this.statements++;
    this.assertAlive();
    try {
      return fn();
    } catch (e) {
      if (this.inTx && (e as { db?: boolean }).db) this.aborted = true;
      throw e;
    }
  }

  private fields(model: string): readonly Field[] {
    return MODELS.get(model)!.fields;
  }

  private withDefaults(model: string, input: Row): Row {
    const out: Row = {};
    for (const f of this.fields(model)) {
      if (f.kind === 'object') continue;
      let v = input[f.name];
      if (v === undefined) {
        if (f.isUpdatedAt) v = new Date();
        else if (f.isList) v = [];
        else if (f.hasDefaultValue) {
          const d = f.default as any;
          if (d && typeof d === 'object' && !Array.isArray(d)) {
            v = d.name === 'now' ? new Date() : randomUUID();
          } else v = f.type === 'Json' ? JSON.parse(String(d)) : d;
        } else v = null;
      }
      if (v === Prisma.DbNull) v = null;
      if (f.type === 'DateTime' && typeof v === 'string') v = new Date(v);
      out[f.name] = v;
    }
    return out;
  }

  /** Prisma クライアント側の検証（DB には届かないのでトランザクションは中断しない）。 */
  private validate(model: string, data: Row, creating: boolean): void {
    const byName = new Map(this.fields(model).map((f) => [f.name, f]));
    for (const [k, v] of Object.entries(data)) {
      const f = byName.get(k);
      if (!f || f.kind === 'object') throw validationError(`Unknown argument \`${k}\`.`);
      if (v === undefined) continue;
      if (v === null && (f.type === 'Json' || f.isRequired)) {
        throw validationError(`Argument \`${k}\` must not be null.`);
      }
      if (v === null || v === Prisma.DbNull) continue;
      if (f.kind === 'enum' && !ENUMS.get(f.type)!.has(v)) {
        throw validationError(`Invalid value for argument \`${k}\`. Expected ${f.type}.`);
      }
      if (f.type === 'DateTime' && Number.isNaN(new Date(v).getTime())) {
        throw validationError(`Invalid value for argument \`${k}\`. Expected ISO-8601 DateTime.`);
      }
      const prim = { String: 'string', Int: 'number', Float: 'number', Boolean: 'boolean' } as Row;
      if (!creating && f.type === 'Int' && typeof v?.increment === 'number') continue;
      if (!f.isList && prim[f.type] && typeof v !== prim[f.type]) {
        throw validationError(`Argument \`${k}\`: Invalid value provided. Expected ${f.type}.`);
      }
    }
    if (!creating) return;
    for (const f of this.fields(model)) {
      if (f.kind === 'object' || !f.isRequired || f.hasDefaultValue || f.isUpdatedAt || f.isList) continue;
      if (data[f.name] === undefined) throw validationError(`Argument \`${f.name}\` is missing.`);
    }
  }

  /** 書き込んだ行の @@unique と外部キーを確かめる。 */
  private checkConstraints(model: string, rows: Row[]): void {
    const m = MODELS.get(model)!;
    const uniques = [
      ...m.uniqueFields.map((u) => [...u]),
      ...m.fields.filter((f) => f.isUnique).map((f) => [f.name]),
    ];
    for (const r of rows) {
      for (const index of this.partialIndexes.values()) {
        if (index.model !== model || !index.covers(r)) continue;
        const same = this.rows(model).some(
          (o) => o.id !== r.id && index.covers(o) && index.fields.every((k) => o[k] === r[k]),
        );
        if (same) throw dbError('P2002', 'Unique constraint failed', { target: index.fields });
      }
      for (const u of uniques) {
        if (u.some((k) => r[k] === null)) continue;
        for (const other of this.tableOf(model).values()) {
          if (other.id !== r.id && u.every((k) => other[k] === r[k])) {
            throw dbError('P2002', 'Unique constraint failed', { target: u });
          }
        }
      }
      for (const f of m.fields) {
        const from = f.relationFromFields;
        if (!from || from.length !== 1 || r[from[0]] === null) continue;
        if (!this.tableOf(lower(f.type)).has(r[from[0]])) {
          throw dbError('P2003', `Foreign key constraint failed on ${model}.${from[0]}`, { field_name: from[0] });
        }
      }
    }
  }

  private matches(model: string, row: Row, where: any): boolean {
    for (const [k, cond] of Object.entries(where ?? {}) as Array<[string, any]>) {
      if (cond === undefined) continue;
      if (k === 'AND') {
        if (![cond].flat().every((w: any) => this.matches(model, row, w))) return false;
        continue;
      }
      if (k === 'OR') {
        if (!cond.some((w: any) => this.matches(model, row, w))) return false;
        continue;
      }
      if (k === 'NOT') {
        if ([cond].flat().some((w: any) => this.matches(model, row, w))) return false;
        continue;
      }
      const f = this.fields(model).find((x) => x.name === k);
      if (!f) throw validationError(`Unknown argument \`${k}\`.`);
      if (f.kind === 'object') {
        const target = this.related(model, row, f);
        const list = Array.isArray(target) ? target : target ? [target] : [];
        if (f.isList && cond.none) {
          if (list.some((t) => this.matches(lower(f.type), t, cond.none))) return false;
          continue;
        }
        const inner = f.isList ? cond.some : cond;
        if (!list.some((t) => this.matches(lower(f.type), t, inner))) return false;
        continue;
      }
      if (cond === null || typeof cond !== 'object' || cond instanceof Date) {
        if (row[k] !== cond) return false;
        continue;
      }
      if ('in' in cond && !cond.in.includes(row[k])) return false;
      if ('notIn' in cond && cond.notIn.includes(row[k])) return false;
      if ('not' in cond) {
        if (cond.not === null && f.isRequired) {
          throw validationError(`Argument \`not\` must not be null.`);
        }
        if (row[k] === cond.not) return false;
      }
      if ('equals' in cond && row[k] !== cond.equals) return false;
      // Postgres と同じく、値の無い行は大小のどちらにも当てはまらない
      if ('lt' in cond && !(row[k] !== null && row[k] < cond.lt)) return false;
      if ('gt' in cond && !(row[k] !== null && row[k] > cond.gt)) return false;
    }
    return true;
  }

  private related(model: string, row: Row, f: Field): Row | Row[] | null {
    if (f.relationFromFields?.length) {
      const id = row[f.relationFromFields[0]];
      return id === null ? null : (this.tableOf(lower(f.type)).get(id) ?? null);
    }
    const target = lower(f.type);
    const back = this.fields(target).find(
      (x) => x.relationName === f.relationName && x.relationFromFields?.length,
    );
    if (!back) return f.isList ? [] : null;
    const list = this.rows(target).filter((r) => r[back.relationFromFields![0]] === row.id);
    return f.isList ? list : (list[0] ?? null);
  }

  private shape(model: string, row: Row, args: any): Row {
    const pick = args?.select ?? args?.include;
    const base: Row = args?.select ? {} : { ...row };
    for (const [k, v] of Object.entries(pick ?? {}) as Array<[string, any]>) {
      if (!v) continue;
      if (k === '_count') {
        base._count = Object.fromEntries(
          Object.keys(v.select).map((name) => {
            const rel = this.fields(model).find((x) => x.name === name)!;
            return [name, (this.related(model, row, rel) as Row[]).length];
          }),
        );
        continue;
      }
      const f = this.fields(model).find((x) => x.name === k);
      if (!f) throw validationError(`Unknown field \`${k}\`.`);
      if (f.kind !== 'object') {
        base[k] = row[k];
        continue;
      }
      const sub = typeof v === 'object' ? v : {};
      const target = lower(f.type);
      const rel = this.related(model, row, f);
      base[k] = Array.isArray(rel)
        ? this.query(target, rel, sub)
        : rel && this.shape(target, rel, sub);
    }
    return base;
  }

  private query(model: string, source: Row[], args: any): Row[] {
    let out = source.filter((r) => this.matches(model, r, args?.where));
    const order = [args?.orderBy ?? []].flat() as Row[];
    if (order.length > 0) {
      out = [...out].sort((a, b) => {
        for (const o of order) {
          const [k, dir] = Object.entries(o)[0] as [string, string];
          if (a[k] === b[k]) continue;
          return (a[k] < b[k] ? -1 : 1) * (dir === 'desc' ? -1 : 1);
        }
        return 0;
      });
    }
    if (args?.take) out = out.slice(0, args.take);
    return out.map((r) => this.shape(model, r, args));
  }

  private insert(model: string, inputs: Row[]): Row[] {
    for (const d of inputs) this.validate(model, d, true);
    const rows = inputs.map((d) => this.withDefaults(model, d));
    const t = this.tableOf(model);
    for (const r of rows) {
      if (t.has(r.id)) throw dbError('P2002', 'Unique constraint failed', { target: ['id'] });
      t.set(r.id, r);
    }
    try {
      this.checkConstraints(model, rows);
    } catch (e) {
      for (const r of rows) t.delete(r.id);
      throw e;
    }
    return rows;
  }

  private patch(model: string, rows: Row[], data: Row): void {
    this.validate(model, data, false);
    const before = rows.map((r) => ({ ...r }));
    for (const r of rows) {
      for (const [k, v] of Object.entries(data)) {
        if (v !== undefined) r[k] = v === Prisma.DbNull ? null : typeof v?.increment === 'number' ? r[k] + v.increment : v;
      }
    }
    try {
      this.checkConstraints(model, rows);
    } catch (e) {
      rows.forEach((r, i) => Object.assign(r, before[i]));
      throw e;
    }
  }

  /** onDelete（Cascade / SetNull）を schema.prisma どおりにたどって消す。 */
  private remove(model: string, id: string): void {
    if (!this.tableOf(model).delete(id)) return;
    for (const [name, m] of MODELS) {
      for (const f of m.fields) {
        const from = f.relationFromFields;
        if (!from?.length || lower(f.type) !== model) continue;
        for (const r of [...this.tableOf(name).values()]) {
          if (r[from[0]] !== id) continue;
          if (f.relationOnDelete === 'Cascade') this.remove(name, r.id);
          else if (f.relationOnDelete === 'SetNull') r[from[0]] = null;
          else throw dbError('P2003', `Foreign key constraint failed on ${name}.${from[0]}`);
        }
      }
    }
  }

  private delegate(model: string) {
    const find = (where: any) =>
      this.rows(model).filter((r) => this.matches(model, r, where));
    // { projectId_name: { projectId, name } } のような複合キー指定をほどく。
    const flat = (where: Row): Row => {
      const out: Row = {};
      for (const [k, v] of Object.entries(where)) {
        const known = this.fields(model).some((f) => f.name === k);
        if (known || ['AND', 'OR', 'NOT'].includes(k)) out[k] = v;
        else Object.assign(out, v);
      }
      return out;
    };
    const one = (where: any) => {
      const r = find(flat(where))[0];
      if (!r) throw Object.assign(dbError('P2025', 'Record not found'), { db: false });
      return r;
    };
    const api = {
      findMany: (args?: any) => this.run(() => this.query(model, this.rows(model), args)),
      findFirst: (args?: any) =>
        this.run(() => this.query(model, this.rows(model), args)[0] ?? null),
      findUnique: (args: any) =>
        this.run(
          () => this.query(model, this.rows(model), { ...args, where: flat(args.where) })[0] ?? null,
        ),
      count: (args?: any) => this.run(() => find(args?.where).length),
      create: (args: any) =>
        this.run(() => this.shape(model, this.insert(model, [args.data])[0], args)),
      createMany: (args: any) =>
        this.run(() => {
          const inputs = [args.data].flat();
          if (!args.skipDuplicates) return { count: this.insert(model, inputs).length };
          // ON CONFLICT DO NOTHING: 重なる行だけを飛ばす
          const added = inputs.filter((input: Row) => {
            try {
              return this.insert(model, [input]);
            } catch (e) {
              if ((e as { code?: string }).code === 'P2002') return false;
              throw e;
            }
          });
          return { count: added.length };
        }),
      update: (args: any) =>
        this.run(() => {
          const r = one(args.where);
          this.patch(model, [r], args.data);
          return this.shape(model, r, args);
        }),
      updateMany: (args: any) =>
        this.run(() => {
          const rows = find(args.where);
          this.patch(model, rows, args.data);
          return { count: rows.length };
        }),
      upsert: (args: any) =>
        this.run(() => {
          const r = find(flat(args.where))[0];
          if (!r) return this.shape(model, this.insert(model, [args.create])[0], args);
          this.patch(model, [r], args.update);
          return this.shape(model, r, args);
        }),
      delete: (args: any) =>
        this.run(() => {
          const r = one(args.where);
          this.remove(model, r.id);
          return r;
        }),
      deleteMany: (args?: any) =>
        this.run(() => {
          const rows = find(args?.where);
          for (const r of rows) this.remove(model, r.id);
          return { count: rows.length };
        }),
    };
    return api;
  }
}
