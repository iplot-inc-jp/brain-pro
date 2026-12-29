import { Injectable, Logger } from '@nestjs/common';
import {
  charterRecords,
  charterRows,
  normalizeCharterDetails,
  ValidationError,
  type CharterTable,
} from '../../../domain';
import { ClaudeService } from '../../../infrastructure/services/claude.service';
import { CompanyKeyService } from '../../../infrastructure/services/company-key.service';
import { knownSection, nameKey, splitKnown, type KnownItem, type KnownMatch } from '../../../infrastructure/known-items/known-items';
import { PrismaService } from '../../../infrastructure/persistence/prisma/prisma.service';
import { askTwice, requireApiKey } from '../risk/ask-ai';
import {
  asText,
  collectRiskEvidence,
  personLabel,
  toEvidence,
  withoutRefs,
  type RiskEvidence,
} from '../risk/risk-suggestion';

/** 候補を出せる表。resources は、人・もの・金の3つをまとめて */
export const CHARTER_SUGGEST_TARGETS = ['outcome', 'goals', 'criteria', 'resources'] as const;
export type CharterSuggestTarget = (typeof CHARTER_SUGGEST_TARGETS)[number];

interface TargetSpec {
  label: string;
  /** 列の名前と、画面での呼び方 */
  columns: ReadonlyArray<readonly [string, string]>;
  /** 新しい行には、このどれかが要る */
  required: readonly string[];
  tables: ReadonlyArray<{ table: CharterTable; kind?: string }>;
  count: number;
}
const TARGETS: Record<CharterSuggestTarget, TargetSpec> = {
  outcome: {
    label: 'このプロジェクトで実現すること',
    columns: [['item', '実現すること'], ['note', '効果']],
    required: ['item'],
    tables: [{ table: 'outcome' }],
    count: 8,
  },
  goals: {
    label: '数値目標',
    columns: [['goal', '目標'], ['metric', '指標'], ['current', '現在値'], ['target', '目標値'], ['due', '期限']],
    required: ['goal'],
    tables: [{ table: 'goals' }],
    count: 8,
  },
  criteria: {
    label: '成功基準',
    columns: [['criterion', '基準'], ['method', '確認方法'], ['timing', '時期']],
    required: ['criterion'],
    tables: [{ table: 'criteria' }],
    count: 8,
  },
  resources: {
    label: '人・もの・金',
    columns: [['topic', '項目'], ['asis', 'ASIS'], ['tobe', 'TOBE'], ['gap', 'GAP']],
    required: ['tobe', 'gap'],
    tables: [{ table: 'people', kind: '人' }, { table: 'assets', kind: 'もの' }, { table: 'money', kind: '金' }],
    count: 15,
  },
};

/** 長い文書から、目標・基準・GAP の手がかりになる文を拾う言葉 */
const CLUE =
  /課題|問題|困っ|不足|足りな|手作業|手書き|転記|二重|属人|ミス|漏れ|手戻り|差し戻|目標|目指|削減|短縮|減ら|増や|改善|効果|達成|基準|指標|KPI|期待|費用|予算|投資|人数|体制|スキル|\d+\s*(?:%|％|件|時間|分|日|週|か月|ヶ月|カ月|名|人|円|万|億|割|倍|回|枚|拠点)/;

export interface SuggestCharterRowsInput {
  userId: string;
  projectId: string;
  target: CharterSuggestTarget;
  /** 重視してほしいこと */
  focus?: string | null;
}

export interface CharterRowSuggestion {
  table: CharterTable;
  /** 登録済みの行の空欄を埋める候補なら、その行の id。新しい行なら null */
  rowId: string | null;
  /** 入れる内容（列の名前 → 値）。登録済みの行では、空欄だった列だけ */
  values: Record<string, string | string[]>;
  reason: string | null;
  evidence: Array<Omit<RiskEvidence, 'ref'>>;
}

export interface SuggestCharterRowsOutput {
  suggestions: CharterRowSuggestion[];
  /** 記録から見つかったが、人が前に削除した行 */
  known: KnownMatch<CharterTable>[];
  /** 読んだ記録の件数（画面ごと） */
  sources: Array<{ label: string; count: number }>;
}

type Row = { id: string } & Record<string, unknown>;
interface NumberedRow {
  ref: string;
  table: CharterTable;
  kind?: string;
  row: Row;
}

const oneLine = (value: unknown) => (typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '');
/** 行の名前。人・もの・金は、項目と GAP（無ければ TOBE）で見分ける */
const nameOf = ({ required, columns }: TargetSpec, cells: Record<string, unknown>) =>
  required.length === 1
    ? oneLine(cells[required[0]])
    : [cells[columns[0][0]], [...required].reverse().map((key) => cells[key]).find((text) => oneLine(text))].map(oneLine).filter(Boolean).join(': ');
/** 2027-06 と書かれた時期を、画面の形（2027/06）にする */
const slashed = (text: string) => text.replace(/(\d{4})-(\d{2})(?:-(\d{2}))?/g, (_, y: string, m: string, d?: string) => [y, m, d].filter(Boolean).join('/'));

/**
 * 背景・目的のページの表に入れる候補を、AI で出す。新しい行と、登録済みの行の空欄を埋める案の両方を返す。
 * 保存はしない（人が選んだものだけを、背景・目的の保存 API で入れる）。
 */
@Injectable()
export class SuggestCharterRowsUseCase {
  private readonly logger = new Logger(SuggestCharterRowsUseCase.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly claude: ClaudeService,
    private readonly companyKeys: CompanyKeyService,
  ) {}

  async execute({ userId, projectId, target, focus }: SuggestCharterRowsInput): Promise<SuggestCharterRowsOutput> {
    const spec = TARGETS[target];
    const [charter, stakeholders] = await Promise.all([
      this.prisma.projectCharter.findUnique({
        where: { projectId },
        select: { background: true, purpose: true, successCriteria: true, scopeIn: true, scopeOut: true, details: true },
      }),
      this.prisma.stakeholder.findMany({
        where: { projectId },
        select: { id: true, name: true, affiliation: true, role: true },
        orderBy: { order: 'asc' },
        take: 60,
      }),
    ]);
    const people = stakeholders.map((person, i) => ({ ...person, ref: `P${i + 1}` }));
    const evidence = await this.readRecords(projectId, charter, new Map(people.map((p) => [p.id, p.name])));
    if (evidence.length === 0) {
      throw new ValidationError('候補の作成に使用する記録がまだありません。背景・目的の「現在の課題と影響」などを先に記入してください。');
    }
    const apiKey = await requireApiKey(this.companyKeys, projectId, userId);

    const rows: NumberedRow[] = spec.tables
      .flatMap(({ table, kind }) => charterRows(charter?.details, table).map((row) => ({ table, kind, row })))
      .filter(({ row }) => spec.columns.some(([key]) => oneLine(row[key])))
      .map((item, i) => ({ ref: `R${i + 1}`, ...item }));
    const deleted = deletedItems(charter?.details, spec);

    const sources = new Map<string, number>();
    for (const { label } of evidence) sources.set(label, (sources.get(label) ?? 0) + 1);
    const found = await askTwice(async () => {
      const raw = await this.claude.suggestCharterRows(
        {
          target: spec.label,
          columns: spec.columns.map(([key, label]) => `${key}（${label}）`),
          evidence,
          rows: rows.map(({ ref, kind, row }) => `${ref} ${kind ? `[${kind}] ` : ''}${rowText(spec, row, '（空欄）')}`),
          people: people.map((p) => `${p.ref} ${personLabel(p)}`),
          known: knownSection(`「${spec.label}」の行`, deleted),
          focus: focus?.trim() || null,
          count: spec.count,
        },
        apiKey,
        { projectId, area: 'OTHER', userId },
      );
      // 登録済みの行の空欄を埋める候補は、名前が無くてもよいので、削除済みとの見比べに出さない
      const isFill = (item: unknown) => rows.some(({ ref }) => ref === (item as { row?: unknown } | null)?.row);
      const { fresh, known } = splitKnown(raw.filter((item) => !isFill(item)), deleted, (item) => nameOf(spec, cellsOf(item)));
      const kept = new Set(fresh);
      return {
        suggestions: toSuggestions(raw.filter((item) => isFill(item) || kept.has(item)), { spec, rows, evidence, people }),
        known,
      };
    }, this.logger);
    return { ...found, sources: Array.from(sources, ([label, count]) => ({ label, count })) };
  }

  /** 背景・目的は1行ずつ全部、ほかの記録は手がかりのあるものだけを読む。 */
  private async readRecords(
    projectId: string,
    charter: Parameters<typeof charterRecords>[0],
    names: ReadonlyMap<string, string>,
  ): Promise<RiskEvidence[]> {
    const [records, kpis, phases] = await Promise.all([
      collectRiskEvidence(this.prisma, projectId, new Date(), CLUE),
      this.prisma.kpi.findMany({
        where: { projectId },
        select: { name: true, definition: true, unit: true, baselineValue: true, currentValue: true, targetValue: true, measurementMethod: true },
        orderBy: { order: 'asc' },
        take: 40,
      }),
      this.prisma.roadmapPhase.findMany({
        where: { projectId },
        select: { name: true, period: true, budget: true },
        orderBy: { order: 'asc' },
        take: 20,
      }),
    ]);
    const about = (parts: Array<[string, unknown]>) => {
      const written = parts.filter(([, value]) => value !== null && value !== undefined && value !== '').map(([label, value]) => (label ? `${label}: ${value}` : `${value}`));
      return written.length ? `（${written.join('、')}）` : '';
    };
    return toEvidence([
      ...charterRecords(charter, names).map((text) => ['CHARTER', text] as const),
      ...kpis.map((k) => [
        'KPI',
        `${k.name}${about([['定義', k.definition], ['単位', k.unit], ['基準値', k.baselineValue], ['現在値', k.currentValue], ['目標値', k.targetValue], ['測定方法', k.measurementMethod]])}`,
      ] as const),
      ...phases.map((p) => ['ROADMAP', `${p.name}${about([['', p.period], ['予算', p.budget]])}`] as const),
      ...records.filter((r) => r.source !== 'CHARTER').map((r) => [r.source, r.text] as const),
    ]);
  }
}

const cellsOf = (item: unknown): Record<string, unknown> => {
  const cells = (item as { cells?: unknown } | null)?.cells;
  return cells && typeof cells === 'object' ? (cells as Record<string, unknown>) : {};
};

const rowText = ({ columns }: TargetSpec, row: Row, blank?: string) =>
  columns
    .map(([key, label]) => [label, oneLine(row[key]) || blank] as const)
    .filter(([, text]) => text)
    .map(([label, text]) => `${label}: ${text}`)
    .join(' / ');

function deletedItems(details: unknown, spec: TargetSpec): KnownItem<CharterTable>[] {
  const day = (iso: string) => {
    const at = new Date(iso);
    return Number.isNaN(at.getTime()) ? '以前' : new Date(at.getTime() + 9 * 3_600_000).toISOString().slice(0, 10);
  };
  return (normalizeCharterDetails(details)?.deleted ?? [])
    .filter(({ table }) => spec.tables.some((t) => t.table === table))
    .flatMap(({ table, deletedAt, row }) => {
      const name = nameOf(spec, row);
      return name ? [{ model: table, id: row.id, name, state: 'DELETED' as const, status: `${day(deletedAt)}に人が削除` }] : [];
    })
    .map((item, i) => ({ ref: `K${i + 1}`, ...item }));
}

/** AI の返事を点検する。根拠の無い候補と、もう書いてある内容への上書きは捨てる。 */
function toSuggestions(
  raw: readonly unknown[],
  { spec, rows, evidence, people }: {
    spec: TargetSpec;
    rows: readonly NumberedRow[];
    evidence: readonly RiskEvidence[];
    people: ReadonlyArray<{ ref: string; id: string; name: string }>;
  },
): CharterRowSuggestion[] {
  const seen = new Set<string>();
  return raw
    .flatMap((value): CharterRowSuggestion[] => {
      if (!value || typeof value !== 'object') return [];
      const item = value as Record<string, unknown>;
      const written = Object.fromEntries(
        spec.columns.flatMap(([key]) => {
          const text = withoutRefs(asText(cellsOf(item)[key]), evidence, people);
          return text ? [[key, slashed(text)]] : [];
        }),
      );
      const name = nameKey(nameOf(spec, written));
      const target = rows.find(({ ref }) => ref === item.row) ?? rows.find(({ row }) => name && nameKey(nameOf(spec, row)) === name);
      const table = target?.table ?? spec.tables.find(({ kind }) => kind === undefined || kind === item.kind)?.table;
      if (!table) return [];

      const values: CharterRowSuggestion['values'] = Object.fromEntries(Object.entries(written).filter(([key]) => !oneLine(target?.row[key])));
      if (!target && !spec.required.some((key) => values[key])) return [];
      if (Object.keys(values).length === 0) return [];
      // 同じ候補が2回出てきたら、先のほうだけを残す
      const key = target ? `${target.ref}/${Object.keys(values).join()}` : `${table}/${name}`;
      if (seen.has(key)) return [];

      const refs = new Set(Array.isArray(item.evidence) ? item.evidence : []);
      const found = evidence.filter((e) => refs.has(e.ref)).map(({ source, label, text }) => ({ source, label, text }));
      if (found.length === 0) {
        if (!target) return [];
        found.push({ source: 'CHARTER', label: '登録済みの行', text: rowText(spec, target.row) });
      }
      seen.add(key);

      const judges = Array.isArray(item.judges) ? item.judges : [];
      const judgeIds = table === 'criteria' ? people.filter((p) => judges.includes(p.ref)).map((p) => p.id) : [];
      const hasJudge = !!oneLine(target?.row.judge) || !!(target?.row.judgeIds as string[] | undefined)?.length;
      if (judgeIds.length > 0 && !hasJudge) values.judgeIds = judgeIds;
      return [{ table, rowId: target?.row.id ?? null, values, reason: withoutRefs(asText(item.reason), evidence, people), evidence: found }];
    })
    .slice(0, spec.count + rows.length);
}
