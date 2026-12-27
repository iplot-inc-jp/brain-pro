import { Injectable, NotFoundException } from '@nestjs/common';
import { CrmThreadKind, Prisma } from '@prisma/client';
import { PrismaService } from '../persistence/prisma/prisma.service';
import type { CrmChatData, CrmMeetingData } from './crm-event';
import { CrmPlacementService, KeptMeeting } from './crm-placement.service';
import { CrmAttention, CrmVia, destination, targetProjectId, ThreadWithSources, WITH_SOURCES } from './crm-target';

export const CRM_INBOX_STATES = ['unassigned', 'all', 'ignored'] as const;
export type CrmInboxState = (typeof CRM_INBOX_STATES)[number];
/** 一覧の dealId に渡すと、案件のないものだけになる。 */
export const WITHOUT_DEAL = 'none';

interface NamedProject {
  id: string;
  name: string;
}

export interface CrmDealInfo {
  id: string;
  /** CRM の案件 ID。案件はこれで見分ける。 */
  externalId: string;
  name: string;
  project: NamedProject | null;
}

export interface CrmInboxRow {
  id: string;
  companyId: string;
  kind: CrmThreadKind;
  platform: string | null;
  title: string | null;
  lastAt: Date;
  count: number;
  deals: CrmDealInfo[];
  /** 案件の ID を受け取る前に届いたものの、案件の名前。次に届いたときに deals へ替わる。 */
  dealNames: string[];
  state: 'UNASSIGNED' | 'ASSIGNED' | 'IGNORED';
  /** 届け先。 */
  project: NamedProject | null;
  /** 何によって決まった届け先か。 */
  via: CrmVia | null;
  /** 人に見てもらう理由。 */
  attention: CrmAttention | null;
  /** まだ届け先へ写し終えていない。 */
  unfinished: boolean;
  /** 会議が、プロジェクト側で消されている。 */
  removedInProject: boolean;
}

interface CrmInboxTotals {
  connected: boolean;
  /** 絞り込みに合う件数。 */
  total: number;
  /** 会社全体の、未割り当ての件数。 */
  unassigned: number;
  /** 会社全体の、写し終えていない件数。 */
  unfinished: number;
}

export interface CrmInboxPage extends CrmInboxTotals {
  threads: CrmInboxRow[];
  /** threads に出てくるお客様と、その既定のプロジェクト。 */
  companies: Array<{ id: string; name: string; project: NamedProject | null }>;
}

interface CrmGroupStats {
  count: number;
  unassigned: number;
  lastAt: Date | null;
}

export interface CrmTreeCustomer extends CrmGroupStats {
  id: string;
  name: string;
  project: NamedProject | null;
  /** 案件ごと。deal = null は「案件なし」。 */
  groups: Array<CrmGroupStats & { deal: CrmDealInfo | null }>;
}

/** プロジェクト1つに、何が入ってくるか。 */
export interface CrmDestination {
  projectId: string;
  customers: Array<{ id: string; name: string }>;
  deals: Array<{ id: string; externalId: string; name: string; customer: string }>;
  /** 個別に選んだ部屋・会議の件数。 */
  byHand: number;
}

export interface CrmInboxTree extends CrmInboxTotals {
  customers: CrmTreeCustomer[];
  destinations: CrmDestination[];
}

export interface CrmThreadPreview extends CrmInboxRow {
  company: { id: string; name: string; project: NamedProject | null };
  messages: Array<{ id: string; author: string | null; text: string | null; sentAt: Date; media: Array<{ name?: string; url?: string }> }> | null;
  meeting: (Omit<CrmMeetingData, 'meetingId'>) | null;
}

export interface CrmAssignResult {
  /** 今回選んだプロジェクト（変更履歴は、これを見てそのプロジェクトの履歴に残す）。 */
  projectId: string | null;
  changed: number;
  /** 会社全体で、まだ写し終えていない件数。1以上なら resume で続ける。 */
  unfinished: number;
  /** 今回、写すのに失敗した件数。 */
  failed: number;
  /** 元のプロジェクトに残した会議。 */
  kept: KeptMeeting[];
}

const PROJECT = { select: { id: true, name: true } } as const;
const ROW = {
  project: PROJECT,
  company: { select: { id: true, name: true, projectId: true, lastAt: true, project: PROJECT } },
  dealLinks: {
    select: { dealId: true, deal: { select: { id: true, externalId: true, name: true, projectId: true, project: PROJECT } } },
  },
} as const;
type ThreadRow = Prisma.CrmInboxThreadGetPayload<{ include: typeof ROW }>;

const PREVIEW_MESSAGES = 50;
const RESUME_AT_ONCE = 500;

/** 会社の CRM受信箱。見る・割り当てる。権限はコントローラで確かめる。 */
@Injectable()
export class CrmInboxService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly placement: CrmPlacementService,
  ) {}

  async list(
    organizationId: string,
    query: { state?: CrmInboxState; q?: string; companyId?: string; dealId?: string; limit?: number; offset?: number },
  ): Promise<CrmInboxPage> {
    const { threads, ...inbox } = await this.load(organizationId);
    const { companyId, dealId, offset = 0, limit = 50 } = query;
    const found = threads.filter(
      (thread) =>
        inState(thread, query.state) &&
        (!companyId || thread.companyId === companyId) &&
        dealsOf(thread).some((deal) => (!dealId || (deal?.id ?? WITHOUT_DEAL) === dealId) && matches(query.q, thread, deal)),
    );
    const page = found.slice(offset, offset + limit);
    const companies = new Map(page.map((row) => [row.companyId, toCompany(row)]));
    return { ...inbox, total: found.length, threads: page.map(toRow), companies: Array.from(companies.values()) };
  }

  /** お客様 → 案件ごとの件数と、プロジェクトごとに何が入ってくるか。部屋と会議は list で案件ごとに読む。 */
  async tree(organizationId: string, query: { state?: CrmInboxState; q?: string }): Promise<CrmInboxTree> {
    const { threads, ...inbox } = await this.load(organizationId);
    const inConnection = { connection: { organizationId }, projectId: { not: null } };
    const [deals, companies] = await Promise.all([
      this.prisma.crmDeal.findMany({ where: inConnection, include: { project: PROJECT, company: { include: { project: PROJECT } } } }),
      this.prisma.crmCompany.findMany({ where: inConnection, include: { project: PROJECT } }),
    ]);

    const tree = new Map<string, CrmTreeCustomer & { byDeal: Map<string, CrmGroupStats & { deal: CrmDealInfo | null }> }>();
    const customerOf = (company: ThreadRow['company']) => {
      const known = tree.get(company.id);
      if (known) return known;
      const added = { ...toCompany({ company }), ...NOTHING, groups: [], byDeal: new Map() };
      tree.set(company.id, added);
      return added;
    };
    const groupOf = (customer: ReturnType<typeof customerOf>, deal: LinkedDeal | null) => {
      const key = deal?.id ?? WITHOUT_DEAL;
      if (!customer.byDeal.has(key)) customer.byDeal.set(key, { deal: deal && toDeal(deal), ...NOTHING });
      return customer.byDeal.get(key)!;
    };

    let total = 0;
    for (const thread of threads) {
      if (!inState(thread, query.state)) continue;
      const found = dealsOf(thread).filter((deal) => matches(query.q, thread, deal));
      if (found.length === 0) continue;
      const customer = customerOf(thread.company);
      total += 1;
      add(customer, thread);
      found.forEach((deal) => add(groupOf(customer, deal), thread));
    }
    if (query.state === 'all' && !query.q?.trim()) {
      // 部屋が残っていなくても、決めてあるプロジェクトを見て外せるようにする
      companies.forEach(customerOf);
      deals.forEach((deal) => groupOf(customerOf(deal.company), deal));
    }

    const flows = new Map<string, CrmDestination>();
    const into = (projectId: string) => {
      if (!flows.has(projectId)) flows.set(projectId, { projectId, customers: [], deals: [], byHand: 0 });
      return flows.get(projectId)!;
    };
    companies.forEach(({ id, name, projectId }) => into(projectId!).customers.push({ id, name }));
    deals.forEach(({ id, externalId, name, projectId, company }) =>
      into(projectId!).deals.push({ id, externalId, name, customer: company.name }));
    threads.forEach(({ projectId, ignored }) => {
      if (projectId && !ignored) into(projectId).byHand += 1;
    });

    const customers = Array.from(tree.values()).map(({ byDeal, ...customer }) => ({
      ...customer,
      groups: Array.from(byDeal.values()).sort(unassignedFirst),
    }));
    return { ...inbox, total, customers: customers.sort(unassignedFirst), destinations: Array.from(flows.values()) };
  }

  /** どのプロジェクトのものか見分けるための中身。 */
  async preview(organizationId: string, threadId: string): Promise<CrmThreadPreview> {
    const thread = await this.prisma.crmInboxThread.findFirst({
      where: { id: threadId, connection: { organizationId } },
      include: ROW,
    });
    if (!thread) throw new NotFoundException('受信箱に見つかりません');
    const items = await this.prisma.crmInboxItem.findMany({
      where: { threadId },
      orderBy: [{ occurredAt: 'desc' }, { id: 'desc' }],
      take: PREVIEW_MESSAGES,
    });
    const base = { ...toRow(thread), company: toCompany(thread) };
    if (thread.kind === 'MEETING') {
      const { meetingId: _id, ...meeting } = (items[0]?.data ?? {}) as CrmMeetingData;
      return { ...base, messages: null, meeting };
    }
    const messages = items.reverse().map((item) => {
      const data = item.data as CrmChatData;
      return {
        id: item.id,
        author: data.userName ?? data.userId,
        text: data.text,
        sentAt: item.occurredAt,
        media: (data.media ?? []) as Array<{ name?: string; url?: string }>,
      };
    });
    return { ...base, messages, meeting: null };
  }

  /**
   * projectId = null は「人が選んだ割り当てを外す」。案件のプロジェクトかお客様の既定があれば、それに従う。
   * attention は「元に戻す」で使う: 人が確かめるのを待っていた状態に戻す。
   */
  async assign(
    organizationId: string,
    threadIds: string[],
    projectId: string | null,
    attention?: Exclude<CrmAttention, 'DEALS_DISAGREE'>,
  ): Promise<CrmAssignResult> {
    const ids = await this.requireThreads(organizationId, threadIds);
    if (projectId) await this.requireProject(organizationId, projectId);
    const where = { id: { in: ids } };
    await this.prisma.crmInboxThread.updateMany({
      where,
      data: {
        projectId, ignored: false, pending: true,
        customerChanged: attention === 'CUSTOMER_CHANGED', dealChanged: attention === 'DEAL_CHANGED',
      },
    });
    // プロジェクト側で消された会議は、同じ割り当て先をもう一度選んだときに作り直す
    await this.prisma.crmInboxThread.updateMany({
      where: { ...where, kind: 'MEETING', occurrenceId: null },
      data: { placedProjectId: null },
    });
    return this.settle(organizationId, ids, projectId);
  }

  /** お客様の既定。人が選んだものと、案件にプロジェクトがあるもの以外に、今あるものとこれから届くものの両方で効く。 */
  async setCompanyDefault(organizationId: string, companyId: string, projectId: string | null): Promise<CrmAssignResult> {
    const company = await this.prisma.crmCompany.findFirst({ where: { id: companyId, connection: { organizationId } } });
    if (!company) throw new NotFoundException('お客様が見つかりません');
    if (projectId) await this.requireProject(organizationId, projectId);
    await this.prisma.crmCompany.update({ where: { id: companyId }, data: { projectId } });
    return this.follow(organizationId, { companyId }, projectId);
  }

  /** 案件のプロジェクト。人が選んだもの以外に、今あるものとこれから届くものの両方で効く。 */
  async setDealProject(organizationId: string, dealId: string, projectId: string | null): Promise<CrmAssignResult> {
    const deal = await this.prisma.crmDeal.findFirst({ where: { id: dealId, connection: { organizationId } } });
    if (!deal) throw new NotFoundException('案件が見つかりません');
    if (projectId) await this.requireProject(organizationId, projectId);
    await this.prisma.crmDeal.update({ where: { id: dealId }, data: { projectId } });
    return this.follow(organizationId, { dealLinks: { some: { dealId } } }, projectId);
  }

  async setIgnored(organizationId: string, threadIds: string[], ignored: boolean): Promise<CrmAssignResult> {
    const ids = await this.requireThreads(organizationId, threadIds);
    await this.prisma.crmInboxThread.updateMany({ where: { id: { in: ids } }, data: { ignored, pending: true } });
    return this.settle(organizationId, ids, null);
  }

  /** 途中で止まったものを続ける。projectId を渡すと、そのプロジェクトに関わるものだけ。 */
  async resume(organizationId: string, projectId?: string): Promise<CrmAssignResult> {
    const ids = await this.unfinishedIds({ connection: { organizationId } }, projectId);
    return this.settle(organizationId, ids.slice(0, RESUME_AT_ONCE), null);
  }

  /** そのプロジェクトに関わるもののうち、まだ写し終えていない件数。 */
  async countUnfinished(organizationId: string, projectId: string): Promise<number> {
    return (await this.unfinishedIds({ connection: { organizationId } }, projectId)).length;
  }

  /** 案件やお客様の既定が変わったあと、それで届け先が変わるものを移す。 */
  private async follow(
    organizationId: string,
    where: Prisma.CrmInboxThreadWhereInput,
    projectId: string | null,
  ): Promise<CrmAssignResult> {
    const ids = await this.unfinishedIds(where);
    await this.prisma.crmInboxThread.updateMany({ where: { id: { in: ids } }, data: { pending: true } });
    return this.settle(organizationId, ids, projectId);
  }

  private async settle(organizationId: string, ids: string[], projectId: string | null): Promise<CrmAssignResult> {
    const { failed, kept } = await this.placement.settle(ids);
    const unfinished = await this.unfinishedIds({ connection: { organizationId } });
    return { projectId, changed: ids.length, unfinished: unfinished.length, failed, kept };
  }

  /** 届け先と、実際に写してある先が違うもの。しばらく手を付けていないものから。 */
  private async unfinishedIds(where: Prisma.CrmInboxThreadWhereInput, projectId?: string): Promise<string[]> {
    const threads = await this.prisma.crmInboxThread.findMany({ where, include: WITH_SOURCES, orderBy: { updatedAt: 'asc' } });
    return threads
      .filter((row) => isUnfinished(row) && (!projectId || [row.placedProjectId, targetProjectId(row)].includes(projectId)))
      .map((row) => row.id);
  }

  /** 受信箱にあるものすべて。未割り当てのものを先に、新しい順（お客様ごとにまとめる）。 */
  private async load(organizationId: string): Promise<CrmInboxTotals & { threads: ThreadRow[] }> {
    const connection = await this.prisma.crmConnection.findUnique({ where: { organizationId }, select: { id: true } });
    const rows = connection
      ? await this.prisma.crmInboxThread.findMany({
          where: { connectionId: connection.id },
          include: ROW,
          orderBy: [{ lastAt: 'desc' }, { id: 'asc' }],
        })
      : [];
    const threads = rows.sort(
      (a, b) =>
        b.company.lastAt.getTime() - a.company.lastAt.getTime() ||
        compare(a.companyId, b.companyId) ||
        Number(inState(b, 'unassigned')) - Number(inState(a, 'unassigned')),
    );
    return {
      connected: connection !== null,
      threads,
      total: threads.length,
      unassigned: threads.filter((row) => inState(row, 'unassigned')).length,
      unfinished: threads.filter(isUnfinished).length,
    };
  }

  private async requireThreads(organizationId: string, threadIds: string[]): Promise<string[]> {
    const rows = await this.prisma.crmInboxThread.findMany({
      where: { id: { in: threadIds }, connection: { organizationId } },
      select: { id: true },
    });
    if (rows.length !== new Set(threadIds).size) throw new NotFoundException('受信箱に見つからないものがあります');
    return rows.map((row) => row.id);
  }

  private async requireProject(organizationId: string, projectId: string): Promise<void> {
    const project = await this.prisma.project.findFirst({ where: { id: projectId, organizationId }, select: { id: true } });
    if (!project) throw new NotFoundException('この会社のプロジェクトではありません');
  }
}

type LinkedDeal = Omit<ThreadRow['dealLinks'][number]['deal'], 'projectId'>;

const NOTHING: CrmGroupStats = { count: 0, unassigned: 0, lastAt: null };

function add(group: CrmGroupStats, thread: ThreadRow): void {
  group.count += 1;
  if (inState(thread, 'unassigned')) group.unassigned += 1;
  if (!group.lastAt || group.lastAt < thread.lastAt) group.lastAt = thread.lastAt;
}

function unassignedFirst(a: CrmGroupStats, b: CrmGroupStats): number {
  return (
    Number(b.unassigned > 0) - Number(a.unassigned > 0) || (b.lastAt?.getTime() ?? 0) - (a.lastAt?.getTime() ?? 0)
  );
}

function compare(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function inState(thread: ThreadWithSources, state: CrmInboxState = 'unassigned'): boolean {
  if (state === 'ignored' || thread.ignored) return state === 'ignored' && thread.ignored;
  return state === 'all' || targetProjectId(thread) === null;
}

function isUnfinished(thread: ThreadWithSources & { pending: boolean; placedProjectId: string | null }): boolean {
  return thread.pending || thread.placedProjectId !== targetProjectId(thread);
}

/** 部屋・会議の案件。なければ「案件なし」の1つ。 */
function dealsOf(thread: ThreadRow): Array<LinkedDeal | null> {
  return thread.dealLinks.length > 0 ? thread.dealLinks.map((link) => link.deal) : [null];
}

function dealNamesOf(thread: ThreadRow): string[] {
  return thread.dealLinks.length > 0 ? [] : ((thread.deals ?? []) as string[]);
}

/** お客様・案件（名前か ID）・部屋や会議の名前のどれかに含まれるか。全角と半角、大文字と小文字は区別しない。 */
function matches(q: string | undefined, thread: ThreadRow, deal: LinkedDeal | null): boolean {
  const plain = (text: string) => text.normalize('NFKC').toLowerCase();
  const needle = plain(q ?? '').trim();
  const texts = [thread.company.name, thread.title ?? '', ...(deal ? [deal.name, `#${deal.externalId}`] : dealNamesOf(thread))];
  return texts.some((text) => plain(text).includes(needle));
}

function toCompany({ company }: Pick<ThreadRow, 'company'>) {
  return { id: company.id, name: company.name, project: company.project };
}

function toDeal({ id, externalId, name, project }: LinkedDeal): CrmDealInfo {
  return { id, externalId, name, project };
}

function toRow(thread: ThreadRow): CrmInboxRow {
  const { projectId, via, attention } = destination(thread);
  const unfinished = isUnfinished(thread);
  const deals = thread.dealLinks.map((link) => link.deal);
  const sources = {
    HAND: thread.project,
    DEAL: deals.find((deal) => deal.projectId === projectId)?.project ?? null,
    CUSTOMER: thread.company.project,
  };
  return {
    id: thread.id,
    companyId: thread.companyId,
    kind: thread.kind,
    platform: thread.platform,
    title: thread.title,
    lastAt: thread.lastAt,
    count: thread.itemCount,
    deals: deals.map(toDeal),
    dealNames: dealNamesOf(thread),
    state: thread.ignored ? 'IGNORED' : projectId ? 'ASSIGNED' : 'UNASSIGNED',
    project: via && sources[via],
    via,
    attention,
    unfinished,
    removedInProject: thread.kind === 'MEETING' && projectId !== null && !unfinished && !thread.occurrenceId,
  };
}
