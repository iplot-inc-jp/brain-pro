import { Prisma, type PrismaClient } from '@prisma/client';
import type { Row } from './changes';

export type Db = Omit<PrismaClient, '$connect' | '$disconnect' | '$on' | '$transaction' | '$use' | '$extends'>;

interface Delegate {
  findMany(args: object): Promise<Row[]>;
  createMany(args: object): Promise<unknown>;
  update(args: object): Promise<unknown>;
  deleteMany(args: object): Promise<unknown>;
}
export const table = (db: Db, model: string) => (db as unknown as Record<string, Delegate>)[model];

interface Field {
  name: string;
  kind: string;
  type: string;
  isRequired: boolean;
  isList: boolean;
  relationFromFields?: readonly string[];
  relationOnDelete?: string;
}
const camel = (name: string) => name.charAt(0).toLowerCase() + name.slice(1);
const fieldsOf = new Map<string, readonly Field[]>(
  Prisma.dmmf.datamodel.models.map((model) => [camel(model.name), model.fields as readonly Field[]]),
);
export const modelFields = (model: string): readonly Field[] => fieldsOf.get(model) ?? [];

/** 読み書きする列。ファイルの中身（Bytes）は大きいので、ここでは扱わない */
export const columnsOf = (model: string): string[] =>
  modelFields(model).filter((field) => field.kind !== 'object' && field.type !== 'Bytes').map((field) => field.name);
export const selectAll = (model: string): Record<string, true> =>
  Object.fromEntries(columnsOf(model).map((name) => [name, true as const]));

export interface Reference {
  /** 相手の id を持つ列 */
  key: string;
  to: string;
  /** その列を空にできるか */
  optional: boolean;
  /** 相手が消えると、この行も消えるか */
  cascades: boolean;
}

/** その行が指している相手。projectId と組になった参照は、id のほうだけを見る */
export function referencesOf(model: string): Reference[] {
  return modelFields(model).flatMap((field) => {
    const own = (field.relationFromFields ?? []).filter((key, _, all) => all.length === 1 || key !== 'projectId');
    if (own.length !== 1) return [];
    return [{
      key: own[0],
      to: camel(field.type),
      optional: !field.isRequired,
      cascades: field.relationOnDelete === 'Cascade' || field.isRequired,
    }];
  });
}

const referrers = new Map<string, (Reference & { model: string })[]>();
for (const model of Array.from(fieldsOf.keys())) {
  for (const reference of referencesOf(model)) {
    referrers.set(reference.to, [...(referrers.get(reference.to) ?? []), { ...reference, model }]);
  }
}
/** その行を指している側 */
export const referrersOf = (model: string) => referrers.get(model) ?? [];

/** その行がどのプロジェクトのものかを絞る条件。projectId を持たない表は、親をたどる */
export function inProject(model: string, projectId: string): object {
  if (model === 'project') return { id: projectId };
  if (modelFields(model).some((field) => field.name === 'projectId')) return { projectId };
  for (const field of modelFields(model)) {
    if (field.relationFromFields?.length === 1 && field.isRequired) return { [field.name]: inProject(camel(field.type), projectId) };
  }
  throw new Error(`${model} はプロジェクトの中の表ではありません`);
}

/** 指される側が先に来る順。この順に作り、逆の順に消す */
export function writeOrder(models: Iterable<string>): string[] {
  const wanted = new Set(models);
  const order: string[] = [];
  const seen = new Set<string>();
  const visit = (model: string) => {
    if (seen.has(model)) return;
    seen.add(model);
    for (const { to } of referencesOf(model)) if (to !== 'project') visit(to);
    if (wanted.has(model)) order.push(model);
  };
  for (const model of Array.from(wanted)) visit(model);
  return order;
}
