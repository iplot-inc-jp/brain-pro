import { randomUUID } from 'crypto';
import { Prisma } from '@prisma/client';
import { deleteGeneratedDfdNodes } from '../persistence/generated-dfd-nodes';

/**
 * プロジェクトバンドル（全体 / section 単位）の取り込みエンジン。
 *
 * ProjectBundleService から「どのモデルを・どの順で・どの FK を」を受け取り、
 * 1 トランザクションの中で実際に書き込む。設計の要点:
 *
 *  - replace は「全削除→作り直し」ではなく **差分適用**。同じ id（無ければ @@unique の値）が
 *    取り込み先にあればその行を更新し、ファイルに無い行だけを削除する。id が変わらないので、
 *    ファイルに含まれない機能からの紐づけや添付ファイルが巻き添えで消えない。
 *  - keepOnReplace のモデル（添付ファイル）は行もファイル本体も削除しない。
 *  - 書き込みは SAVEPOINT で囲み、失敗した行だけを取り消す。Postgres は 1 文でも失敗すると
 *    トランザクション全体が中断し、以後の文も COMMIT も効かないため、囲まずに握りつぶすと
 *    「件数は返るのに 1 件も保存されていない」状態になる。
 *  - 数千行でも終わるよう createMany でまとめて書き、失敗したときだけ半分ずつに割って
 *    問題の行を特定する。
 */

export type ImportMode = 'replace' | 'merge';
export type BundleRow = Record<string, unknown>;

/** FkSpec.target の特別値: 参照先がプロジェクト自身。 */
export const PROJECT_REF = '__project__';

/**
 * FK 列の宣言。
 *  - field: バンドル Row 中の列名（= Prisma フィールド名）
 *  - required: true なら解決失敗時に行を skip、false なら null を入れて続行
 *  - target: 参照先モデル。列名だけで決まらない場合（種別で参照先が変わる列など）に指定する。
 *            関数が null を返したら「参照ではない」とみなし、値をそのまま使う。
 *  - keepOnUpdate: 既存行を更新するときはこの列に触れない（参照先がバンドル対象外の列）
 *  - needsBody: 本体（ファイル）まで取り込めた参照先でなければ行を skip する。値は警告文（{n} は件数）
 */
export interface FkSpec {
  field: string;
  required: boolean;
  target?: string | ((row: BundleRow) => string | null);
  keepOnUpdate?: boolean;
  needsBody?: string;
}

/**
 * 1 モデルの import 仕様。
 *  - model: Prisma デリゲート名（prisma[model]）
 *  - fks: 再マップ対象の FK 列（projectId は別途 targetProjectId へ固定で再マップ）
 *  - deferredFks: 第1パスでは null にし、全行 create 後の第2パスで UPDATE する自己/相互参照 FK
 *  - includeProjectId: projectId 列を持つか（true=targetProjectId を入れる）
 *  - uniqueBy: 既存行の検索キー（projectId 以外の @@unique 列）。merge の get-or-create と、
 *              replace で id が一致しない行の突き合わせに使う。
 *  - uniqueNullMatches: uniqueBy の値が null のとき「null 同士は同じ行」とみなすか。
 *              既定(false)は DB と同じく null を別物として扱う（＝既存行を探さない）。
 *  - matchById: merge でも、同じ id の行が取り込み先にあれば流用する（重複を作らない）
 *  - matchByIdWithin: 親を指す列。merge でも、同じ id の行が同じ親の中にあれば流用する
 *              （流用した親に、中身をもう一度足さない）
 *  - idOnlyIf: 真偽の列。true の行は uniqueBy で突き合わせず、id だけで突き合わせる（merge も同じ）
 *  - keepOnReplace: replace でも行を削除しない
 *  - updateOmit: 既存行を更新するときに触れない列
 *  - keyRemap: 「キーが id の JSON」列（例: BusinessFlow.laneHeights = { [roleId]: 高さ }）
 *  - jsonShapes: 形が決まっている JSON 列。normalize で決めた形だけを残し、schema を JSON Schema に載せる。
 *              中に他モデルの id を持つなら refs に書く（collect で集め、replace で読み替える）
 *  - fillEmptyOnMerge: merge で既存行があったとき、その行の空いている列だけをファイルの値で埋める。
 *              記入済みの列は変えない。値は列ごとのまとめ方（JSON 列など。無い列は「空なら入れる」）。
 *              1 案件 1 行のモデルは、行があるだけで取り込みを丸ごと捨てると中身が黙って消えるため。
 *  - prepareCreate: 新規作成するデータの最終調整。取り込めない内容があれば警告文を返す
 *              （{n} は件数に置き換わる）
 *  - refField: 取り込み元の番号を持つ列。ファイルでは `ref` と書く。同じ番号の行が取り込み先に
 *              あれば merge でも更新する（ファイルにある項目だけ）。ref があれば id は省ける。
 *  - sameKeyNote: merge で、番号の違う行が uniqueBy で既存の行とぶつかったときに出す警告文
 *              （{n} は件数、{key} は uniqueBy の値）
 *  - normalizeRow / exportRow: 読み込んだ直後・書き出す直前の行の整形
 *  - rowSchema: JSON Schema に載せる項目の説明
 */
export interface ModelSpec {
  model: string;
  fks?: FkSpec[];
  deferredFks?: string[];
  includeProjectId?: boolean;
  uniqueBy?: string[];
  uniqueNullMatches?: boolean;
  matchById?: boolean;
  matchByIdWithin?: string;
  idOnlyIf?: string;
  keepOnReplace?: boolean;
  updateOmit?: string[];
  keyRemap?: Array<{ field: string; target: string }>;
  jsonShapes?: Record<
    string,
    {
      normalize: (raw: unknown) => unknown;
      schema: Record<string, unknown>;
      refs?: Array<{
        target: string;
        collect: (value: unknown) => string[];
        replace: (value: unknown, ids: ReadonlyMap<string, string>) => unknown;
      }>;
    }
  >;
  fillEmptyOnMerge?: Record<
    string,
    (current: unknown, incoming: unknown) => unknown
  >;
  prepareCreate?: (data: BundleRow, newId: string) => string | null;
  refField?: string;
  sameKeyNote?: string;
  normalizeRow?: (row: BundleRow, warn: (key: string, text: string) => void) => BundleRow;
  exportRow?: (row: BundleRow) => BundleRow;
  rowSchema?: Record<string, unknown>;
}

/** 行の、取り込み元の番号。無ければ null。 */
export function rowRef(spec: ModelSpec, row: BundleRow): string | null {
  if (!spec.refField) return null;
  const value = row.ref ?? row[spec.refField];
  if (typeof value !== 'string' && typeof value !== 'number') return null;
  return String(value).trim() || null;
}

/** 書き出す行。DB の列名（externalRef）ではなく、取り込みファイルの名前（ref）で出す。 */
export function toExportRow(spec: ModelSpec, row: BundleRow): BundleRow {
  const out = spec.exportRow?.(row) ?? row;
  if (!spec.refField) return out;
  const { [spec.refField]: ref, ...rest } = out;
  return { ...rest, ref: ref ?? null };
}

export interface ModelInput {
  spec: ModelSpec;
  /** 警告文に使う機能名 */
  label: string;
  rows: BundleRow[];
}

/** 取り込み対象のモデルを、取り込み対象「外」のモデルから参照している列。 */
export interface DependentRef {
  label: string;
  model: string;
  field: string;
}

export interface ImportDeps {
  projectId: string;
  mode: ImportMode;
  /** プロジェクトで絞る where */
  where: (model: string) => Record<string, unknown>;
  /** FK 列の参照先モデル（列名規約 + モデル別の上書き） */
  fkTarget: (model: string, field: string) => string | null;
  /** このモデルを参照している、ファイルに含まれないモデルの列 */
  dependents: (model: string) => DependentRef[];
  /** 読み込むときの select（重い列を外す） */
  select: (model: string) => Record<string, boolean> | undefined;
  /** 添付ファイルの仕様。ファイルに含まれない場合も、連鎖削除から本体を守るために使う。 */
  attachmentSpec?: ModelSpec;
}

/** 1 トランザクションで使う Prisma の最小形（any を避けつつ動的に触るための薄い型）。 */
export interface PrismaDelegate {
  findMany(args?: unknown): Promise<unknown[]>;
  findFirst(args?: unknown): Promise<unknown>;
  count(args?: unknown): Promise<number>;
  createMany(args: unknown): Promise<{ count: number }>;
  updateMany(args: unknown): Promise<{ count: number }>;
  deleteMany(args?: unknown): Promise<{ count: number }>;
}

export interface ImportTx {
  $executeRawUnsafe(sql: string): Promise<unknown>;
}

export function delegateOf(client: unknown, model: string): PrismaDelegate {
  const delegate = (client as Record<string, PrismaDelegate>)[model];
  if (!delegate) throw new Error(`Unknown Prisma model delegate: ${model}`);
  return delegate;
}

// ---- 警告 -------------------------------------------------------------------

const MAX_WARNINGS = 50;

/** 同じ種類の警告を 1 行にまとめる（数千行の失敗で本当に大事な警告が埋もれないように）。 */
export class ImportWarnings {
  private readonly items = new Map<
    string,
    { count: number; render: (count: number) => string }
  >();

  add(key: string, render: (count: number) => string, count = 1): void {
    const found = this.items.get(key);
    if (found) found.count += count;
    else this.items.set(key, { count, render });
  }

  list(): string[] {
    const all = [...this.items.values()].map((i) => i.render(i.count));
    if (all.length <= MAX_WARNINGS) return all;
    return [
      ...all.slice(0, MAX_WARNINGS - 1),
      `ほか ${all.length - MAX_WARNINGS + 1} 種類の警告があります`,
    ];
  }
}

// ---- 値の変換・比較（純粋関数） ------------------------------------------------

interface FieldMeta {
  type: string;
  isRequired: boolean;
  isList: boolean;
  hasDefault: boolean;
}

const fieldMetaCache = new Map<string, Map<string, FieldMeta>>();

/** モデルの実カラム（リレーションを除く）の情報を DMMF から引く。 */
export function scalarFields(model: string): Map<string, FieldMeta> {
  const cached = fieldMetaCache.get(model);
  if (cached) return cached;
  const dm = Prisma.dmmf.datamodel.models.find(
    (m) => m.name[0].toLowerCase() + m.name.slice(1) === model,
  );
  const map = new Map<string, FieldMeta>();
  for (const f of dm?.fields ?? []) {
    if (f.kind === 'object') continue;
    map.set(f.name, {
      type: f.type,
      isRequired: f.isRequired,
      isList: f.isList,
      hasDefault: f.hasDefaultValue,
    });
  }
  fieldMetaCache.set(model, map);
  return map;
}

const isBlank = (v: unknown): boolean =>
  v === null || v === undefined || (typeof v === 'string' && v.trim() === '');

/** キー順に依存しない文字列化（jsonb は保存時にキーの順序が変わる）。 */
function stableStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value) ?? 'null';
  }
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  const obj = value as Record<string, unknown>;
  return `{${Object.keys(obj)
    .filter((k) => obj[k] !== undefined)
    .sort()
    .map((k) => `${JSON.stringify(k)}:${stableStringify(obj[k])}`)
    .join(',')}}`;
}

/** DB の値とファイル（JSON）の値が同じか。日時は ISO 文字列 / Date の表記差を無視する。 */
export function sameValue(type: string, a: unknown, b: unknown): boolean {
  return canonical(type, a) === canonical(type, b);
}

function canonical(type: string, v: unknown): string {
  if (v === undefined || v === null || v === Prisma.DbNull) return 'null';
  if (type === 'DateTime') {
    const t = new Date(v as string | Date).getTime();
    return Number.isNaN(t) ? `invalid:${String(v)}` : String(t);
  }
  return stableStringify(v);
}

function toIsoDate(value: unknown): string | null {
  if (typeof value !== 'string' && !(value instanceof Date)) return null;
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

const REUSABLE_ID =
  /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|c[a-z0-9]{20,30})$/i;

/** この DB で採番された形の id か（AI が付けた "role-1" 等は使い回さず採番し直す）。 */
export function isReusableId(id: string): boolean {
  return REUSABLE_ID.test(id);
}

/** 行単位の失敗として扱ってはいけない（取り込み全体を失敗させる）エラーか。 */
function isFatal(e: unknown): boolean {
  const code = (e as { code?: unknown })?.code;
  if (typeof code === 'string') {
    // P1xxx=接続 / P2024=接続プール / P2028=トランザクション終了・期限切れ
    if (/^P1\d{3}$/.test(code) || code === 'P2024' || code === 'P2028') return true;
  }
  const name = (e as Error)?.name ?? '';
  return (
    name === 'PrismaClientInitializationError' ||
    name === 'PrismaClientRustPanicError'
  );
}

/** 行を保存できなかった理由を日本語にする。 */
export function describeRowError(e: unknown): string {
  const err = e as { code?: string; meta?: Record<string, unknown>; message?: string };
  if (err?.code === 'P2002') {
    const target = err.meta?.target;
    const fields = Array.isArray(target) ? target.join(', ') : String(target ?? '');
    return `同じ値のデータがすでにあります${fields ? `（${fields}）` : ''}`;
  }
  if (err?.code === 'P2003') return '参照先のデータが見つかりません';
  const message = String(err?.message ?? e);
  // Prisma が番号を付けないエラーは、内部の英語がそのまま入っているので読み替える。
  if (message.includes('ConnectorError(')) {
    const sqlState = /code: "(\w{5})"/.exec(message)?.[1];
    if (sqlState === '22021' || sqlState === '22P05') return '保存できない文字が含まれています';
    if (sqlState === '22003' || message.includes('Unable to fit integer')) return '数値が大きすぎます';
    if (sqlState === '22007' || sqlState === '22008') return '日付が正しくありません';
    return `データベースに保存できない値です${sqlState ? `（コード ${sqlState}）` : ''}`;
  }
  const argument = /Invalid value for argument `(\w+)`/.exec(message)?.[1];
  if (argument) return `「${argument}」の値が正しくありません`;
  const last =
    message
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean)
      .pop() ?? '';
  return `値が正しくありません（${last.slice(0, 160)}）`;
}

function chunks<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

// ---- 本体 -------------------------------------------------------------------

/** createMany / 一括更新 1 回あたりの行数 */
const WRITE_CHUNK = 200;
/** IN 句 1 回あたりの id 数 */
const ID_CHUNK = 5000;

/** ファイルの 1 行をどの行として保存するか。 */
interface RowPlan {
  row: BundleRow;
  oldId: string;
  newId: string;
  /** 更新する既存行（replace と、merge で ref が同じ行・fillEmptyOnMerge） */
  existing?: BundleRow;
  /** 既存行の空いている列だけを埋める（merge の fillEmptyOnMerge） */
  fillOnly?: boolean;
  /** 既存行を流用し、書き込まない（merge） */
  reuseOnly?: boolean;
  /** 新規作成できたときに出す警告（prepareCreate の戻り値） */
  note?: string;
}

interface ModelPlan {
  input: ModelInput;
  rows: RowPlan[];
  /** replace で読み込んだ既存行 */
  existing: BundleRow[];
  /** 保存できた行（第2パスの対象） */
  saved: RowPlan[];
}

export class BundleImporter {
  /** モデル -> 旧 id -> 新 id */
  private readonly idMap = new Map<string, Map<string, string>>();
  /** モデル -> 取り込み先プロジェクトに今ある id */
  private readonly idsInProject = new Map<string, Set<string>>();
  /** 情報だけで本体の無い行（prepareCreate が警告を返した行）の新しい id */
  private readonly withoutBody = new Set<string>();
  private readonly counts: Record<string, number> = {};
  /** merge で、ref が同じため更新した行の件数 */
  readonly updated: Record<string, number> = {};

  constructor(
    private readonly tx: ImportTx,
    private readonly deps: ImportDeps,
    readonly warnings: ImportWarnings,
  ) {}

  /** inputs は依存順。戻り値はモデルごとの件数（replace=反映した行 / merge=追加した行）。 */
  async run(inputs: ModelInput[]): Promise<Record<string, number>> {
    const plans: ModelPlan[] = [];
    for (const input of inputs) plans.push(await this.planModel(input));

    if (this.deps.mode === 'replace') await this.deleteMissing(plans);

    for (const plan of plans) await this.writeModel(plan);
    for (const plan of plans) await this.writeDeferred(plan);
    return this.counts;
  }

  private table(model: string): PrismaDelegate {
    return delegateOf(this.tx, model);
  }

  // ---- 計画: ファイルの行と既存行の突き合わせ ----

  private async planModel(input: ModelInput): Promise<ModelPlan> {
    const { spec, label } = input;
    const { model } = spec;
    const rows = input.rows.map((row) => this.prepareRow(input, row));
    const replace = this.deps.mode === 'replace';
    const map = new Map<string, string>();
    this.idMap.set(model, map);

    const existing = await this.loadExisting(spec);
    const byId = new Map(existing.map((r) => [r.id as string, r]));
    const claimed = new Set<string>();
    const planned: RowPlan[] = [];
    const rest: Array<{ row: BundleRow; oldId: string }> = [];
    const seen = new Set<string>();
    const byRef = await this.matchRefs(input, rows, existing);

    for (const row of rows) {
      const ref = rowRef(spec, row);
      const refHit = ref !== null ? byRef.get(ref) : undefined;
      if (refHit && refHit.first !== row) {
        this.warnSameKey(input, row);
        // 紐づけは先の行に寄せる
        if (typeof row.id === 'string' && refHit.newId) map.set(row.id, refHit.newId);
        continue;
      }
      const oldId = row.id;
      if (typeof oldId !== 'string' || !oldId) {
        this.warnings.add(
          `noid:${model}`,
          (n) => `${label}: id の無い行を ${n} 件スキップしました（${model}）`,
        );
        continue;
      }
      if (seen.has(oldId)) {
        this.warnings.add(
          `dupid:${model}`,
          (n) => `${label}: ファイル内で id が重複している行を ${n} 件スキップしました（${model}）`,
        );
        continue;
      }
      seen.add(oldId);
      if (refHit?.existing) {
        claimed.add(refHit.newId!);
        map.set(oldId, refHit.newId!);
        planned.push({ row, oldId, newId: refHit.newId!, existing: refHit.existing });
        continue;
      }
      const same = byId.get(oldId);
      if (same && (replace || (await this.reusesSameId(spec, row, same)))) {
        claimed.add(oldId);
        map.set(oldId, oldId);
        planned.push(
          replace
            ? { row, oldId, newId: oldId, existing: same }
            : { row, oldId, newId: oldId, reuseOnly: true },
        );
      } else {
        rest.push({ row, oldId });
      }
    }

    // id で見つからない行は @@unique の値で突き合わせる。
    const byKey = new Map<string, { id: string; row?: BundleRow }>();
    if (this.hasUniqueKey(spec)) {
      for (const r of existing) {
        if (claimed.has(r.id as string)) continue;
        const key = await this.uniqueKey(spec, r, false);
        if (key !== null) byKey.set(key, { id: r.id as string, row: r });
      }
    }
    const fresh: Array<{ row: BundleRow; oldId: string }> = [];
    const reusable = replace && !spec.keepOnReplace;
    const freeIds = reusable
      ? await this.findFreeIds(model, rest.map((r) => r.oldId))
      : new Set<string>();
    for (const item of rest) {
      const key = this.hasUniqueKey(spec)
        ? await this.uniqueKey(spec, item.row, true)
        : null;
      const hit = key !== null ? byKey.get(key) : undefined;
      if (hit) {
        map.set(item.oldId, hit.id);
        const fillOnly = !replace && !!spec.fillEmptyOnMerge;
        if (hit.row && (replace || fillOnly) && !claimed.has(hit.id)) {
          claimed.add(hit.id);
          planned.push({ ...item, newId: hit.id, existing: hit.row, fillOnly });
        } else if (!hit.row || replace) {
          // 取り込み先の行の使い回し（merge）ではなく、ファイルの中どうしで重なった行。
          this.warnSameKey(input, item.row);
        } else if (spec.sameKeyNote && rowRef(spec, item.row) !== null) {
          const note = spec.sameKeyNote.replace('{key}', (JSON.parse(key!) as unknown[]).join(' / '));
          this.warnings.add(`existskey:${model}`, (n) => `${label}: ${note.replace('{n}', String(n))}`);
        }
        continue;
      }
      const newId = freeIds.has(item.oldId) ? item.oldId : randomUUID();
      map.set(item.oldId, newId);
      const refSelf = byRef.get(rowRef(spec, item.row) ?? '');
      if (refSelf) refSelf.newId = newId;
      // 同じ値の行がファイル内に 2 回出てきたら、2 回目は 1 回目に寄せる。
      if (key !== null) byKey.set(key, { id: newId });
      planned.push({ ...item, newId });
      fresh.push(item);
    }

    return { input, rows: planned, existing, saved: [] };
  }

  /** 読み込んだ行を整える。`ref` を列に移し、id が無ければ ref から仮の id を作る。 */
  private prepareRow(input: ModelInput, raw: BundleRow): BundleRow {
    const { spec, label } = input;
    if (!spec.refField && !spec.normalizeRow) return raw;
    const ref = rowRef(spec, raw);
    let row = { ...raw };
    if (spec.refField) {
      if ('ref' in row || spec.refField in row) row[spec.refField] = ref;
      delete row.ref;
      if (!row.id && ref !== null) row.id = `ref:${ref}`;
    }
    row =
      spec.normalizeRow?.(row, (key, text) =>
        this.warnings.add(`value:${spec.model}.${key}`, (n) => `${label}: ${text.replace('{n}', String(n))}`),
      ) ?? row;
    return row;
  }

  /** ref ごとに、ファイルで最初の行と、取り込み先にある同じ ref の行を引けるようにする。 */
  private async matchRefs(
    { spec }: ModelInput,
    rows: BundleRow[],
    existing: BundleRow[],
  ): Promise<Map<string, { first: BundleRow; newId?: string; existing?: BundleRow }>> {
    const out = new Map<string, { first: BundleRow; newId?: string; existing?: BundleRow }>();
    if (!spec.refField) return out;
    for (const row of rows) {
      const ref = rowRef(spec, row);
      if (ref !== null && !out.has(ref)) out.set(ref, { first: row });
    }
    const hits = existing.filter((r) => out.has(String(r[spec.refField!] ?? '')));
    // merge の既存行は突き合わせに使う列しか読んでいないので、更新する行だけ全部の列を読む。
    let full = hits;
    if (this.deps.mode === 'merge') {
      full = [];
      const select = this.deps.select(spec.model);
      for (const part of chunks(hits, ID_CHUNK)) {
        full.push(
          ...((await this.table(spec.model).findMany({
            where: { id: { in: part.map((r) => r.id) } },
            ...(select ? { select } : {}),
          })) as BundleRow[]),
        );
      }
    }
    for (const r of full) {
      const hit = out.get(String(r[spec.refField]))!;
      hit.newId ??= r.id as string;
      hit.existing ??= r;
    }
    return out;
  }

  private warnSameKey({ spec, label }: ModelInput, row: BundleRow): void {
    this.warnings.add(
      `samekey:${spec.model}`,
      (n) =>
        `${label}: 同じ値の行がファイル内で重複していたため、${n} 件を先の行に統合しました（${spec.model} / 例: ${this.rowName(
          row,
        )}）`,
    );
  }

  private hasUniqueKey(spec: ModelSpec): boolean {
    // uniqueBy が空配列でも includeProjectId のモデル（projectId @unique の singleton。
    // 例: ProjectCharter）は projectId だけで既存を特定できる。
    return (
      !!spec.uniqueBy && (spec.uniqueBy.length > 0 || !!spec.includeProjectId)
    );
  }

  /** merge で、同じ id の既存行を流用するか */
  private async reusesSameId(spec: ModelSpec, row: BundleRow, same: BundleRow): Promise<boolean> {
    if (spec.matchById) return true;
    if (spec.idOnlyIf) return row[spec.idOnlyIf] === true && same[spec.idOnlyIf] === true;
    const parent = spec.matchByIdWithin && row[spec.matchByIdWithin];
    if (typeof parent !== 'string') return false;
    return (await this.resolveRef(spec, spec.matchByIdWithin!, row, parent)) === same[spec.matchByIdWithin!];
  }

  private async loadExisting(spec: ModelSpec): Promise<BundleRow[]> {
    const where = this.deps.where(spec.model);
    if (this.deps.mode === 'replace' || spec.fillEmptyOnMerge) {
      const select = this.deps.select(spec.model);
      return (await this.table(spec.model).findMany({
        where,
        ...(select ? { select } : {}),
      })) as BundleRow[];
    }
    if (!this.hasUniqueKey(spec) && !spec.matchById && !spec.matchByIdWithin && !spec.refField) return [];
    const select: Record<string, boolean> = { id: true };
    if (spec.matchByIdWithin) select[spec.matchByIdWithin] = true;
    if (spec.idOnlyIf) select[spec.idOnlyIf] = true;
    for (const f of spec.uniqueBy ?? []) select[f] = true;
    if (spec.refField) select[spec.refField] = true;
    return (await this.table(spec.model).findMany({ where, select })) as BundleRow[];
  }

  /**
   * uniqueBy の値を並べた比較キー。特定できない行は null。
   * ファイル側の FK は旧 id なので、取り込み先の id に読み替えてから比べる。
   */
  private async uniqueKey(
    spec: ModelSpec,
    row: BundleRow,
    fromFile: boolean,
  ): Promise<string | null> {
    if (spec.idOnlyIf && row[spec.idOnlyIf] === true) return null;
    const fkFields = new Set([
      ...(spec.fks ?? []).map((f) => f.field),
      ...(spec.deferredFks ?? []),
    ]);
    const parts: unknown[] = [];
    for (const field of spec.uniqueBy ?? []) {
      const raw = row[field] ?? null;
      if (raw === null) {
        if (!spec.uniqueNullMatches) return null;
        parts.push(null);
        continue;
      }
      if (fromFile && fkFields.has(field)) {
        const ref = await this.resolveRef(spec, field, row, raw as string);
        if (!ref) return null;
        parts.push(ref);
        continue;
      }
      parts.push(raw);
    }
    return JSON.stringify(parts);
  }

  /** ファイルの id のうち、この DB でまだ使われていないもの。 */
  private async findFreeIds(model: string, ids: string[]): Promise<Set<string>> {
    const free = new Set(ids.filter(isReusableId));
    for (const part of chunks([...free], ID_CHUNK)) {
      const used = (await this.table(model).findMany({
        where: { id: { in: part } },
        select: { id: true },
      })) as Array<{ id: string }>;
      for (const u of used) free.delete(u.id);
    }
    return free;
  }

  // ---- 参照の解決 ----

  private targetOf(spec: ModelSpec, field: string, row: BundleRow): string | null {
    const fk = spec.fks?.find((f) => f.field === field);
    if (fk?.target !== undefined) {
      return typeof fk.target === 'function' ? fk.target(row) : fk.target;
    }
    return this.deps.fkTarget(spec.model, field);
  }

  /** 旧 id を取り込み先の id に読み替える。見つからなければ null。 */
  private async resolveRef(
    spec: ModelSpec,
    field: string,
    row: BundleRow,
    oldRef: string,
  ): Promise<string | null> {
    const target = this.targetOf(spec, field, row);
    if (target === PROJECT_REF) return this.deps.projectId;
    if (!target) return null;
    return this.resolveId(target, oldRef);
  }

  private async resolveId(target: string, oldRef: string): Promise<string | null> {
    const mapped = this.idMap.get(target)?.get(oldRef);
    if (mapped) return mapped;
    // ファイルに含まれない参照先は、取り込み先の **同じプロジェクト** に同じ id があるときだけ
    // 採用する。これを怠ると、利用者が書き換えたファイルから別プロジェクトの行を指せてしまう。
    return (await this.projectIds(target)).has(oldRef) ? oldRef : null;
  }

  private async projectIds(model: string): Promise<Set<string>> {
    const cached = this.idsInProject.get(model);
    if (cached) return cached;
    const rows = (await this.table(model).findMany({
      where: this.deps.where(model),
      select: { id: true },
    })) as Array<{ id: string }>;
    const ids = new Set(rows.map((r) => r.id));
    this.idsInProject.set(model, ids);
    return ids;
  }

  // ---- 削除（replace） ----

  /** ファイルに無い既存行だけを削除する。残す行・添付ファイルが連鎖削除されないよう先に外す。 */
  private async deleteMissing(plans: ModelPlan[]): Promise<void> {
    const removed = new Map<string, Set<string>>();
    for (const plan of plans) {
      if (plan.input.spec.keepOnReplace) continue;
      const kept = new Set(plan.rows.map((r) => r.newId));
      const gone = plan.existing
        .map((r) => r.id as string)
        .filter((id) => !kept.has(id));
      if (gone.length > 0) removed.set(plan.input.spec.model, new Set(gone));
    }
    if (removed.size === 0) return;

    await this.warnSeveredLinks(removed);
    await this.detachKeptRows(plans, removed);
    // DFD がファイルに含まれないときは、消える業務フロー・ノードから自動生成した機能ノードも消す
    // （含まれるときは、ファイルにある DFD をそのまま正とする）。
    if (!plans.some((p) => p.input.spec.model === 'dfdNode')) {
      await deleteGeneratedDfdNodes(this.tx as unknown as Prisma.TransactionClient, {
        flowIds: [...(removed.get('businessFlow') ?? [])],
        nodeIds: [...(removed.get('flowNode') ?? [])],
      });
    }

    for (const plan of [...plans].reverse()) {
      const { model } = plan.input.spec;
      const gone = removed.get(model);
      if (!gone) continue;
      for (const part of chunks([...gone], ID_CHUNK)) {
        await this.table(model).deleteMany({
          where: { AND: [this.deps.where(model), { id: { in: part } }] },
        });
      }
    }
    this.idsInProject.clear();
    await this.recreateCascaded(plans);
  }

  /** ファイルに含まれない機能から、消える行への紐づけを数えて警告する。 */
  private async warnSeveredLinks(removed: Map<string, Set<string>>): Promise<void> {
    for (const [model, ids] of removed) {
      for (const dep of this.deps.dependents(model)) {
        let count = 0;
        for (const part of chunks([...ids], ID_CHUNK)) {
          count += await this.table(dep.model).count({
            where: {
              AND: [this.deps.where(dep.model), { [dep.field]: { in: part } }],
            },
          });
        }
        if (count === 0) continue;
        this.warnings.add(
          `severed:${dep.model}.${dep.field}`,
          (n) =>
            `${dep.label}: 削除したデータへの紐付け ${n} 件が解除されました（${dep.model}.${dep.field}）`,
          count,
        );
      }
    }
  }

  /**
   * 残す行が消える行を参照していると、onDelete: Cascade で一緒に消えてしまう
   * （例: 親フローだけがファイルに無い子フロー、消えるタスクに付いた添付ファイル）。
   * null にできる参照は削除前に外しておく。正しい値は後の更新で入る。
   */
  private async detachKeptRows(
    plans: ModelPlan[],
    removed: Map<string, Set<string>>,
  ): Promise<void> {
    const files = plans.map((p) => p.input.spec).find((s) => s.keepOnReplace);
    const targets: Array<{ spec: ModelSpec; rows: BundleRow[] }> = plans.map((p) => ({
      spec: p.input.spec,
      rows: p.existing.filter(
        (r) =>
          p.input.spec.keepOnReplace ||
          !removed.get(p.input.spec.model)?.has(r.id as string),
      ),
    }));
    if (!files) {
      // 添付ファイルがファイルに含まれない（機能単位の置換など）場合も本体は守る。
      const spec = this.deps.attachmentSpec;
      if (spec) targets.push({ spec, rows: await this.loadRefs(spec) });
    }
    for (const { spec, rows } of targets) {
      const fields = [
        ...(spec.deferredFks ?? []),
        ...(spec.fks ?? []).filter((f) => !f.required).map((f) => f.field),
      ];
      for (const field of fields) {
        const hit = rows.filter((r) => {
          const target = this.targetOf(spec, field, r);
          return (
            !!target && !!r[field] && !!removed.get(target)?.has(r[field] as string)
          );
        });
        if (hit.length === 0) continue;
        for (const part of chunks(hit, ID_CHUNK)) {
          await this.table(spec.model).updateMany({
            where: { id: { in: part.map((r) => r.id) } },
            data: { [field]: null },
          });
        }
        for (const r of hit) r[field] = null;
        if (spec.keepOnReplace) {
          this.warnings.add(
            `detached:${spec.model}`,
            (n) =>
              `添付ファイル ${n} 件は残しましたが、紐付け先が削除されたため紐付けを解除しました`,
            hit.length,
          );
        }
      }
    }
  }

  private async loadRefs(spec: ModelSpec): Promise<BundleRow[]> {
    const select: Record<string, boolean> = { id: true };
    for (const f of spec.fks ?? []) select[f.field] = true;
    return (await this.table(spec.model).findMany({
      where: this.deps.where(spec.model),
      select,
    })) as BundleRow[];
  }

  /**
   * 必須の参照（例: ノード → フロー）を通じて連鎖削除された行は、同じ id で作り直す。
   * 通常は 1 件も無いので、件数が減ったときだけ読み直す。
   */
  private async recreateCascaded(plans: ModelPlan[]): Promise<void> {
    let lost = false;
    for (const plan of plans) {
      const updates = plan.rows.filter((r) => r.existing);
      if (updates.length === 0) continue;
      const alive = await this.projectIds(plan.input.spec.model);
      for (const r of updates) {
        if (alive.has(r.newId)) continue;
        r.existing = undefined;
        lost = true;
      }
    }
    if (!lost) return;
    // SetNull で列の値も変わっている可能性があるため、比較元を読み直す。
    for (const plan of plans) {
      const fresh = new Map(
        (await this.loadExisting(plan.input.spec)).map((r) => [r.id as string, r]),
      );
      for (const r of plan.rows) if (r.existing) r.existing = fresh.get(r.newId);
    }
  }

  // ---- 書き込み ----

  private async writeModel(plan: ModelPlan): Promise<void> {
    const { spec, label } = plan.input;
    const { model } = spec;
    const map = this.idMap.get(model)!;
    const updates: Array<{ plan: RowPlan; data: BundleRow }> = [];
    const creates: Array<{ plan: RowPlan; data: BundleRow }> = [];
    this.counts[model] ??= 0;

    for (const r of plan.rows) {
      if (r.reuseOnly) continue;
      const data = await this.buildData(plan.input, r);
      if (!data) {
        if (!r.existing) map.delete(r.oldId);
        continue;
      }
      if (r.existing) updates.push({ plan: r, data });
      else creates.push({ plan: r, data });
    }

    const failed = (item: { plan: RowPlan }, e: unknown, updating: boolean) => {
      if (!updating) map.delete(item.plan.oldId);
      const reason = describeRowError(e);
      this.warnings.add(
        `failed:${model}:${reason}`,
        (n) =>
          `${label}: ${n} 件を${updating ? '更新' : '取込'}できませんでした（${model} / 例: ${this.rowName(
            item.plan.row,
          )}）: ${reason}`,
      );
    };

    // 更新 → 追加の順。先に更新して、変更前の値と @@unique がぶつからないようにする。
    const dirty = updates.filter((u) => Object.keys(u.data).length > 0);
    const errors = new Map<RowPlan, unknown>();
    let pending = dirty;
    while (pending.length > 0) {
      const next: typeof pending = [];
      for (const part of chunks(pending, WRITE_CHUNK)) {
        await this.bisect(
          part,
          async (items) => {
            for (const u of items) {
              const res = await this.table(model).updateMany({
                where: { id: u.plan.newId },
                data: u.data,
              });
              if (res.count !== 1) throw new Error('更新する行が見つかりません');
            }
          },
          (u, e) => {
            errors.set(u.plan, e);
            next.push(u);
          },
        );
      }
      // 名前の入れ替えのような順番待ちは、ほかの行を更新した後なら通ることがある。
      if (next.length === pending.length) break;
      pending = next;
    }
    const stillFailing = new Set(pending.map((p) => p.plan));
    for (const u of updates) {
      if (stillFailing.has(u.plan)) {
        failed(u, errors.get(u.plan), true);
        continue;
      }
      plan.saved.push(u.plan);
      if (u.plan.fillOnly) {
        if (Object.keys(u.data).length === 0) continue;
        this.warnings.add(
          `filled:${model}`,
          () =>
            `${label}: 登録済みのため、記入済みの項目は変更せず、未記入の項目だけを取り込みました`,
        );
      } else if (this.deps.mode === 'merge') {
        // merge の件数は「追加した行」なので、更新は別に数える。
        this.updated[model] = (this.updated[model] ?? 0) + 1;
      } else this.counts[model]++;
    }

    for (const part of chunks(creates, WRITE_CHUNK)) {
      const bad = new Set<RowPlan>();
      await this.bisect(
        part,
        async (items) => {
          await this.table(model).createMany({ data: items.map((c) => c.data) });
        },
        (c, e) => {
          bad.add(c.plan);
          failed(c, e, false);
        },
      );
      for (const c of part) {
        if (bad.has(c.plan)) continue;
        const note = c.plan.note;
        if (note) {
          this.withoutBody.add(c.plan.newId);
          this.warnings.add(`note:${note}`, (n) => `${label}: ${note.replace('{n}', String(n))}`);
        }
        plan.saved.push(c.plan);
        this.counts[model]++;
      }
    }
    if (creates.length > 0) this.idsInProject.delete(model);
  }

  /** 第2パス: 自己参照・相互参照の FK を入れる。同じ値はまとめて 1 文で更新する。 */
  private async writeDeferred(plan: ModelPlan): Promise<void> {
    const { spec, label } = plan.input;
    for (const field of spec.deferredFks ?? []) {
      const groups = new Map<string | null, RowPlan[]>();
      for (const r of plan.saved) {
        if (!(field in r.row)) continue;
        const raw = r.row[field] as string | null | undefined;
        const wanted = raw ? await this.resolveRef(spec, field, r.row, raw) : null;
        if (raw && !wanted) this.warnUnresolved(plan.input, field);
        const current = (r.existing?.[field] as string | null | undefined) ?? null;
        if (wanted === current) continue;
        const list = groups.get(wanted);
        if (list) list.push(r);
        else groups.set(wanted, [r]);
      }
      // null に戻す更新を先に行う（childFlowId のような 1:1 の付け替えでぶつからないように）。
      const ordered = [...groups].sort((a, b) =>
        a[0] === null ? -1 : b[0] === null ? 1 : 0,
      );
      for (const [value, rows] of ordered) {
        for (const part of chunks(rows, ID_CHUNK)) {
          await this.bisect(
            part,
            async (items) => {
              await this.table(spec.model).updateMany({
                where: { id: { in: items.map((r) => r.newId) } },
                data: { [field]: value },
              });
            },
            (r, e) => {
              const reason = describeRowError(e);
              this.warnings.add(
                `deferred:${spec.model}.${field}:${reason}`,
                (n) =>
                  `${label}: ${n} 件の紐付けを設定できませんでした（${spec.model}.${field} / 例: ${this.rowName(
                    r.row,
                  )}）: ${reason}`,
              );
            },
          );
        }
      }
    }
  }

  /**
   * items をまとめて書き、失敗したら半分ずつに割って「失敗する行だけ」を特定する。
   * 毎回 SAVEPOINT で囲み、失敗分だけを取り消してトランザクションを生かしたまま続ける。
   */
  private async bisect<T>(
    items: T[],
    write: (items: T[]) => Promise<void>,
    onError: (item: T, e: unknown) => void,
  ): Promise<void> {
    if (items.length === 0) return;
    await this.tx.$executeRawUnsafe('SAVEPOINT bundle_import');
    try {
      await write(items);
    } catch (e) {
      if (isFatal(e)) throw e;
      await this.tx.$executeRawUnsafe('ROLLBACK TO SAVEPOINT bundle_import');
      await this.tx.$executeRawUnsafe('RELEASE SAVEPOINT bundle_import');
      if (items.length === 1) {
        onError(items[0], e);
        return;
      }
      const mid = Math.ceil(items.length / 2);
      await this.bisect(items.slice(0, mid), write, onError);
      await this.bisect(items.slice(mid), write, onError);
      return;
    }
    await this.tx.$executeRawUnsafe('RELEASE SAVEPOINT bundle_import');
  }

  /**
   * 1 行の書き込みデータを作る。
   *  - 実カラムに無い項目（__model や新しい版のファイルの項目）は落とす
   *  - projectId を取り込み先に固定し、FK を旧→新に読み替える
   *  - 既存行の更新では、値が変わった列だけを返す（変更が無ければ空）
   * 必須 FK が解決できない行は null（skip）。
   */
  private async buildData(
    input: ModelInput,
    plan: RowPlan,
  ): Promise<BundleRow | null> {
    const { spec, label } = input;
    const { row, existing } = plan;
    const fields = scalarFields(spec.model);
    const deferred = new Set(spec.deferredFks ?? []);
    const fkByField = new Map((spec.fks ?? []).map((f) => [f.field, f]));
    const remap = new Map((spec.keyRemap ?? []).map((k) => [k.field, k.target]));
    const omit = new Set(existing ? (spec.updateOmit ?? []) : []);
    const data: BundleRow = {};

    for (const [key, value] of Object.entries(row)) {
      if (key === 'id' || key === 'updatedAt' || key === '__model') continue;
      if (value === undefined || omit.has(key) || deferred.has(key)) continue;
      const meta = fields.get(key);
      if (!meta) {
        this.warnings.add(
          `unknown:${spec.model}.${key}`,
          (n) =>
            `${label}: 不明な項目「${key}」を無視しました（${spec.model}・${n} 件）`,
        );
        continue;
      }
      if (key === 'projectId') {
        if (spec.includeProjectId) data.projectId = this.deps.projectId;
        continue;
      }
      if (key === 'createdAt') {
        // 作成日時は、新しく作る行だけ元の値を引き継ぐ（コメント等の並びと日付を保つ）。
        const at = toIsoDate(value);
        if (!existing && at) data.createdAt = at;
        continue;
      }

      const combine = plan.fillOnly ? spec.fillEmptyOnMerge?.[key] : undefined;
      if (plan.fillOnly && !combine && !isBlank(existing?.[key])) continue;

      const fk = fkByField.get(key);
      if (fk) {
        if (existing && fk.keepOnUpdate) continue;
        if (value === null) {
          data[key] = null;
          continue;
        }
        if (typeof fk.target === 'function' && fk.target(row) === null) {
          data[key] = value; // この行では参照ではない
          continue;
        }
        const ref = await this.resolveRef(spec, key, row, value as string);
        if (fk.needsBody && (!ref || this.withoutBody.has(ref))) {
          const text = fk.needsBody;
          this.warnings.add(`nobody:${spec.model}.${key}`, (n) => `${label}: ${text.replace('{n}', String(n))}`);
          return null;
        }
        if (ref) {
          data[key] = ref;
        } else if (fk.required) {
          this.warnings.add(
            `skip:${spec.model}.${key}`,
            (n) =>
              `${label}: 参照先が見つからない ${n} 件をスキップしました（${spec.model}.${key} / 例: ${this.rowName(
                row,
              )}）`,
          );
          return null;
        } else {
          data[key] = null;
          if (!fk.keepOnUpdate) this.warnUnresolved(input, key);
        }
        continue;
      }

      if (value === null && meta.isRequired) {
        // 既定値のある必須列に null が来たら既定値に任せる。
        if (meta.hasDefault || meta.isList) continue;
      }
      if (meta.type === 'DateTime') {
        // "2026-01-31" のような日付だけの値も受け付ける（読めない値はそのまま渡して失敗させる）。
        data[key] = toIsoDate(value) ?? value;
        continue;
      }
      const target = remap.get(key);
      const shape = spec.jsonShapes?.[key];
      data[key] = target
        ? await this.remapKeys(target, value)
        : shape
          ? shape.normalize(value)
          : value;
      for (const { target: model, collect, replace } of shape?.refs ?? []) {
        const ids = new Map<string, string>();
        for (const oldId of collect(data[key])) {
          const id = await this.resolveId(model, oldId);
          if (id) ids.set(oldId, id);
          else this.warnUnresolved(input, key);
        }
        data[key] = replace(data[key], ids);
      }
      if (combine) data[key] = combine(existing?.[key], data[key]);
    }

    if (existing) {
      for (const key of Object.keys(data)) {
        if (
          sameValue(fields.get(key)!.type, existing[key], data[key]) ||
          (plan.fillOnly && isBlank(data[key]))
        ) {
          delete data[key];
        }
      }
    } else {
      data.id = plan.newId;
      if (spec.includeProjectId) data.projectId = this.deps.projectId;
      plan.note = spec.prepareCreate?.(data, plan.newId) ?? undefined;
    }
    for (const [key, value] of Object.entries(data)) {
      // Json 列は JS の null を受け付けない（DB の NULL は DbNull で渡す）。
      if (value === null && fields.get(key)?.type === 'Json') {
        data[key] = Prisma.DbNull;
      }
    }
    return data;
  }

  /** { [旧 id]: 値 } 形式の JSON のキーを読み替える。解決できないキーは落とす。 */
  private async remapKeys(target: string, value: unknown): Promise<unknown> {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return value;
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      const id = await this.resolveId(target, k);
      if (id) out[id] = v;
    }
    return out;
  }

  private warnUnresolved(input: ModelInput, field: string): void {
    const { spec, label } = input;
    this.warnings.add(
      `null:${spec.model}.${field}`,
      (n) =>
        `${label}: 参照先が見つからないため ${n} 件の紐付けを解除しました（${spec.model}.${field}）`,
    );
  }

  /** 警告文で行を特定するための名前。 */
  private rowName(row: BundleRow): string {
    for (const key of ['name', 'title', 'label', 'filename', 'text', 'value']) {
      const v = row[key];
      if (typeof v === 'string' && v.trim()) return v.trim().slice(0, 40);
    }
    return String(row.id);
  }
}
