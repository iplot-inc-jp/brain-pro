import { normalizeCharterDetails, parseJstDay } from '../../../domain';
import type { PrismaService } from '../../../infrastructure/persistence/prisma/prisma.service';

/**
 * 自動の点検。AI を使わず、登録済みの記録（日付・担当・状態）から、リスクの兆しを決まった規則で見つける。
 *
 * - 規則ごとに、初めての人がすぐ動ける「最初の一歩」と、リスクとして登録するときの中身を持つ。
 * - 気になる所がなくなれば、その兆しは次に開いたときに消える。
 */

export interface RiskSignItem {
  text: string;
  /** プロジェクトの中の場所（例: tasks/<id>） */
  path: string;
}

export interface RiskSignDraft {
  event: string;
  probabilityScore: number;
  impactScore: number;
  strategy: string;
  responsePlan: string;
  contingencyPlan: string;
  trigger: string;
  categoryName: string;
}

export interface RiskSign {
  key: string;
  title: string;
  /** 当てはまった件数。「まだない」ことを知らせる兆しは 0 */
  count: number;
  /** 先頭の数件だけ */
  items: RiskSignItem[];
  firstStep: string;
  /** リスクとして登録するときの中身 */
  risk: RiskSignDraft;
}

interface SignTask {
  id: string;
  title: string;
  startDate: Date | null;
  dueDate: Date | null;
  progress: number;
  assigneeName: string | null;
  assigneeRoleId: string | null;
}

/** 終わっていない記録だけを入れる。 */
export interface RiskSignRecords {
  successCriteria: ReadonlyArray<{ criterion?: string; judge?: string; judgeIds?: string[] }>;
  inquiries: ReadonlyArray<{ id: string; title: string; status: string; dueDate: Date | null }>;
  tasks: readonly SignTask[];
  dependencies: ReadonlyArray<{ predecessorId: string; successorId: string; type: string; lagDays: number }>;
  /** 仮の決定 */
  decisions: ReadonlyArray<{ id: string; title: string; decidedAt: Date | null; createdAt: Date }>;
  screens: ReadonlyArray<{ id: string; code: string; name: string; openQuestions: string[] }>;
}

const SHOWN = 5;
const DAY_MS = 86_400_000;
const ymd = (date: Date) => date.toISOString().slice(0, 10);
const addDays = (date: Date, days: number) => new Date(date.getTime() + days * DAY_MS);
const byDue = <T extends { dueDate: Date | null }>(rows: readonly T[]) =>
  [...rows].sort((a, b) => (a.dueDate?.getTime() ?? Infinity) - (b.dueDate?.getTime() ?? Infinity));
const hasAssignee = (task: SignTask) => !!task.assigneeName?.trim() || !!task.assigneeRoleId;

type Rule = Omit<RiskSign, 'count' | 'items'>;

const RULES = {
  inquiryOverdue: {
    key: 'inquiry-overdue',
    title: '期限切れの確認事項がある',
    firstStep: '古いものから順に、相手へ「いつ回答できるか」を確認する。すぐに回答できないものは、仮の回答で進めてよいかも確認する。',
    risk: {
      event: '確認事項の回答が期限を過ぎているため、その答えを前提にした作業が遅れるおそれがある',
      probabilityScore: 4, impactScore: 3, strategy: '軽減', categoryName: 'スケジュール',
      responsePlan: '古いものから順に、相手へいつ答えられるかを聞き、期限を決め直す。',
      contingencyPlan: '仮の答えを決めて関係者に伝え、違っていたときに直す範囲を書いておく。',
      trigger: '期限を過ぎた確認事項が、翌週も減っていない',
    },
  },
  inquiryUnsent: {
    key: 'inquiry-unsent',
    title: '期限が近いのに、未送付の確認事項がある',
    firstStep: '本日中に送付する。相手の検討時間が足りないときは、期限を相談する。',
    risk: {
      event: '確認事項をまだ送っていないため、期限までに答えがそろわないおそれがある',
      probabilityScore: 4, impactScore: 3, strategy: '回避', categoryName: 'スケジュール',
      responsePlan: '送っていない確認事項をまとめて送り、答えてほしい日を書く。',
      contingencyPlan: '答えがなくても進められる作業を先にする。',
      trigger: '期限の3日前になっても送っていない',
    },
  },
  inquiryNoDue: {
    key: 'inquiry-no-due',
    title: '回答待ちなのに、期限が未設定の確認事項がある',
    firstStep: '「その回答がないと止まる作業」の開始日を確認し、その1週間前を期限にする。',
    risk: {
      event: '返事の期限を決めていないため、必要なときに答えがそろわないおそれがある',
      probabilityScore: 3, impactScore: 3, strategy: '軽減', categoryName: 'プロジェクト管理',
      responsePlan: '返事待ちの確認事項すべてに期限を付け、相手に伝える。',
      contingencyPlan: '仮の答えで進め、答えが来たら見直す。',
      trigger: '2週間たっても返事がない',
    },
  },
  taskOverdue: {
    key: 'task-overdue',
    title: '期限切れのタスクがある',
    firstStep: '担当者に「あと何日かかるか」「何が課題か」を確認し、期限を再設定するか、支援者を付ける。',
    risk: {
      event: '期限を過ぎたタスクが残っているため、後ろの作業まで遅れるおそれがある',
      probabilityScore: 4, impactScore: 3, strategy: '軽減', categoryName: 'スケジュール',
      responsePlan: '期限を過ぎたタスクを担当の人と1件ずつ見て、残りの日数と困りごとを確かめ、期限を決め直す。',
      contingencyPlan: '後ろの作業の日程をずらし、影響を受ける人に伝える。',
      trigger: '期限を過ぎたタスクが、翌週も減っていない',
    },
  },
  taskNoAssignee: {
    key: 'task-no-assignee',
    title: '期限が1か月以内なのに、担当者が未定のタスクがある',
    firstStep: '次の打合せで1件ずつ読み上げ、その場で担当者を1人決める。',
    risk: {
      event: '担当が決まっていないため、だれも手を付けないまま期限が来るおそれがある',
      probabilityScore: 4, impactScore: 3, strategy: '回避', categoryName: '組織（体制・リソース）',
      responsePlan: '担当のいないタスクに、1件につき1人の担当を決める。',
      contingencyPlan: '期限に間に合わないものを選び、日程か範囲を見直す。',
      trigger: '期限の2週間前になっても担当がいない',
    },
  },
  taskBehind: {
    key: 'task-behind',
    title: '残り日数に対して、進捗が遅れているタスクがある',
    firstStep: '進捗の数値が古いだけかを、担当者に確認する。本当に遅れていれば、残りの作業を細かく分割し、支援者を付ける。',
    risk: {
      event: '予定より進みが遅れているタスクがあるため、期限に間に合わないおそれがある',
      probabilityScore: 4, impactScore: 3, strategy: '軽減', categoryName: 'スケジュール',
      responsePlan: '遅れているタスクの残りの作業を書き出し、減らせるものと手伝えるものを決める。',
      contingencyPlan: '期限までにできる範囲を決め、残りの日程を関係者に伝える。',
      trigger: '期限の1週間前で、進みが8割に届いていない',
    },
  },
  personOverload: {
    key: 'person-overload',
    title: '1人に作業が集中している',
    firstStep: '本人に「急がないもの」「他の担当者でもできるもの」を確認し、2〜3件を他の担当者に引き継ぐ。',
    risk: {
      event: '1人に作業が集まっているため、その人が休むと全体が止まるおそれがある',
      probabilityScore: 3, impactScore: 4, strategy: '軽減', categoryName: '組織（体制・リソース）',
      responsePlan: '集まっている作業のうち、ほかの人でもできるものを渡す。その人しか知らないことを書き出してもらう。',
      contingencyPlan: '代わりの人を決め、止められない作業から引き継ぐ。',
      trigger: 'その人のタスクが、2週続けて期限を過ぎる',
    },
  },
  dueCluster: {
    key: 'due-cluster',
    title: '期限が同じ週に集中している',
    firstStep: '集中している中から、前の週に完了できるものと、延期できるものを選ぶ。',
    risk: {
      event: '期限が同じ時期に重なっているため、確かめる時間が足りず、まとめて遅れるおそれがある',
      probabilityScore: 3, impactScore: 3, strategy: '軽減', categoryName: 'スケジュール',
      responsePlan: '重なっている期限のうち、早めるものと遅らせるものを決めて、日程を分ける。',
      contingencyPlan: '止められないものから順番を付け、残りの日程をずらす。',
      trigger: '重なる週の前の週に、始まっていないタスクが半分以上ある',
    },
  },
  newYear: {
    key: 'new-year',
    title: '年末年始が期限のタスクがある',
    firstStep: '相手や関係者の休みの開始日を確認し、休みの前に完了するか、休み明けの1週間後に延期する。',
    risk: {
      event: '期限が年末年始に当たるため、確かめる相手が休みで間に合わないおそれがある',
      probabilityScore: 4, impactScore: 2, strategy: '回避', categoryName: 'スケジュール',
      responsePlan: '関係者の休みを確かめ、期限を休みの前か、休み明けの1週間後に変える。',
      contingencyPlan: '休み明けの最初の日に、残った作業の順番を決め直す。',
      trigger: '休みに入る1週間前に、確かめが終わっていない',
    },
  },
  dependency: {
    key: 'dependency',
    title: '先行作業の完了前に、後続作業が始まる予定になっている',
    firstStep: '先行作業の担当者に、実際の完了見込日を確認し、後続作業の開始日を修正する。',
    risk: {
      event: '前の作業が終わる前に次の作業が始まる予定のため、待ち時間や手戻りが出るおそれがある',
      probabilityScore: 4, impactScore: 3, strategy: '回避', categoryName: 'スケジュール',
      responsePlan: '前後の作業の日程を並べて見直し、重なりをなくすか、先に渡せるものを決める。',
      contingencyPlan: '前の作業で決まっているところまでを受け取り、残りはあとで反映する。',
      trigger: '次の作業の開始日の3日前に、前の作業が終わっていない',
    },
  },
  decisionTentative: {
    key: 'decision-tentative',
    title: '2週間以上、仮のままの決定がある',
    firstStep: '決定者を確認し、次の会議の議題に追加する。',
    risk: {
      event: '仮の決定のまま作業が進んでいるため、あとで決め直しになり、作った分をやり直すおそれがある',
      probabilityScore: 3, impactScore: 4, strategy: '回避', categoryName: 'プロジェクト管理',
      responsePlan: '仮の決定ごとに、決める人と決める日を付け、会議の議題に入れる。',
      contingencyPlan: '決め直しで変わる範囲を書き出し、直す順番を決める。',
      trigger: '仮の決定を前提にした作業が始まる',
    },
  },
  successMissing: {
    key: 'success-missing',
    title: '成功基準が未設定',
    firstStep: '「何が、いくつになれば成功か」を1つだけ、背景・目的の画面に記入する。決定者に見せて、修正してもらう。',
    risk: {
      event: '成功の基準が決まっていないため、何をもって終わりとするかで、あとでもめるおそれがある',
      probabilityScore: 3, impactScore: 4, strategy: '回避', categoryName: 'スコープ',
      responsePlan: '何がどうなれば成功かを1つ書き、決める人と合わせる。',
      contingencyPlan: 'いまできていることを一覧にし、残りを次の段階に分けるか相談する。',
      trigger: '完成が近いのに、合格かどうかを決める人がいない',
    },
  },
  successNoJudge: {
    key: 'success-no-judge',
    title: '判定者が未定の成功基準がある',
    firstStep: '背景・目的の画面で、基準ごとに判定者を選択する。本人にも伝える。',
    risk: {
      event: '成功基準を判定する人が決まっていないため、完成したかどうかを決められないおそれがある',
      probabilityScore: 3, impactScore: 3, strategy: '回避', categoryName: 'ステークホルダー',
      responsePlan: '基準ごとに判定する人を決め、本人に確かめ方と時期を伝える。',
      contingencyPlan: '最終の決定をする人に、判定する人を指名してもらう。',
      trigger: '試し始める日の2週間前に、判定する人がいない',
    },
  },
  screenOpen: {
    key: 'screen-open',
    title: '未決事項が残っている画面がある',
    firstStep: '作成に着手する順に、未決事項を確認事項に移し、確認先と期限を設定する。',
    risk: {
      event: '画面の決まっていないことが残っているため、作ったあとで直しが増えるおそれがある',
      probabilityScore: 4, impactScore: 3, strategy: '軽減', categoryName: 'スコープ',
      responsePlan: '画面ごとに残っていることを確認事項へ移し、作り始める前に答えをもらう。',
      contingencyPlan: '決まっていない所を後回しにし、決まった画面から作る。',
      trigger: '作り始める日になっても、決まっていないことが残っている',
    },
  },
} satisfies Record<string, Rule>;

/** 記録から兆しを見つける。today は日本時間の今日（UTC の 0 時）。 */
export function findRiskSigns(records: RiskSignRecords, today: Date): RiskSign[] {
  const { inquiries, tasks, successCriteria } = records;
  const signs: RiskSign[] = [];
  const add = (rule: Rule, items: RiskSignItem[], change: Partial<RiskSign> = {}) => {
    if (items.length === 0) return;
    signs.push({ ...rule, count: items.length, items: items.slice(0, SHOWN), ...change });
  };
  const inquiryItems = (match: (q: RiskSignRecords['inquiries'][number]) => boolean) =>
    byDue(inquiries.filter(match)).map((q) => ({
      text: `${q.title}${q.dueDate ? `（期限 ${ymd(q.dueDate)}）` : ''}`,
      path: 'inquiries',
    }));
  const taskItems = (rows: readonly SignTask[], text: (task: SignTask) => string) =>
    byDue(rows).map((t) => ({ text: text(t), path: `tasks/${t.id}` }));
  const withDue = (t: SignTask) => `${t.title}（期限 ${ymd(t.dueDate!)}）`;

  add(RULES.inquiryOverdue, inquiryItems((q) => !!q.dueDate && q.dueDate < today));
  const soon = addDays(today, 7);
  add(
    RULES.inquiryUnsent,
    inquiryItems((q) => q.status === 'DRAFT' && !!q.dueDate && q.dueDate >= today && q.dueDate <= soon),
  );
  add(RULES.inquiryNoDue, inquiryItems((q) => q.status === 'WAITING' && !q.dueDate));

  add(
    RULES.taskOverdue,
    taskItems(tasks.filter((t) => t.dueDate && t.dueDate < today), (t) =>
      `${t.title}（期限 ${ymd(t.dueDate!)}、進捗 ${t.progress}%）`,
    ),
  );
  const month = addDays(today, 30);
  add(
    RULES.taskNoAssignee,
    taskItems(tasks.filter((t) => !hasAssignee(t) && t.dueDate && t.dueDate <= month), withDue),
  );
  const elapsed = (t: SignTask) => {
    if (!t.startDate || !t.dueDate || t.startDate >= t.dueDate || today > t.dueDate) return 0;
    const [start, due] = [t.startDate.getTime(), t.dueDate.getTime()];
    return Math.floor(((today.getTime() - start) / (due - start)) * 100);
  };
  add(
    RULES.taskBehind,
    taskItems(tasks.filter((t) => elapsed(t) >= 50 && elapsed(t) - t.progress >= 30), (t) =>
      `${t.title}（予定の${elapsed(t)}%が経過しているが、進捗は${t.progress}%）`,
    ),
  );

  const perPerson = new Map<string, number>();
  for (const { assigneeName } of tasks) {
    const name = assigneeName?.trim();
    if (name) perPerson.set(name, (perPerson.get(name) ?? 0) + 1);
  }
  const assigned = Array.from(perPerson.values()).reduce((sum, n) => sum + n, 0);
  add(
    RULES.personOverload,
    Array.from(perPerson)
      .filter(([, n]) => perPerson.size > 1 && n >= 8 && n / assigned >= 0.5)
      .map(([name, n]) => ({ text: `${name}: ${assigned}件中 ${n}件`, path: 'tasks' })),
  );

  const coming = tasks.filter((t) => t.dueDate && t.dueDate >= today);
  const weeks = new Map<number, SignTask[]>();
  for (const t of coming) {
    const monday = addDays(t.dueDate!, -((t.dueDate!.getUTCDay() + 6) % 7)).getTime();
    weeks.set(monday, [...(weeks.get(monday) ?? []), t]);
  }
  const [busiest] = Array.from(weeks).sort((a, b) => b[1].length - a[1].length || a[0] - b[0]);
  if (busiest && busiest[1].length >= 5 && busiest[1].length / coming.length >= 0.3) {
    const monday = new Date(busiest[0]);
    add(RULES.dueCluster, taskItems(busiest[1], withDue), {
      title: `${monday.getUTCMonth() + 1}/${monday.getUTCDate()}の週に、タスクの期限が集中している`,
    });
  }
  add(
    RULES.newYear,
    taskItems(coming.filter((t) => /-12-(29|30|31)$|-01-0[1-3]$/.test(ymd(t.dueDate!))), withDue),
  );

  const taskOf = new Map(tasks.map((t) => [t.id, t]));
  add(
    RULES.dependency,
    records.dependencies.flatMap(({ predecessorId, successorId, type, lagDays }) => {
      const before = taskOf.get(predecessorId);
      const after = taskOf.get(successorId);
      if (type !== 'FS' || !before?.dueDate || !after?.startDate) return [];
      if (after.startDate >= addDays(before.dueDate, lagDays)) return [];
      return [{
        text: `「${after.title}」が ${ymd(after.startDate)} に始まるが、先行の「${before.title}」は ${ymd(before.dueDate)} まで`,
        path: `tasks/${after.id}`,
      }];
    }),
  );

  const twoWeeksAgo = addDays(today, -14);
  add(
    RULES.decisionTentative,
    records.decisions
      .map((d) => ({ ...d, since: d.decidedAt ?? d.createdAt }))
      .filter((d) => d.since <= twoWeeksAgo)
      .sort((a, b) => a.since.getTime() - b.since.getTime())
      .map((d) => ({ text: `${d.title}（${ymd(d.since)} から仮のまま）`, path: 'decisions' })),
  );

  const criteria = successCriteria.filter((c) => c.criterion?.trim());
  if (criteria.length === 0) signs.push({ ...RULES.successMissing, count: 0, items: [] });
  add(
    RULES.successNoJudge,
    criteria
      .filter((c) => !c.judge?.trim() && !c.judgeIds?.length)
      .map((c) => ({ text: c.criterion!.trim(), path: 'background' })),
  );
  add(
    RULES.screenOpen,
    records.screens
      .filter((s) => s.openQuestions.length > 0)
      .map((s) => ({
        text: `${s.code} ${s.name}（${s.openQuestions.length}件）: ${s.openQuestions.join(' / ')}`,
        path: `screens/${s.id}`,
      })),
  );
  return signs;
}

/** 点検に使う記録を読み、兆しを見つける。 */
export async function collectRiskSigns(
  prisma: PrismaService,
  projectId: string,
  now: Date = new Date(),
): Promise<RiskSign[]> {
  const [charter, inquiries, tasks, dependencies, decisions, screens] = await Promise.all([
    prisma.projectCharter.findUnique({
      where: { projectId },
      select: { successCriteria: true, details: true },
    }),
    prisma.inquiry.findMany({
      where: { projectId, status: { in: ['DRAFT', 'WAITING', 'IN_PROGRESS', 'PARTIAL'] } },
      select: { id: true, title: true, status: true, dueDate: true },
    }),
    prisma.task.findMany({
      where: { projectId, status: { in: ['OPEN', 'IN_PROGRESS'] } },
      select: {
        id: true, title: true, startDate: true, dueDate: true, progress: true,
        assigneeName: true, assigneeRoleId: true,
      },
    }),
    prisma.taskDependency.findMany({
      where: { successor: { projectId } },
      select: { predecessorId: true, successorId: true, type: true, lagDays: true },
    }),
    prisma.decision.findMany({
      where: { projectId, status: 'TENTATIVE' },
      select: { id: true, title: true, decidedAt: true, createdAt: true },
    }),
    prisma.screen.findMany({
      where: { projectId, openQuestions: { isEmpty: false } },
      select: { id: true, code: true, name: true, openQuestions: true },
      orderBy: { order: 'asc' },
    }),
  ]);
  const rows = normalizeCharterDetails(charter?.details)?.success?.criteria ?? [];
  return findRiskSigns(
    {
      // 表に分ける前の、文章だけの成功基準も「ある」と数える
      successCriteria: rows.length > 0 || !charter?.successCriteria?.trim()
        ? rows
        : [{ criterion: charter.successCriteria, judge: '（文章）' }],
      inquiries, tasks, dependencies, decisions, screens,
    },
    parseJstDay(now.toISOString()) ?? now,
  );
}

/** AI に渡す1行。 */
export const riskSignLine = ({ title, count, items }: RiskSign): string =>
  items.length ? `${title}（${count}件）: ${items.map((i) => i.text).join(' / ')}` : title;
