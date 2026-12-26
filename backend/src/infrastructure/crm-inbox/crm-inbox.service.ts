import { Injectable, NotFoundException } from '@nestjs/common';
import { CrmThreadKind, Prisma } from '@prisma/client';
import { PrismaService } from '../persistence/prisma/prisma.service';
import type { CrmChatData, CrmMeetingData } from './crm-event';
import { CrmPlacementService, KeptMeeting, targetProjectId } from './crm-placement.service';

export const CRM_INBOX_STATES = ['unassigned', 'all', 'ignored'] as const;
export type CrmInboxState = (typeof CRM_INBOX_STATES)[number];

interface NamedProject {
  id: string;
  name: string;
}

export interface CrmInboxRow {
  id: string;
  companyId: string;
  kind: CrmThreadKind;
  platform: string | null;
  title: string | null;
  lastAt: Date;
  count: number;
  state: 'UNASSIGNED' | 'ASSIGNED' | 'IGNORED';
  /** 届け先（人が選んだもの、なければお客様の既定）。 */
  project: NamedProject | null;
  /** true = 人が選んだ / false = お客様の既定に従っている */
  byHand: boolean;
  /** まだ届け先へ写し終えていない。 */
  unfinished: boolean;
  /** CRM でお客様が付け替えられ、割り当てを人が確かめる必要がある（既定に従う会議は、もう移っているので false）。 */
  customerChanged: boolean;
  /** 会議が、プロジェクト側で消されている。 */
  removedInProject: boolean;
}

export interface CrmInboxPage {
  connected: boolean;
  threads: CrmInboxRow[];
  /** threads に出てくるお客様と、その既定のプロジェクト。 */
  companies: Array<{ id: string; name: string; project: NamedProject | null }>;
  total: number;
  unassigned: number;
  unfinished: number;
}

export interface CrmThreadPreview extends CrmInboxRow {
  company: { id: string; name: string; project: NamedProject | null };
  deals: string[];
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
  company: { select: { id: true, name: true, projectId: true, project: PROJECT } },
} as const;
type ThreadRow = Prisma.CrmInboxThreadGetPayload<{ include: typeof ROW }>;

const PREVIEW_MESSAGES = 50;
const RESUME_AT_ONCE = 500;

// targetProjectId() と同じ決まりを、検索の条件にしたもの
const HELD: Prisma.CrmInboxThreadWhereInput = { kind: 'CHAT', customerChanged: true };
const WITHOUT_PROJECT: Prisma.CrmInboxThreadWhereInput = {
  ignored: false,
  projectId: null,
  OR: [HELD, { company: { projectId: null } }],
};
const STATE_FILTER: Record<CrmInboxState, Prisma.CrmInboxThreadWhereInput> = {
  unassigned: WITHOUT_PROJECT,
  all: { ignored: false },
  ignored: { ignored: true },
};
/** 写し終えていないもの。pending のほか、プロジェクトが消えたあとお客様の既定に従うことになったもの。 */
const UNFINISHED: Prisma.CrmInboxThreadWhereInput = {
  OR: [
    { pending: true },
    {
      ignored: false,
      placedProjectId: null,
      OR: [{ projectId: { not: null } }, { NOT: HELD, company: { projectId: { not: null } } }],
    },
  ],
};

/** 会社の CRM受信箱。見る・割り当てる。権限はコントローラで確かめる。 */
@Injectable()
export class CrmInboxService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly placement: CrmPlacementService,
  ) {}

  async list(
    organizationId: string,
    query: { state?: CrmInboxState; q?: string; limit?: number; offset?: number },
  ): Promise<CrmInboxPage> {
    const connection = await this.prisma.crmConnection.findUnique({ where: { organizationId }, select: { id: true } });
    if (!connection) return { connected: false, threads: [], companies: [], total: 0, unassigned: 0, unfinished: 0 };

    const inConnection = { connectionId: connection.id };
    const contains = { contains: query.q?.trim(), mode: 'insensitive' as const };
    const where: Prisma.CrmInboxThreadWhereInput = {
      AND: [
        inConnection,
        STATE_FILTER[query.state ?? 'unassigned'],
        ...(contains.contains ? [{ OR: [{ title: contains }, { company: { name: contains } }] }] : []),
      ],
    };
    const [rows, total, unassigned, unfinished] = await Promise.all([
      this.prisma.crmInboxThread.findMany({
        where,
        include: ROW,
        orderBy: [{ company: { lastAt: 'desc' } }, { companyId: 'asc' }, { lastAt: 'desc' }, { id: 'asc' }],
        take: query.limit ?? 50,
        skip: query.offset ?? 0,
      }),
      this.prisma.crmInboxThread.count({ where }),
      this.prisma.crmInboxThread.count({ where: { AND: [inConnection, WITHOUT_PROJECT] } }),
      this.prisma.crmInboxThread.count({ where: { AND: [inConnection, UNFINISHED] } }),
    ]);
    const companies = new Map(rows.map((row) => [row.companyId, toCompany(row)]));
    return {
      connected: true,
      threads: rows.map(toRow),
      companies: Array.from(companies.values()),
      total,
      unassigned,
      unfinished,
    };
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
    const base = { ...toRow(thread), company: toCompany(thread), deals: (thread.deals ?? []) as string[] };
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

  /** projectId = null は「人が選んだ割り当てを外す」。お客様の既定があれば、それに従う。 */
  async assign(organizationId: string, threadIds: string[], projectId: string | null): Promise<CrmAssignResult> {
    const ids = await this.requireThreads(organizationId, threadIds);
    if (projectId) await this.requireProject(organizationId, projectId);
    const where = { id: { in: ids } };
    await this.prisma.crmInboxThread.updateMany({ where, data: { projectId, ignored: false, customerChanged: false, pending: true } });
    // プロジェクト側で消された会議は、同じ割り当て先をもう一度選んだときに作り直す
    await this.prisma.crmInboxThread.updateMany({
      where: { ...where, kind: 'MEETING', occurrenceId: null },
      data: { placedProjectId: null },
    });
    return this.settle(organizationId, ids, projectId);
  }

  /** お客様の既定。人が選んでいないスレッドに、今あるものとこれから届くものの両方で効く。 */
  async setCompanyDefault(organizationId: string, companyId: string, projectId: string | null): Promise<CrmAssignResult> {
    const company = await this.prisma.crmCompany.findFirst({ where: { id: companyId, connection: { organizationId } } });
    if (!company) throw new NotFoundException('お客様が見つかりません');
    if (projectId) await this.requireProject(organizationId, projectId);
    await this.prisma.crmCompany.update({ where: { id: companyId }, data: { projectId } });
    const threads = await this.prisma.crmInboxThread.findMany({
      where: { companyId, ignored: false, projectId: null, NOT: HELD },
      select: { id: true, placedProjectId: true, pending: true },
    });
    const ids = threads.filter((row) => row.pending || row.placedProjectId !== projectId).map((row) => row.id);
    await this.prisma.crmInboxThread.updateMany({ where: { id: { in: ids } }, data: { pending: true } });
    return this.settle(organizationId, ids, projectId);
  }

  async setIgnored(organizationId: string, threadIds: string[], ignored: boolean): Promise<CrmAssignResult> {
    const ids = await this.requireThreads(organizationId, threadIds);
    await this.prisma.crmInboxThread.updateMany({ where: { id: { in: ids } }, data: { ignored, pending: true } });
    return this.settle(organizationId, ids, null);
  }

  /** 途中で止まったものを続ける。 */
  async resume(organizationId: string): Promise<CrmAssignResult> {
    const threads = await this.prisma.crmInboxThread.findMany({
      where: { AND: [{ connection: { organizationId } }, UNFINISHED] },
      select: { id: true },
      orderBy: { updatedAt: 'asc' },
      take: RESUME_AT_ONCE,
    });
    return this.settle(organizationId, threads.map((row) => row.id), null);
  }

  private async settle(organizationId: string, ids: string[], projectId: string | null): Promise<CrmAssignResult> {
    const { failed, kept } = await this.placement.settle(ids);
    const unfinished = await this.prisma.crmInboxThread.count({
      where: { AND: [{ connection: { organizationId } }, UNFINISHED] },
    });
    return { projectId, changed: ids.length, unfinished, failed, kept };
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

function toCompany({ company }: ThreadRow) {
  return { id: company.id, name: company.name, project: company.project };
}

function toRow(thread: ThreadRow): CrmInboxRow {
  const target = targetProjectId(thread);
  const unfinished = thread.pending || thread.placedProjectId !== target;
  return {
    id: thread.id,
    companyId: thread.companyId,
    kind: thread.kind,
    platform: thread.platform,
    title: thread.title,
    lastAt: thread.lastAt,
    count: thread.itemCount,
    state: thread.ignored ? 'IGNORED' : target ? 'ASSIGNED' : 'UNASSIGNED',
    project: target ? (thread.project ?? thread.company.project) : null,
    byHand: thread.projectId !== null,
    unfinished,
    customerChanged: thread.customerChanged && (thread.kind === 'CHAT' || thread.projectId !== null),
    removedInProject: thread.kind === 'MEETING' && target !== null && !unfinished && !thread.occurrenceId,
  };
}
