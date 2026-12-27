import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { ForbiddenError } from '../../domain';
import { PrismaService } from '../persistence/prisma/prisma.service';
import { AccessPrincipal, ProjectAccessService } from '../services/project-access.service';
import { CrmApiService } from './crm-api.service';
import { CrmInboxService } from './crm-inbox.service';
import type { KeptMeeting } from './crm-placement.service';
import { destination, WITH_SOURCES } from './crm-target';

export const CRM_LINK_KINDS = ['customer', 'deal'] as const;
export type CrmLinkKind = (typeof CRM_LINK_KINDS)[number];

/** このプロジェクトに入れてあるお客様・案件。 */
export interface CrmProjectLink {
  kind: CrmLinkKind;
  id: string;
  /** CRM の ID */
  externalId: string;
  name: string;
  /** 案件のとき、お客様の名前 */
  customer: string | null;
  /** このプロジェクトに入っている部屋と会議の数 */
  chats: number;
  meetings: number;
  lastAt: Date | null;
  /** CRM の画面。鍵と一緒に入れたアドレスから作る */
  url: string | null;
}

export interface CrmProjectStatus {
  organizationId: string;
  connected: boolean;
  /** この人が入れたり外したりできない理由。null = できる */
  blocked: string | null;
  /** 会社の CRM受信箱を開ける人か */
  admin: boolean;
  links: CrmProjectLink[];
  /** 会社の管理者が、部屋や会議を1つずつ選んで入れた件数 */
  byHand: number;
  unfinished: number;
}

export interface CrmCandidate {
  kind: CrmLinkKind;
  externalId: string;
  name: string;
  sub: string | null;
  customer: string | null;
  /** いまの入り先: このプロジェクト / 別のプロジェクト / まだない */
  place: 'here' | 'elsewhere' | null;
  /** 別のプロジェクトの名前（見られる人にだけ） */
  project: string | null;
  /** 別のプロジェクトに入っていて、この人には動かせない */
  locked: boolean;
}

export interface CrmLinkResult {
  projectId: string;
  id: string;
  changed: number;
  unfinished: number;
  kept: KeptMeeting[];
}

/** 入れられる人と、その範囲。member は、本人が CRM で見られるものだけ。 */
type Standing = { role: 'admin'; as?: undefined } | { role: 'member'; as: string } | { role: null; reason: string };

const DAY = 86_400_000;
const plain = (text: string) => text.normalize('NFKC').toLowerCase();

/**
 * プロジェクトの側から、CRM のお客様・案件をそのプロジェクトに入れる。
 *
 * 使えるのは、会社の管理者と、そのプロジェクトのメンバーとして登録されている（編集できる）人。
 * メンバーが選べるのは、本人が CRM で見られるものだけ（ログインのメールアドレスを CRM に渡して絞ってもらう）。
 * 別のプロジェクトに入っているものを動かせるのは、そちらのメンバーでもある人だけ。
 */
@Injectable()
export class CrmProjectService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly inbox: CrmInboxService,
    private readonly api: CrmApiService,
    private readonly access: ProjectAccessService,
  ) {}

  async status(user: AccessPrincipal, projectId: string): Promise<CrmProjectStatus> {
    const { organizationId, connection } = await this.open(projectId);
    const admin = await this.access.isPrincipalOrganizationAdmin(user, organizationId);
    const standing = await this.standing(user, projectId, organizationId, !!connection?.apiKeyEnc);
    const blocked = standing.role ? null : standing.reason;
    if (!connection) return { organizationId, connected: false, blocked, admin, links: [], byHand: 0, unfinished: 0 };

    const here = { where: { connectionId: connection.id, projectId } };
    const [companies, deals, threads, unfinished] = await Promise.all([
      this.prisma.crmCompany.findMany({ ...here, orderBy: { name: 'asc' } }),
      this.prisma.crmDeal.findMany({ ...here, include: { company: true }, orderBy: { name: 'asc' } }),
      this.prisma.crmInboxThread.findMany({ where: { connectionId: connection.id }, include: WITH_SOURCES }),
      this.inbox.countUnfinished(organizationId, projectId),
    ]);
    const mine = threads.map((thread) => ({ thread, ...destination(thread) })).filter((row) => row.projectId === projectId);
    const summary = (rows: typeof mine) => ({
      chats: rows.filter(({ thread }) => thread.kind === 'CHAT').length,
      meetings: rows.filter(({ thread }) => thread.kind === 'MEETING').length,
      lastAt: rows.reduce<Date | null>((last, { thread }) => (!last || last < thread.lastAt ? thread.lastAt : last), null),
    });
    const page = (path: string) => (connection.apiUrl ? `${connection.apiUrl}${path}` : null);
    return {
      organizationId,
      connected: true,
      blocked,
      admin,
      links: [
        ...companies.map(({ id, externalId, name }) => ({
          kind: 'customer' as const, id, externalId, name, customer: null,
          ...summary(mine.filter((row) => row.via === 'CUSTOMER' && row.thread.companyId === id)),
          url: page(`/companies?company=${encodeURIComponent(externalId)}`),
        })),
        ...deals.map(({ id, externalId, name, company }) => ({
          kind: 'deal' as const, id, externalId, name, customer: company.name,
          ...summary(mine.filter((row) => row.via === 'DEAL' && row.thread.dealLinks.some((link) => link.dealId === id))),
          url: page(`/board?card=${encodeURIComponent(externalId)}`),
        })),
      ],
      byHand: mine.filter((row) => row.via === 'HAND').length,
      unfinished,
    };
  }

  /** 入れられるお客様と案件。管理者には、受信箱に届いたことのあるものも足す。 */
  async candidates(user: AccessPrincipal, projectId: string, q: string): Promise<{ items: CrmCandidate[]; notice: string | null }> {
    const { organizationId, connection } = await this.open(projectId);
    if (!connection) return { items: [], notice: 'CRM の受け口がまだありません。会社の管理者が「CRM受信箱」で作ります' };
    const { as } = await this.assertStanding(user, projectId, organizationId, !!connection.apiKeyEnc);
    const [companies, deals] = await Promise.all([
      this.prisma.crmCompany.findMany({ where: { connectionId: connection.id }, orderBy: { lastAt: 'desc' } }),
      this.prisma.crmDeal.findMany({ where: { connectionId: connection.id }, include: { company: true }, orderBy: { updatedAt: 'desc' } }),
    ]);

    let notice: string | null = null;
    let found: { companies: Awaited<ReturnType<CrmApiService['companies']>>; deals: Awaited<ReturnType<CrmApiService['deals']>> } = { companies: [], deals: [] };
    if (connection.apiKeyEnc) {
      try {
        const [hits, dealHits] = await Promise.all([this.api.companies(organizationId, q, as), this.api.deals(organizationId, q, as)]);
        found = { companies: hits, deals: dealHits };
      } catch (error) {
        notice = error instanceof Error ? error.message : 'CRM を読めませんでした';
      }
    } else {
      notice = 'CRM から届いたことのあるものだけを出しています。会社の管理者が「CRM受信箱」で CRM の鍵を入れると、すべてのお客様と案件から探せます';
    }

    const words = plain(q).split(/\s+/).filter(Boolean);
    // 届いたことのあるものは、本人が CRM で見られるとは限らないので、管理者にだけ出す
    const matches = (...texts: string[]) => !as && words.every((word) => plain(texts.join(' ')).includes(word));
    const customerOf = new Map(companies.map((company) => [company.externalId, company]));
    const dealOf = new Map(deals.map((deal) => [deal.externalId, deal]));
    const rows = [
      ...found.companies.map((hit) => ({ kind: 'customer' as const, ...hit, customer: null, now: customerOf.get(hit.externalId)?.projectId ?? null })),
      ...companies
        .filter((company) => !found.companies.some((hit) => hit.externalId === company.externalId) && matches(company.name))
        .map(({ externalId, name, projectId: now }) => ({ kind: 'customer' as const, externalId, name, sub: null, customer: null, now })),
      ...found.deals.map(({ customer, ...hit }) => ({
        kind: 'deal' as const, ...hit, customer: customer.name,
        now: dealOf.get(hit.externalId)?.projectId ?? customerOf.get(customer.externalId)?.projectId ?? null,
      })),
      ...deals
        .filter((deal) => !found.deals.some((hit) => hit.externalId === deal.externalId) && matches(deal.name, deal.company.name, `#${deal.externalId}`))
        .map((deal) => ({
          kind: 'deal' as const, externalId: deal.externalId, name: deal.name, sub: null, customer: deal.company.name,
          now: deal.projectId ?? deal.company.projectId,
        })),
    ];

    const others = Array.from(new Set(rows.flatMap((row) => (row.now && row.now !== projectId ? [row.now] : []))));
    const names = await this.prisma.project.findMany({ where: { id: { in: others } }, select: { id: true, name: true } });
    const rights = new Map(await Promise.all(others.map(async (id) => [id, {
      see: (await this.access.resolveForPrincipal(user, id)) !== null,
      move: (await this.standing(user, id, organizationId)).role !== null,
    }] as const)));
    return {
      notice,
      items: rows.map(({ now, ...row }) => {
        const elsewhere = now !== null && now !== projectId;
        const right = elsewhere ? rights.get(now) : undefined;
        return {
          ...row,
          place: now === null ? null : elsewhere ? ('elsewhere' as const) : ('here' as const),
          project: right?.see ? names.find((project) => project.id === now)?.name ?? null : null,
          locked: elsewhere && !right?.move,
        };
      }),
    };
  }

  /** お客様か案件を、このプロジェクトに入れる。それまでに届いた分も、これから届く分も入る。 */
  async link(
    user: AccessPrincipal,
    projectId: string,
    input: { kind: CrmLinkKind; externalId: string; name: string },
  ): Promise<CrmLinkResult> {
    const { organizationId, connection } = await this.open(projectId);
    if (!connection) throw new NotFoundException('CRM の受け口がまだありません');
    const { as } = await this.assertStanding(user, projectId, organizationId, !!connection.apiKeyEnc);
    const known = await this.known(connection.id, input);
    // メンバーの分は、届いたことのあるものでも、本人が CRM で見られるかを毎回確かめる
    const target = known && !as ? known : await this.adopt(organizationId, connection, input, as);
    if (target.now && target.now !== projectId && (await this.standing(user, target.now, organizationId)).role === null) {
      throw new ForbiddenError(`「${target.name}」は、別のプロジェクトに入っています。動かせるのは、そのプロジェクトのメンバーでもある人か、会社の管理者です`);
    }
    return this.put(organizationId, projectId, input.kind, target.id, projectId, [projectId, target.now]);
  }

  async unlink(user: AccessPrincipal, projectId: string, kind: CrmLinkKind, id: string): Promise<CrmLinkResult> {
    const { organizationId } = await this.requireLink(user, projectId, kind, id);
    return this.put(organizationId, projectId, kind, id, null, [projectId]);
  }

  /** 入れたお客様・案件の、この1年の分を CRM から送ってもらう。 */
  async fetchPast(user: AccessPrincipal, projectId: string, kind: CrmLinkKind, id: string): Promise<{ projectId: string; queued: number }> {
    const { organizationId, customerId } = await this.requireLink(user, projectId, kind, id);
    const japan = new Date(Date.now() + 9 * 3_600_000 - 365 * DAY);
    return { projectId, ...(await this.api.sendPast(organizationId, customerId, japan.toISOString().slice(0, 10))) };
  }

  /** 写し終えていないものを続ける（このプロジェクトに関わるものだけ）。 */
  async resume(projectId: string): Promise<Omit<CrmLinkResult, 'id'>> {
    const { organizationId } = await this.open(projectId);
    const { changed, kept } = await this.inbox.resume(organizationId, projectId);
    return this.report(organizationId, projectId, changed, kept, [projectId]);
  }

  private async put(
    organizationId: string, projectId: string, kind: CrmLinkKind, id: string, to: string | null, seen: Array<string | null>,
  ): Promise<CrmLinkResult> {
    const { changed, kept } = kind === 'deal'
      ? await this.inbox.setDealProject(organizationId, id, to)
      : await this.inbox.setCompanyDefault(organizationId, id, to);
    return { ...(await this.report(organizationId, projectId, changed, kept, seen)), id };
  }

  /** 元に残した会議の知らせは、この人が見られるプロジェクトの分だけにする。 */
  private async report(organizationId: string, projectId: string, changed: number, kept: KeptMeeting[], seen: Array<string | null>) {
    return {
      projectId,
      changed,
      unfinished: await this.inbox.countUnfinished(organizationId, projectId),
      kept: kept.filter((meeting) => seen.includes(meeting.project.id)),
    };
  }

  /**
   * この人が、このプロジェクトに CRM のものを入れられるか。
   * メンバーをだれも登録していないプロジェクトは会社の全員が編集できるが、CRM の中身まで全員に見せないよう、管理者だけにする。
   */
  private async standing(user: AccessPrincipal, projectId: string, organizationId: string, searchable = true): Promise<Standing> {
    if (await this.access.isPrincipalOrganizationAdmin(user, organizationId)) return { role: 'admin' };
    const [level, member, person] = await Promise.all([
      this.access.resolveForPrincipal(user, projectId),
      this.prisma.projectMember.findUnique({ where: { projectId_userId: { projectId, userId: user.id } }, select: { accessLevel: true } }),
      this.prisma.user.findUnique({ where: { id: user.id }, select: { email: true, googleId: true } }),
    ]);
    if (level !== 'EDIT' || member?.accessLevel !== 'EDIT') {
      return { role: null, reason: 'CRM のお客様・案件を入れられるのは、このプロジェクトのメンバーとして登録されている（編集できる）人と、会社の管理者です' };
    }
    if (!searchable) return { role: null, reason: '会社の管理者が「CRM受信箱」で CRM の鍵を入れると、あなたが CRM で見られるお客様と案件から選べるようになります' };
    // 登録のときに書いたメールアドレスは、本人のものか確かめていない
    if (!person?.googleId) {
      return { role: null, reason: 'あなたが CRM のどなたかを確かめるため、いちど Google でログインしてください（CRM と同じメールアドレスで）' };
    }
    return { role: 'member', as: person.email };
  }

  private async assertStanding(user: AccessPrincipal, projectId: string, organizationId: string, searchable?: boolean) {
    const standing = await this.standing(user, projectId, organizationId, searchable);
    if (standing.role === null) throw new ForbiddenError(standing.reason);
    return standing;
  }

  private async open(projectId: string) {
    const project = await this.prisma.project.findUnique({ where: { id: projectId }, select: { organizationId: true } });
    if (!project) throw new NotFoundException('プロジェクトが見つかりません');
    const { organizationId } = project;
    const connection = await this.prisma.crmConnection.findUnique({ where: { organizationId }, select: { id: true, apiUrl: true, apiKeyEnc: true } });
    return { organizationId, connection };
  }

  /** 届いたことのあるお客様・案件。now = いま入っているプロジェクト（案件は、お客様の既定も見る）。 */
  private async known(connectionId: string, { kind, externalId }: { kind: CrmLinkKind; externalId: string }) {
    const where = { connectionId_externalId: { connectionId, externalId } };
    if (kind === 'customer') {
      const company = await this.prisma.crmCompany.findUnique({ where });
      return company && { id: company.id, name: company.name, now: company.projectId };
    }
    const deal = await this.prisma.crmDeal.findUnique({ where, include: { company: true } });
    return deal && { id: deal.id, name: deal.name, now: deal.projectId ?? deal.company.projectId };
  }

  /** CRM で（as があれば、その人が見られる範囲で）確かめてから覚える。 */
  private async adopt(
    organizationId: string,
    connection: { id: string; apiKeyEnc: string | null },
    { kind, externalId, name }: { kind: CrmLinkKind; externalId: string; name: string },
    as?: string,
  ) {
    const missing = new NotFoundException(
      as ? 'あなたが CRM で見られる中に、見つかりませんでした。もう一度探して選んでください' : 'CRM に見つかりませんでした。もう一度探して選んでください',
    );
    if (!connection.apiKeyEnc) throw missing;
    const remember = (customer: { externalId: string; name: string }) =>
      this.prisma.crmCompany.upsert({
        where: { connectionId_externalId: { connectionId: connection.id, externalId: customer.externalId } },
        // まだ何も届いていないので、いちばん古い時刻にしておく
        create: { connectionId: connection.id, externalId: customer.externalId, name: customer.name, lastAt: new Date(0) },
        update: { name: customer.name },
      });
    if (kind === 'customer') {
      const hit = (await this.api.companies(organizationId, name, as)).find((row) => row.externalId === externalId);
      if (!hit) throw missing;
      const company = await remember(hit);
      return { id: company.id, name: company.name, now: company.projectId };
    }
    const hit = (await this.api.deals(organizationId, name, as)).find((row) => row.externalId === externalId);
    if (!hit) throw missing;
    const company = await remember(hit.customer);
    const deal = await this.prisma.crmDeal.upsert({
      where: { connectionId_externalId: { connectionId: connection.id, externalId } },
      create: { connectionId: connection.id, companyId: company.id, externalId, name: hit.name },
      update: { companyId: company.id, name: hit.name },
    });
    return { id: deal.id, name: deal.name, now: deal.projectId ?? company.projectId };
  }

  /** このプロジェクトに入れてあるものだけを扱う。 */
  private async requireLink(user: AccessPrincipal, projectId: string, kind: CrmLinkKind, id: string) {
    const { organizationId, connection } = await this.open(projectId);
    await this.assertStanding(user, projectId, organizationId, !!connection?.apiKeyEnc);
    const where = { id, projectId, connection: { organizationId } };
    const customerId = kind === 'customer'
      ? (await this.prisma.crmCompany.findFirst({ where }))?.externalId
      : (await this.prisma.crmDeal.findFirst({ where, include: { company: true } }))?.company.externalId;
    if (!customerId) throw new ConflictException('このプロジェクトには入っていません。画面を読み直してください');
    return { organizationId, customerId };
  }
}
