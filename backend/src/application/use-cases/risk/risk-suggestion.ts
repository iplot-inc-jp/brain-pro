import { charterContextLines, parseJstDay } from '../../../domain';
import { spokenText } from '../../../domain/services/transcript';
import type { PrismaService } from '../../../infrastructure/persistence/prisma/prisma.service';

/**
 * リスクの洗い出しに使う「記録」集めと、AI の返事の点検。
 *
 * - 記録には E1, E2… の番号を付けて AI に渡し、候補ごとに根拠の番号を返させる。
 * - 根拠の番号が実際の記録に結び付かない候補は捨てる（作り話を画面に出さないため）。
 */

export type RiskEvidenceSource =
  | 'CHARTER'
  | 'CONSTRAINT'
  | 'GAP'
  | 'REQUIREMENT'
  | 'INQUIRY'
  | 'DECISION'
  | 'TASK'
  | 'STAKEHOLDER'
  | 'SCREEN'
  | 'KNOWLEDGE'
  | 'KPI'
  | 'ROADMAP'
  | 'MEETING'
  | 'SIGN';

export interface RiskEvidence {
  ref: string;
  source: RiskEvidenceSource;
  /** 記録がある画面の名前 */
  label: string;
  text: string;
}

const SOURCE_LABELS: Record<RiskEvidenceSource, string> = {
  CHARTER: '背景・目的',
  CONSTRAINT: '制約条件',
  GAP: 'GAP',
  REQUIREMENT: '要求定義',
  INQUIRY: '確認事項',
  DECISION: '決定の記録',
  TASK: 'タスク',
  STAKEHOLDER: 'ステークホルダー',
  SCREEN: '画面一覧',
  KNOWLEDGE: 'ナレッジ',
  KPI: 'KPI',
  ROADMAP: 'ロードマップ',
  MEETING: '議事録',
  SIGN: '自動の点検',
};

const INQUIRY_STATUS_LABELS: Record<string, string> = {
  DRAFT: '未送付',
  WAITING: '回答待ち',
  IN_PROGRESS: '対応中',
  PARTIAL: '一部対応',
};

const TEXT_MAX = 200;

const ymd = (date: Date) => date.toISOString().slice(0, 10);
const notes = (parts: Array<string | null | false | undefined>) => {
  const filled = parts.filter(Boolean);
  return filled.length ? `（${filled.join('、')}）` : '';
};
const clip = (text: string) => {
  const line = text.replace(/\s+/g, ' ').trim();
  return line.length > TEXT_MAX ? `${line.slice(0, TEXT_MAX)}…` : line;
};

// 文書は長いので、手がかりになる言葉を含む文だけを渡す。
const CLUE =
  /リスク|懸念|心配|不安|遅れ|遅延|間に合わ|未定|未確|要確認|決まっていない|決まらな|わからな|不明|課題|問題|困っ|不足|足りな|止まる|属人|漏れ|ミス|手戻り|例外|依存|難し/;
const KNOWLEDGE_DOCS = 150;
const KNOWLEDGE_LINES = 120;
const RECENT_MEETINGS = 20;
const RECENT_MEETING_LINES = 60;
const ONE_MEETING_LINES = 250;

/** 見出しや表の記号を外して、1文ずつに分ける。 */
export const sentencesOf = (text: string | null | undefined): string[] =>
  (text ?? '')
    .split(/\n|(?<=。)/)
    .map((line) =>
      line
        .replace(/^[\s|>#*\-・\d.]+(?=\S)|[\s|]+$/g, '')
        .replace(/\s*\|\s*/g, ' / ')
        .trim(),
    )
    .filter(Boolean);

/** 文書ごとに手がかりの文を抜き出し、1つの文書に偏らないよう、順番に1文ずつ取る。 */
function clueLines(
  docs: ReadonlyArray<{ title: string; text: string | null | undefined }>,
  limit: number,
  clue: RegExp,
): string[] {
  const perDoc = docs.map(({ title, text }) =>
    Array.from(
      new Set(sentencesOf(text).filter((line) => line.length >= 6 && clue.test(line))),
      (sentence) => `${title}: ${sentence}`,
    ),
  );
  const picked: string[] = [];
  const longest = Math.max(0, ...perDoc.map((lines) => lines.length));
  for (let i = 0; i < longest && picked.length < limit; i++) {
    for (const lines of perDoc) if (lines[i]) picked.push(lines[i]);
  }
  // 選んだあとは、文書ごとにまとめて並べる
  const chosen = new Set(picked.slice(0, limit));
  return perDoc.flatMap((lines) => lines.filter((line) => chosen.has(line)));
}

/** 番号と画面の名前を付ける。 */
export const toEvidence = (
  found: ReadonlyArray<readonly [RiskEvidenceSource, string]>,
): RiskEvidence[] =>
  found.map(([source, text], i) => ({
    ref: `E${i + 1}`,
    source,
    label: SOURCE_LABELS[source],
    text: clip(text),
  }));

export interface MeetingText {
  title: string;
  heldAt: Date | null;
  agenda: string | null;
  minutes: string | null;
  decisions: string | null;
  nextActions: string | null;
}

/** 1つの会議の記録だけを根拠にする。長い文字起こしは、手がかりのある文を優先する。 */
export function meetingEvidence(
  meeting: Omit<MeetingText, 'title' | 'heldAt'> & { transcript?: string | null },
): RiskEvidence[] {
  const lines = (label: string | null, text: string | null) =>
    Array.from(new Set(sentencesOf(text)), (line) => (label ? `${label}: ${line}` : line));
  const head = [...lines('決定事項', meeting.decisions), ...lines('ネクストアクション', meeting.nextActions)]
    .slice(0, ONE_MEETING_LINES);
  const rest = [...lines('アジェンダ', meeting.agenda), ...lines(null, meeting.minutes), ...lines(null, spokenText(meeting.transcript))];
  const room = ONE_MEETING_LINES - head.length;
  const order = [...rest.filter((line) => CLUE.test(line)), ...rest.filter((line) => !CLUE.test(line))];
  const chosen = new Set(order.slice(0, room));
  return toEvidence(
    [...head, ...rest.filter((line) => chosen.has(line))].map((text) => ['MEETING', text] as const),
  );
}

/** プロジェクトの記録から、手がかりになるものを集める。clue は、長い文書から拾う文に含まれる言葉（はじめはリスクの手がかり） */
export async function collectRiskEvidence(
  prisma: PrismaService,
  projectId: string,
  now: Date = new Date(),
  clue: RegExp = CLUE,
): Promise<RiskEvidence[]> {
  const today = parseJstDay(now.toISOString()) ?? now;
  const due = (date: Date | null) =>
    date && `期限 ${ymd(date)}${date < today ? '・期限切れ' : ''}`;

  const [
    charter, constraints, gaps, requirements, inquiries, decisions, tasks, people, screens, documents, meetings,
  ] = await Promise.all([
    prisma.projectCharter.findUnique({
      where: { projectId },
      select: { background: true, purpose: true, successCriteria: true, scopeIn: true, scopeOut: true, details: true },
    }),
    prisma.constraint.findMany({
      where: { projectId },
      select: { kind: true, title: true, description: true },
      orderBy: { order: 'asc' },
      take: 40,
    }),
    prisma.gapItem.findMany({
      where: { projectId, status: 'OPEN', outOfScope: false },
      select: { businessArea: true, gapDescription: true },
      orderBy: [{ priority: 'asc' }, { order: 'asc' }],
      take: 50,
    }),
    // 機能の要求は数が多い。遅れや手戻りにつながりやすい種類と、優先度の高いものに絞る。
    prisma.requirement.findMany({
      where: {
        projectId,
        OR: [
          { type: { in: ['NON_FUNCTIONAL', 'CONSTRAINT', 'INTERFACE', 'DATA'] } },
          { priority: 'HIGH' },
        ],
      },
      select: { code: true, title: true },
      orderBy: [{ priority: 'asc' }, { order: 'asc' }],
      take: 70,
    }),
    prisma.inquiry.findMany({
      where: { projectId, status: { in: ['DRAFT', 'WAITING', 'IN_PROGRESS', 'PARTIAL'] } },
      select: { title: true, status: true, dueDate: true, assumption: true },
      orderBy: [{ dueDate: { sort: 'asc', nulls: 'last' } }, { order: 'asc' }],
      take: 60,
    }),
    prisma.decision.findMany({
      where: { projectId, status: { in: ['ACTIVE', 'TENTATIVE'] } },
      select: { title: true, status: true },
      orderBy: [{ status: 'desc' }, { order: 'asc' }],
      take: 40,
    }),
    prisma.task.findMany({
      where: {
        projectId,
        status: { in: ['OPEN', 'IN_PROGRESS'] },
        OR: [{ dueDate: { not: null } }, { milestone: { not: null } }],
      },
      select: {
        title: true, dueDate: true, milestone: true, assigneeName: true, progress: true,
      },
      orderBy: [{ dueDate: { sort: 'asc', nulls: 'last' } }, { order: 'asc' }],
      take: 60,
    }),
    prisma.stakeholder.findMany({
      where: { projectId, concern: { not: null } },
      select: { name: true, affiliation: true, role: true, concern: true },
      orderBy: { order: 'asc' },
      take: 40,
    }),
    prisma.screen.findMany({
      where: { projectId, openQuestions: { isEmpty: false } },
      select: { code: true, name: true, openQuestions: true },
      orderBy: { order: 'asc' },
      take: 30,
    }),
    prisma.knowledgeDocument.findMany({
      where: { projectId, OR: [{ isLatest: null }, { isLatest: true }] },
      select: { title: true, summary: true, contentText: true },
      orderBy: [{ docDate: { sort: 'desc', nulls: 'last' } }, { createdAt: 'desc' }],
      take: KNOWLEDGE_DOCS,
    }),
    prisma.meetingOccurrence.findMany({
      where: { projectId },
      select: { title: true, heldAt: true, minutes: true, decisions: true, nextActions: true },
      orderBy: [{ heldAt: { sort: 'desc', nulls: 'last' } }, { createdAt: 'desc' }],
      take: RECENT_MEETINGS,
    }),
  ]);

  const found: Array<[RiskEvidenceSource, string]> = [
    ...charterContextLines(charter).map((line): [RiskEvidenceSource, string] => ['CHARTER', line]),
    ...constraints.map((c): [RiskEvidenceSource, string] => [
      'CONSTRAINT',
      `${c.kind === 'ASSUMPTION' ? '前提' : '制約'}: ${c.title}${notes([c.description])}`,
    ]),
    ...gaps
      .filter((g) => g.gapDescription?.trim())
      .map((g): [RiskEvidenceSource, string] => ['GAP', `${g.businessArea}: ${g.gapDescription}`]),
    ...requirements.map((r): [RiskEvidenceSource, string] => [
      'REQUIREMENT',
      [r.code, r.title].filter(Boolean).join(' '),
    ]),
    ...inquiries.map((q): [RiskEvidenceSource, string] => [
      'INQUIRY',
      `${q.title}${notes([
        INQUIRY_STATUS_LABELS[q.status],
        due(q.dueDate),
        q.assumption && `想定: ${q.assumption}`,
      ])}`,
    ]),
    ...decisions.map((d): [RiskEvidenceSource, string] => [
      'DECISION',
      `${d.status === 'TENTATIVE' ? '仮の決定' : '決定'}: ${d.title}`,
    ]),
    ...tasks.map((t): [RiskEvidenceSource, string] => [
      'TASK',
      `${t.title}${notes([
        t.milestone && `節目: ${t.milestone}`,
        due(t.dueDate),
        `進捗 ${t.progress}%`,
        t.assigneeName ? `担当: ${t.assigneeName}` : '担当者が未定',
      ])}`,
    ]),
    ...people
      .filter((p) => p.concern?.trim())
      .map((p): [RiskEvidenceSource, string] => [
        'STAKEHOLDER',
        `${personLabel(p)}の懸念: ${p.concern}`,
      ]),
    ...screens.map((s): [RiskEvidenceSource, string] => [
      'SCREEN',
      `${s.code} ${s.name}の未決事項: ${s.openQuestions.join(' / ')}`,
    ]),
    ...clueLines(
      documents.map((d) => ({ title: d.title, text: d.contentText?.trim() || d.summary })),
      KNOWLEDGE_LINES,
      clue,
    ).map((text): [RiskEvidenceSource, string] => ['KNOWLEDGE', text]),
    ...clueLines(
      meetings.map((m) => ({
        title: `${m.title}${m.heldAt ? `（${ymd(m.heldAt)}）` : ''}`,
        text: [m.decisions, m.nextActions, m.minutes].filter(Boolean).join('\n'),
      })),
      RECENT_MEETING_LINES,
      clue,
    ).map((text): [RiskEvidenceSource, string] => ['MEETING', text]),
  ];
  return toEvidence(found);
}

export function personLabel(person: {
  name: string;
  affiliation: string | null;
  role: string | null;
}): string {
  const about = [person.affiliation, person.role].filter(Boolean).join('・');
  return about ? `${person.name}（${about}）` : person.name;
}

export interface RiskSuggestion {
  event: string;
  reason: string | null;
  evidence: Array<Omit<RiskEvidence, 'ref'>>;
  riskType: 'THREAT' | 'OPPORTUNITY';
  categoryId: string | null;
  probabilityScore: number | null;
  impactScore: number | null;
  strategy: string | null;
  responsePlan: string | null;
  contingencyPlan: string | null;
  trigger: string | null;
  ownerStakeholderId: string | null;
}

const STRATEGIES = {
  THREAT: ['回避', '転嫁', '軽減', '受容'],
  OPPORTUNITY: ['活用', '共有', '強化', '受容'],
} as const;

export const asText = (value: unknown): string | null =>
  typeof value === 'string' && value.trim() ? value.trim() : null;
export const asScore = (value: unknown): number | null =>
  typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= 5 ? value : null;
export const asStrategy = (value: unknown, riskType: keyof typeof STRATEGIES): string | null => {
  const strategy = asText(value);
  return strategy && (STRATEGIES[riskType] as readonly string[]).includes(strategy) ? strategy : null;
};

// E24、P1 など。「E2E」「FR-9」のような言葉の一部は番号とみなさない
const REF = '(?<![A-Za-z0-9-])[EP]\\d+(?![A-Za-z0-9])';
const REFS = `${REF}(?:[・、,〜~\\s]*${REF})*`;
const refsIn = (text: string): string[] => text.match(new RegExp(REF, 'g')) ?? [];

/**
 * AI が文の中に書いてしまった内部の番号を、読む人にわかる名前に置き換える。
 * 記録そのものに同じ記号が出てくるときは、どちらの意味か決められないので変えない。
 */
export function withoutRefs(
  text: string | null,
  evidence: readonly RiskEvidence[],
  people: ReadonlyArray<{ ref: string; name: string }>,
): string | null {
  if (!text) return text;
  const names = new Map<string, string>();
  for (const { ref, label } of evidence) names.set(ref, label);
  for (const { ref, name } of people) names.set(ref, name);
  for (const record of evidence) for (const ref of refsIn(record.text)) names.delete(ref);
  const known = (part: string) => refsIn(part).every((ref) => names.has(ref));

  return text
    .replace(new RegExp(`[（(]${REFS}(?:など|含む)?[）)]`, 'g'), (part) => (known(part) ? '' : part))
    // 「P1(田中様)」のように、かっこで名前を添えてあるときは、その名前だけを残す
    .replace(new RegExp(`(${REF})[（(]([^（()）]+)[）)]`, 'g'), (part, ref: string, name: string) =>
      names.get(ref)?.includes(name) ? name : part,
    )
    .replace(new RegExp(`${REFS}(?=(.{0,2}))`, 'g'), (part, next: string) => {
      if (!known(part)) return part;
      const refs = refsIn(part);
      const labels = Array.from(new Set(refs.map((ref) => names.get(ref) ?? '')));
      const last = labels.pop() ?? '';
      // 「P1田中様」のように名前が続くときは、番号だけを外す
      if (next.length < 2 || !last.includes(next)) {
        labels.push(/^(様|さん|氏)/.test(next) ? last.replace(/(様|さん|氏)$/, '') : last);
      }
      return labels.join(refs[0].startsWith('P') ? 'と' : '・');
    });
}
const sameEvent = (event: string) => event.replace(/\s+/g, '');

/** AI の返事を点検し、画面で選べる候補にする。 */
export function toRiskSuggestions(
  raw: readonly unknown[],
  ctx: {
    evidence: readonly RiskEvidence[];
    categories: ReadonlyArray<{ id: string; name: string }>;
    people: ReadonlyArray<{ ref: string; id: string; name: string }>;
    count: number;
  },
): RiskSuggestion[] {
  const seen = new Set<string>();
  const suggestions: RiskSuggestion[] = [];
  const readable = (value: unknown) => withoutRefs(asText(value), ctx.evidence, ctx.people);
  for (const value of raw) {
    if (!value || typeof value !== 'object') continue;
    const item = value as Record<string, unknown>;
    const event = readable(item.event);
    if (!event || seen.has(sameEvent(event))) continue;
    const refs = new Set(Array.isArray(item.evidence) ? item.evidence : []);
    const evidence = ctx.evidence
      .filter((e) => refs.has(e.ref))
      .map(({ source, label, text }) => ({ source, label, text }));
    if (evidence.length === 0) continue;
    seen.add(sameEvent(event));

    const riskType = item.riskType === 'OPPORTUNITY' ? 'OPPORTUNITY' : 'THREAT';
    suggestions.push({
      event,
      reason: readable(item.reason),
      evidence,
      riskType,
      categoryId: ctx.categories.find((c) => c.name === item.category)?.id ?? null,
      probabilityScore: asScore(item.probability),
      impactScore: asScore(item.impact),
      strategy: asStrategy(item.strategy, riskType),
      responsePlan: readable(item.responsePlan),
      contingencyPlan: readable(item.contingencyPlan),
      trigger: readable(item.trigger),
      ownerStakeholderId: ctx.people.find((p) => p.ref === item.owner)?.id ?? null,
    });
  }
  return suggestions.slice(0, ctx.count);
}
