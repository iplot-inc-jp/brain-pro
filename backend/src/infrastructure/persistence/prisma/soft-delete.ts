import { Prisma } from '@prisma/client';

/**
 * 削除した行は、消さずに isDeleted の印を付けて残す（AI が「人が削除したもの」を見分けるため）。
 * 印の付いた行を普段の読み込みから除くのは、ここで1か所にまとめて行う。
 * 削除した行を読みたいときだけ、where に isDeleted を書く。
 */
interface Field {
  name: string;
  type: string;
  kind: string;
  isList: boolean;
}
type Args = Record<string, unknown>;

const camel = (name: string) => name.charAt(0).toLowerCase() + name.slice(1);
const fields = new Map<string, Map<string, Field>>(
  Prisma.dmmf.datamodel.models.map((model) => [camel(model.name), new Map((model.fields as unknown as Field[]).map((f) => [f.name, f]))]),
);

/** 削除しても行を残す表 */
export const KEPT_MODELS: ReadonlySet<string> = new Set(
  Array.from(fields).flatMap(([model, own]) => (own.has('isDeleted') ? [model] : [])),
);
export const DELETED_MARKS = ['isDeleted', 'deletedAt', 'deletedById'] as const;

const isObject = (value: unknown): value is Args =>
  typeof value === 'object' && value !== null && !Array.isArray(value) && !(value instanceof Date);
const relation = (model: string, key: string) => {
  const field = fields.get(model)?.get(key);
  return field?.kind === 'object' ? { to: camel(field.type), isList: field.isList } : null;
};

/** 削除した行も含めて読む条件 */
export const withDeleted = (model: string, where: object): object =>
  KEPT_MODELS.has(model) ? { AND: [where, { OR: [{ isDeleted: true }, { isDeleted: false }] }] } : where;

function mentions(where: unknown): boolean {
  if (Array.isArray(where)) return where.some(mentions);
  if (!isObject(where)) return false;
  return 'isDeleted' in where || mentions(where.AND) || mentions(where.OR);
}

/** 条件の中の「つながりがある・無い」から、削除した行を除く */
function inside(model: string, where: unknown): unknown {
  if (Array.isArray(where)) return where.map((part) => inside(model, part));
  if (!isObject(where)) return where;
  return Object.fromEntries(
    Object.entries(where).map(([key, value]) => {
      if (key === 'AND' || key === 'OR' || key === 'NOT') return [key, inside(model, value)];
      const next = relation(model, key);
      if (!next || !isObject(value)) return [key, value];
      if (!next.isList) return [key, inside(next.to, value)];
      return [
        key,
        Object.fromEntries(
          Object.entries(value).map(([how, condition]) => {
            const seen = inside(next.to, condition) as Args;
            if (!KEPT_MODELS.has(next.to) || mentions(condition)) return [how, seen];
            return [how, how === 'every' ? { OR: [{ isDeleted: true }, seen] } : { ...seen, isDeleted: false }];
          }),
        ),
      ];
    }),
  );
}

const liveOnly = (model: string, where: unknown): Args => ({
  ...(inside(model, where ?? {}) as Args),
  ...(KEPT_MODELS.has(model) && !mentions(where) ? { isDeleted: false } : {}),
});

/** include・select の中で一緒に読む行から、削除した行を除く */
function related(model: string, shape: Args): Args {
  return Object.fromEntries(
    Object.entries(shape).map(([key, value]) => {
      if (key === '_count' && isObject(value) && isObject(value.select)) return [key, { ...value, select: related(model, value.select) }];
      const next = relation(model, key);
      if (!next || !value) return [key, value];
      const args = isObject(value) ? nested(next.to, value) : {};
      if (next.isList && KEPT_MODELS.has(next.to)) return [key, { ...args, where: liveOnly(next.to, args.where) }];
      return [key, isObject(value) ? args : value];
    }),
  );
}
function nested(model: string, args: Args): Args {
  const next = { ...args };
  if (isObject(next.where)) next.where = inside(model, next.where);
  if (isObject(next.include)) next.include = related(model, next.include);
  if (isObject(next.select)) next.select = related(model, next.select);
  return next;
}

/** Prisma に渡す条件に、「削除した行を除く」を足したもの */
export function hideDeleted(model: string, args: unknown): Args {
  const next = nested(model, isObject(args) ? args : {});
  if (KEPT_MODELS.has(model)) next.where = liveOnly(model, next.where);
  return next;
}

/** 読み込んだ行から、付いていない印（いつも同じ値）を外す */
export function tidyResult(model: string, args: unknown, result: unknown): unknown {
  if (Array.isArray(result)) {
    for (const row of result) tidyResult(model, args, row);
    return result;
  }
  if (!isObject(result)) return result;
  if (result.isDeleted === false) for (const key of DELETED_MARKS) delete result[key];
  const { include, select } = isObject(args) ? args : ({} as Args);
  for (const shape of [include, select]) {
    if (!isObject(shape)) continue;
    for (const [key, value] of Object.entries(shape)) {
      const next = value ? relation(model, key) : null;
      if (next) tidyResult(next.to, value, result[key]);
    }
  }
  return result;
}

/** 条件（where）で行を選ぶ操作。create・upsert は条件で選ばないので、一緒に読む行だけを見る */
const FILTERED = new Set([
  'findUnique', 'findUniqueOrThrow', 'findFirst', 'findFirstOrThrow', 'findMany', 'count', 'aggregate', 'groupBy',
  'update', 'updateMany', 'delete', 'deleteMany',
]);

export const softDeleteMiddleware: Prisma.Middleware = async (params, next) => {
  if (!params.model) return next(params);
  const model = camel(params.model);
  const args = FILTERED.has(params.action) ? hideDeleted(model, params.args) : params.args && nested(model, params.args);
  return tidyResult(model, args, await next({ ...params, args }));
};
