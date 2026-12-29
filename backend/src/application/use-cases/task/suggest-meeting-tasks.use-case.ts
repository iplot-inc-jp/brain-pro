import { Injectable, Logger } from '@nestjs/common';
import { charterContextLines, daysOffBetween, EntityNotFoundError, parseJstDay, ValidationError } from '../../../domain';
import type { TaskPriority } from '../../../domain';
import { ClaudeService } from '../../../infrastructure/services/claude.service';
import { CompanyKeyService } from '../../../infrastructure/services/company-key.service';
import { knownSection, readGone, splitKnown, type KnownMatch } from '../../../infrastructure/known-items/known-items';
import { PrismaService } from '../../../infrastructure/persistence/prisma/prisma.service';
import { askTwice, requireApiKey } from '../risk/ask-ai';
import { spokenText } from '../../../domain/services/transcript';
import { asText, personLabel, sentencesOf } from '../risk/risk-suggestion';
import { GetTasksUseCase } from './get-tasks.use-case';
import { checkTaskDates, isDone, milestonesOf, ymd, type Milestone } from './task-dates';
import type { TaskOutput } from './task.output';

const MAX_TASKS = 20;
/** 会議の記録として渡す長さの上限。長い文字起こしは、ここで切る */
const MAX_RECORD_CHARS = 80_000;
const MAX_OPEN_TASKS = 400;
const MAX_DONE_TASKS = 100;
const DAYS_AHEAD = 270;
const DAY_MS = 24 * 60 * 60 * 1000;

const PRIORITIES: readonly string[] = ['HIGH', 'MEDIUM', 'LOW'];
/** 日付の手がかりになる文 */
const DATED = /期限|まで|年度|\d+\s*[月/]|\d{4}/;

/** タスクに分ける GAP。gapItemId を渡すと、GAP一覧に登録してある内容を読む */
export interface TaskGap {
  gapItemId?: string | null;
  businessArea?: string | null;
  asisDescription?: string | null;
  tobeDescription?: string | null;
  gapDescription?: string | null;
}

export interface SuggestMeetingTasksInput {
  userId: string;
  projectId: string;
  meetingOccurrenceId?: string | null;
  /** 貼り付けた議事録。登録していない会議のときに使う */
  meetingText?: string | null;
  /** 会議の代わりに読む GAP（課題） */
  gaps?: readonly TaskGap[] | null;
  /** 日程を決めるときに考えてほしいこと */
  focus?: string | null;
}

export interface MeetingTaskPlan {
  /** 登録済みのタスクに日程を入れる案なら、その id。新しく作る案は null */
  taskId: string | null;
  /** 登録済みのタスクの、いまの日程 */
  current: { startDate: string | null; dueDate: string | null } | null;
  title: string;
  description: string | null;
  assigneeName: string | null;
  startDate: string | null;
  dueDate: string | null;
  /** 間に合わせるマイルストーン */
  milestone: string | null;
  priority: TaskPriority;
  /** 先に終わらせるもの。登録済みは taskId、同じ案の中のものは index（0 から） */
  predecessors: Array<{ taskId: string | null; index: number | null; title: string }>;
  /** その日程にした理由 */
  reason: string | null;
  evidence: Array<{ label: string; text: string }>;
  /** GAP から作った案なら、どの GAP か（渡した順。0 から） */
  gapIndex?: number;
  /** 日程の問題（マイルストーンに間に合わない、担当が重なる、など） */
  warnings: string[];
}

export interface SuggestMeetingTasksOutput {
  tasks: MeetingTaskPlan[];
  /** 会議の記録に出てくるが、人が前に削除したタスク */
  known: KnownMatch[];
  milestones: Milestone[];
  /** 記録が長く、途中までしか読めなかった */
  cut: boolean;
}

interface Line {
  ref: string;
  label: string;
  text: string;
  gapItemId?: string | null;
}
type Named<T> = T & { ref: string };

const numbered = <T extends object>(items: readonly T[], letter: string): Array<Named<T>> =>
  items.map((item, i) => ({ ...item, ref: `${letter}${i + 1}` }));
const same = (title: string) => title.replace(/\s+/g, '');
const STATUS: Record<string, string> = { OPEN: '未着手', IN_PROGRESS: '進行中', RESOLVED: '完了', CLOSED: '完了' };

/**
 * 会議の記録か GAP（課題）から、やることを開始日・期限つきの案にする。
 * 日付は、登録済みのタスク（全体の日程）・マイルストーン・これからの会議・休みを見て AI が決め、
 * 最後に決まった規則で点検する。登録はしない。
 */
@Injectable()
export class SuggestMeetingTasksUseCase {
  private readonly logger = new Logger(SuggestMeetingTasksUseCase.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly getTasks: GetTasksUseCase,
    private readonly claude: ClaudeService,
    private readonly companyKeys: CompanyKeyService,
  ) {}

  async execute(input: SuggestMeetingTasksInput): Promise<SuggestMeetingTasksOutput> {
    const { userId, projectId } = input;
    // 会社の参加者かどうかも、ここで確かめる
    const { tasks: all, dependencies } = await this.getTasks.execute({ userId, projectId });
    const gaps = input.gaps?.length ? await this.readGaps(projectId, input.gaps) : null;
    const meeting = gaps ? { name: 'GAP', lines: gaps, cut: false } : await this.readMeeting(input);
    const { lines, cut } = meeting;

    const now = new Date();
    const today = parseJstDay(now.toISOString())!;
    const [stakeholders, constraints, charter, upcoming, series, gone] = await Promise.all([
      this.prisma.stakeholder.findMany({
        where: { projectId },
        select: { name: true, affiliation: true, role: true },
        orderBy: { order: 'asc' },
        take: 60,
      }),
      this.prisma.constraint.findMany({
        where: { projectId },
        select: { kind: true, title: true, description: true },
        orderBy: { order: 'asc' },
        take: 40,
      }),
      this.prisma.projectCharter.findUnique({
        where: { projectId },
        select: { background: true, purpose: true, successCriteria: true, scopeIn: true, scopeOut: true, details: true },
      }),
      this.prisma.meetingOccurrence.findMany({
        where: { projectId, heldAt: { gt: now } },
        select: { title: true, heldAt: true },
        orderBy: { heldAt: 'asc' },
        take: 20,
      }),
      this.prisma.meeting.findMany({
        where: { projectId, OR: [{ status: null }, { status: 'ACTIVE' }] },
        select: { name: true, frequency: true, dayTime: true },
        orderBy: { order: 'asc' },
        take: 30,
      }),
      readGone(this.prisma, 'task', { projectId }),
    ]);
    const deleted = gone.filter((item) => !all.some((task) => same(task.title) === same(item.name)));
    const apiKey = await requireApiKey(this.companyKeys, projectId, userId);

    const tasks = numbered(
      [...all.filter((t) => !isDone(t)).slice(0, MAX_OPEN_TASKS), ...all.filter(isDone).slice(-MAX_DONE_TASKS)],
      'T',
    );
    const milestones = numbered(milestonesOf(all), 'M');
    const people = numbered(stakeholders, 'P');
    const refOf = new Map(tasks.map((t) => [t.id, t.ref]));
    const waitsFor = (id: string) =>
      dependencies.flatMap((d) => (d.successorId === id && refOf.get(d.predecessorId)) || []);

    /** その GAP にもうあるタスク */
    const linked = (line: Line) => {
      const refs = tasks.flatMap((t) => (line.gapItemId && t.gapItemId === line.gapItemId ? t.ref : []));
      return refs.length > 0 ? ` / 登録済みのタスク: ${refs.join('・')}` : '';
    };

    const context = {
      ...(gaps && { fromGaps: true }),
      meeting: meeting.name,
      records: lines.map((l) => `${l.ref} [${l.label}] ${l.text}${linked(l)}`),
      schedule: tasks.map((t) => taskLine(t, waitsFor(t.id), t.parentId ? refOf.get(t.parentId) : undefined)),
      milestones: milestones.map((m) => `${m.ref} ${m.name} ${m.date}`),
      meetings: [
        ...upcoming.map((m) => `${ymd(m.heldAt && parseJstDay(m.heldAt.toISOString()))} ${m.title}`),
        ...series.map((m) => {
          const when = [m.frequency, m.dayTime].filter(Boolean).join(' ');
          return when ? `${m.name}（${when}）` : m.name;
        }),
      ],
      deadlines: [
        ...charterContextLines(charter).filter((line) => DATED.test(line)),
        ...constraints.map(
          (c) => `${c.kind === 'ASSUMPTION' ? '前提' : '制約'}: ${c.title}${c.description ? `（${c.description}）` : ''}`,
        ),
      ],
      people: people.map((p) => `${p.ref} ${personLabel(p)}`),
      daysOff: daysOffBetween(today, new Date(today.getTime() + DAYS_AHEAD * DAY_MS)),
      focus: input.focus?.trim() || null,
      known: knownSection('タスク', deleted),
    };

    const { plans, known } = await askTwice(async () => {
      const raw = await this.claude.suggestMeetingTasks(context, apiKey, { projectId, area: 'OTHER', userId });
      const made = raw.filter((item) => !(item as { existing?: unknown } | null)?.existing);
      const { fresh, known } = splitKnown(made, deleted, (item) => (item as { title?: unknown } | null)?.title);
      const dropped = new Set(made.filter((item) => !fresh.includes(item)));
      // 案どうしの前後は番号（N1 など）で書かれているので、除いた案の場所は空けておく
      const plans = toPlans(raw.map((item) => (dropped.has(item) ? null : item)), {
        lines,
        tasks,
        milestones,
        people,
        parents: new Set(all.map((t) => t.parentId)),
        names: `${meeting.name}\n${lines.map((l) => l.text).join('\n')}\n${all.map((t) => t.assigneeName ?? '').join('\n')}`,
      });
      return { plans, known };
    }, this.logger);
    const warnings = checkTaskDates(
      plans.map((plan) => ({
        ...plan,
        predecessorIds: plan.predecessors.flatMap((p) => p.taskId ?? []),
        predecessorIndexes: plan.predecessors.flatMap((p) => p.index ?? []),
      })),
      all,
      today,
    );
    // 根拠の行と GAP は、同じ並び
    const gapOf = ({ evidence: [first] }: Plan) => lines.findIndex((l) => l.label === first.label && l.text === first.text);
    return {
      tasks: plans.map((plan, i) => ({ ...plan, ...(gaps && { gapIndex: gapOf(plan) }), warnings: warnings[i] })),
      known,
      milestones: milestones.map(({ name, date }) => ({ name, date })),
      cut,
    };
  }

  private async readGaps(projectId: string, gaps: readonly TaskGap[]): Promise<Line[]> {
    const ids = gaps.flatMap(({ gapItemId }) => gapItemId ?? []);
    const saved = ids.length
      ? await this.prisma.gapItem.findMany({
          where: { id: { in: ids }, projectId },
          select: { id: true, businessArea: true, asisDescription: true, tobeDescription: true, gapDescription: true },
        })
      : [];
    const lines = gaps.map((given) => {
      const gap: TaskGap | undefined = given.gapItemId ? saved.find(({ id }) => id === given.gapItemId) : given;
      if (!gap) throw new EntityNotFoundError('GapItem', given.gapItemId!);
      const text = [['現状', gap.asisDescription], ['目指す姿', gap.tobeDescription], ['差', gap.gapDescription]]
        .flatMap(([label, value]) => (value?.trim() ? `${label}: ${value.replace(/\s+/g, ' ').trim()}` : []))
        .join(' / ');
      if (!text) throw new ValidationError(`「${gap.businessArea?.trim() || 'GAP'}」のGAPに内容がありません。GAPを入力してから、お試しください。`);
      return { label: gap.businessArea?.trim() || 'GAP', text, gapItemId: given.gapItemId };
    });
    return numbered(lines, 'E');
  }

  private async readMeeting({ projectId, meetingOccurrenceId: id, meetingText }: SuggestMeetingTasksInput) {
    const found = id
      ? await this.prisma.meetingOccurrence.findFirst({
          where: { id, projectId },
          select: { title: true, heldAt: true, attendees: true, agenda: true, minutes: true, transcript: true, decisions: true, nextActions: true },
        })
      : null;
    if (id && !found) throw new EntityNotFoundError('MeetingOccurrence', id);

    const texts: Array<[string, string | null | undefined]> = found
      ? [['決定事項', found.decisions], ['ネクストアクション', found.nextActions], ['アジェンダ', found.agenda], ['議事録', found.minutes], ['全文', spokenText(found.transcript)]]
      : [['議事録', meetingText]];
    const everything = texts.flatMap(([label, text]) => Array.from(new Set(sentencesOf(text)), (line) => ({ label, text: line })));
    if (everything.length === 0) {
      throw new ValidationError('この会議の記録には、まだ文章がありません。議事録や決定事項を入力してから、お試しください。');
    }
    let room = MAX_RECORD_CHARS;
    const kept = everything.filter(({ text }) => (room -= text.length) >= 0);

    const about = [
      found?.heldAt && ymd(parseJstDay(found.heldAt.toISOString())),
      found?.attendees?.trim() && `出席: ${found.attendees.trim()}`,
    ].filter(Boolean);
    return {
      name: `${found ? found.title : '貼り付けた議事録'}${about.length ? `（${about.join('、')}）` : ''}`,
      lines: numbered(kept, 'E') as Line[],
      cut: kept.length < everything.length,
    };
  }
}

function taskLine(task: Named<TaskOutput>, waitsFor: string[], parent?: string): string {
  const [start, due] = [ymd(task.startDate), ymd(task.dueDate)];
  const isPoint = !!task.milestone && !!due && (start ?? due) === due;
  const notes = [
    start || due ? `${start ?? ''}〜${due ?? ''}` : '日程なし',
    task.assigneeName ? `担当: ${task.assigneeName}` : !isDone(task) && !isPoint && '担当が未定',
    task.milestone && task.milestone !== 'false' && `マイルストーン: ${task.milestone === 'true' ? task.title : task.milestone}`,
    parent && `親: ${parent}`,
    waitsFor.length > 0 && `先に終える: ${waitsFor.join('・')}`,
  ].filter(Boolean);
  return `${task.ref} [${STATUS[task.status] ?? task.status}] ${task.title}（${notes.join('、')}）`;
}

type Plan = Omit<MeetingTaskPlan, 'warnings'>;

/** AI の返事を点検する。根拠のない案・終わったタスク・変わらない日程は捨てる。 */
function toPlans(
  raw: readonly unknown[],
  ctx: {
    lines: readonly Line[];
    tasks: ReadonlyArray<Named<TaskOutput>>;
    milestones: ReadonlyArray<Named<Milestone>>;
    people: ReadonlyArray<Named<{ name: string }>>;
    parents: ReadonlySet<string | null>;
    /** 担当として使ってよい名前が出てくる文 */
    names: string;
  },
): Plan[] {
  const readable = refReader(ctx);
  const day = (value: unknown) => {
    const text = asText(value);
    return text && /^\d{4}-\d{2}-\d{2}$/.test(text) ? ymd(parseJstDay(text)) : null;
  };
  const seen = new Set<string>();
  const kept: Array<{ plan: Plan; from: number; after: unknown[] }> = [];

  raw.forEach((value, from) => {
    if (kept.length >= MAX_TASKS || !value || typeof value !== 'object') return;
    const item = value as Record<string, unknown>;
    const named = readable(item.title);
    const task = ctx.tasks.find((t) => t.ref === item.existing) ?? ctx.tasks.find((t) => named && same(t.title) === same(named));
    const title = task?.title ?? named;
    if (!title || seen.has(same(title))) return;

    const refs = new Set(Array.isArray(item.evidence) ? item.evidence : []);
    const evidence = ctx.lines.filter((l) => refs.has(l.ref)).map(({ label, text }) => ({ label, text }));
    if (evidence.length === 0) return;

    let startDate = day(item.startDate);
    const dueDate = day(item.dueDate);
    if (startDate && dueDate && startDate > dueDate) startDate = dueDate;
    const current = task ? { startDate: ymd(task.startDate), dueDate: ymd(task.dueDate) } : null;
    if (task && current) {
      // 子のある親の日程は、子から自動で決まる
      if (isDone(task) || ctx.parents.has(task.id) || (!startDate && !dueDate)) return;
      if (startDate === current.startDate && dueDate === current.dueDate) return;
    }
    seen.add(same(title));

    const who = asText(item.assignee);
    const assignee = ctx.people.find((p) => p.ref === who)?.name ?? (who && ctx.names.includes(who) ? who : null);
    kept.push({
      from,
      after: Array.isArray(item.after) ? item.after : [],
      plan: {
        taskId: task?.id ?? null,
        current,
        title,
        description: readable(item.description),
        assigneeName: task?.assigneeName ?? assignee,
        startDate,
        dueDate,
        milestone: ctx.milestones.find((m) => m.ref === item.milestone)?.name ?? null,
        priority: (PRIORITIES.includes(item.priority as string) ? item.priority : 'MEDIUM') as TaskPriority,
        predecessors: [],
        reason: readable(item.reason),
        evidence,
      },
    });
  });

  kept.forEach(({ plan, after }, self) => {
    for (const ref of new Set(after)) {
      const task = ctx.tasks.find((t) => t.ref === ref);
      if (task && task.id !== plan.taskId) {
        plan.predecessors.push({ taskId: task.id, index: null, title: task.title });
        continue;
      }
      const index = kept.findIndex(({ from }) => `N${from + 1}` === ref);
      // 前にある案だけを受け付ける。おたがいに待つ形にならない
      if (index >= 0 && index < self) plan.predecessors.push({ taskId: null, index, title: kept[index].plan.title });
    }
  });
  return kept.map(({ plan }) => plan);
}

/** AI が文の中に書いた番号（T2、M1 など）を、名前に直す。記録にも出てくる記号は、意味を決められないので変えない。 */
function refReader({ lines, tasks, milestones, people }: Parameters<typeof toPlans>[1]) {
  const REF = '(?<![A-Za-z0-9-])[EPTM]\\d+(?![A-Za-z0-9])';
  const names = new Map<string, string>([
    ...lines.map((l) => [l.ref, l.label] as const),
    ...tasks.map((t) => [t.ref, `「${t.title}」`] as const),
    ...milestones.map((m) => [m.ref, `「${m.name}」`] as const),
    ...people.map((p) => [p.ref, p.name] as const),
  ]);
  const written = [...lines.map((l) => l.text), ...tasks.map((t) => t.title)].join('\n');
  for (const ref of written.match(new RegExp(REF, 'g')) ?? []) names.delete(ref);
  return (value: unknown): string | null => {
    const text = asText(value);
    if (!text) return null;
    return (
      text
        .replace(new RegExp(`[（(]${REF}(?:[・、,〜~\\s]*${REF})*[）)]`, 'g'), (part) =>
          (part.match(new RegExp(REF, 'g')) ?? []).every((ref) => names.has(ref)) ? '' : part,
        )
        .replace(new RegExp(`${REF}\\s?`, 'g'), (part) => names.get(part.trim()) ?? part)
        .trim() || null
    );
  };
}
