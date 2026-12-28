import { Injectable } from '@nestjs/common';
import { DecisionStatus, Prisma } from '@prisma/client';
import {
  EntityAlreadyExistsError,
  EntityNotFoundError,
  ValidationError,
  toJstDay,
} from '../../domain';
import { PrismaService } from '../persistence/prisma/prisma.service';
import {
  assertInProject,
  dayString,
  emptyToNull,
  normalizeCodes,
  requireTitle,
  sourceInput,
} from './record-fields';

export interface DecisionQuery {
  status?: DecisionStatus[];
  q?: string;
}

export interface DecisionInput {
  title?: string;
  detail?: string | null;
  reason?: string | null;
  rejected?: string | null;
  decidedBy?: string | null;
  decidedAt?: string | null;
  meetingOccurrenceId?: string | null;
  status?: DecisionStatus;
  supersedesId?: string | null;
  inquiryId?: string | null;
  requirementCodes?: string[];
  screenCodes?: string[];
  externalRef?: string | null;
  source?: unknown;
  confidence?: string | null;
  order?: number;
}

const LINK = { select: { id: true, title: true, status: true, decidedAt: true } } as const;
const INCLUDE = {
  meetingOccurrence: { select: { id: true, title: true, heldAt: true } },
  inquiry: { select: { id: true, title: true, kind: true } },
  supersedes: LINK,
  supersededBy: { ...LINK, orderBy: { createdAt: 'asc' } },
} satisfies Prisma.DecisionInclude;

type DecisionRow = Prisma.DecisionGetPayload<{ include: typeof INCLUDE }>;

const linkOutput = <T extends { decidedAt: Date | null }>(d: T) => ({ ...d, decidedAt: dayString(d.decidedAt) });

function toOutput({ meetingOccurrence, ...row }: DecisionRow) {
  return {
    ...row,
    decidedAt: dayString(row.decidedAt),
    meeting: meetingOccurrence,
    supersedes: row.supersedes && linkOutput(row.supersedes),
    supersededBy: row.supersededBy.map(linkOutput),
  };
}

export type DecisionOutput = ReturnType<typeof toOutput>;

const SEARCH_FIELDS = ['title', 'detail', 'reason', 'rejected', 'decidedBy', 'externalRef'] as const;

/**
 * 決定の記録。権限は呼び出し側（コントローラ）で確かめる。
 *
 * 決まり: 次の決定がある決定は、必ず「置き換え済み」。つなぎを外す・次の決定を消すと「有効」に戻る。
 */
@Injectable()
export class DecisionService {
  constructor(private readonly prisma: PrismaService) {}

  async list(projectId: string, query: DecisionQuery): Promise<DecisionOutput[]> {
    const q = query.q?.trim();
    const rows = await this.prisma.decision.findMany({
      where: {
        projectId,
        ...(query.status?.length ? { status: { in: query.status } } : {}),
        ...(q
          ? { OR: SEARCH_FIELDS.map((f) => ({ [f]: { contains: q, mode: 'insensitive' as const } })) }
          : {}),
      },
      include: INCLUDE,
      orderBy: [{ order: 'asc' }, { createdAt: 'asc' }],
    });
    // 新しく決まった順。日付のないものは最後に、並び順のまま置く。
    return rows
      .map(toOutput)
      .sort((a, b) => (b.decidedAt ?? '').localeCompare(a.decidedAt ?? ''));
  }

  async get(id: string): Promise<DecisionOutput> {
    return this.load(this.prisma, id);
  }

  async create(projectId: string, input: DecisionInput): Promise<DecisionOutput> {
    return (await this.createMany(projectId, [input]))[0];
  }

  /** まとめて作る（議事録の決定事項から）。1 件でもだめなら 1 件も作らない。 */
  async createMany(projectId: string, inputs: DecisionInput[]): Promise<DecisionOutput[]> {
    return this.prisma.$transaction(async (tx) => {
      const last = await tx.decision.findFirst({
        where: { projectId },
        orderBy: { order: 'desc' },
        select: { order: true },
      });
      let order = last?.order ?? 0;
      const ids: string[] = [];
      for (const raw of inputs) {
        order += 1;
        const input = { order, ...(await this.withInquiry(tx, projectId, raw)) };
        const title = requireTitle(input.title);
        await this.assertRefs(tx, projectId, input);
        const { id } = await tx.decision.create({
          data: { ...this.columns(input), projectId, title },
          select: { id: true },
        });
        await this.markSuperseded(tx, input.supersedesId);
        ids.push(id);
      }
      return Promise.all(ids.map((id) => this.load(tx, id)));
    });
  }

  async update(id: string, input: DecisionInput): Promise<DecisionOutput> {
    return this.prisma.$transaction(async (tx) => {
      const current = await this.load(tx, id);
      await this.assertRefs(tx, current.projectId, input);
      if (input.supersedesId) await this.assertNoLoop(tx, id, input.supersedesId);
      if (input.status && input.status !== 'SUPERSEDED' && current.supersededBy.length > 0) {
        throw new ValidationError(
          `次の決定「${current.supersededBy[0].title}」があるため、「置き換え済み」のままにします。戻すときは、次の決定の「前の決定」を解除してください`,
        );
      }
      const data = this.columns(input);
      if (input.title !== undefined) data.title = requireTitle(input.title);
      await tx.decision.update({ where: { id }, data });
      if (input.supersedesId !== undefined && input.supersedesId !== current.supersedesId) {
        await this.markSuperseded(tx, input.supersedesId);
        await this.reviveIfLatest(tx, current.supersedesId);
      }
      return this.load(tx, id);
    });
  }

  /** 消す。途中の決定なら前後をつなぎ直し、最新の決定なら前の決定を「有効」に戻す。 */
  async remove(id: string): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      const current = await this.load(tx, id);
      if (current.supersedesId) {
        await tx.decision.updateMany({
          where: { supersedesId: id },
          data: { supersedesId: current.supersedesId },
        });
      }
      await tx.decision.delete({ where: { id } });
      await this.reviveIfLatest(tx, current.supersedesId);
    });
  }

  private async load(db: Prisma.TransactionClient, id: string): Promise<DecisionOutput> {
    const row = await db.decision.findUnique({ where: { id }, include: INCLUDE });
    if (!row) throw new EntityNotFoundError('Decision', id);
    return toOutput(row);
  }

  /** 確認事項から作るとき、渡されなかった項目を回答で埋める。 */
  private async withInquiry(
    tx: Prisma.TransactionClient,
    projectId: string,
    input: DecisionInput,
  ): Promise<DecisionInput> {
    if (!input.inquiryId) return input;
    const inquiry = await tx.inquiry.findFirst({ where: { id: input.inquiryId, projectId } });
    if (!inquiry) throw new EntityNotFoundError('Inquiry', input.inquiryId);
    const existing = await tx.decision.findFirst({ where: { inquiryId: inquiry.id }, select: { title: true } });
    if (existing) throw new EntityAlreadyExistsError('Decision', 'inquiryId', existing.title);
    const answer = inquiry.answer?.trim() || inquiry.response?.trim();
    if (!answer) throw new ValidationError('回答がまだないため、決定の記録にできません');

    const filled: DecisionInput = {
      title: inquiry.title,
      detail: answer,
      decidedBy: inquiry.person,
      decidedAt: dayString(inquiry.answeredAt),
      meetingOccurrenceId: inquiry.meetingOccurrenceId,
      requirementCodes: inquiry.requirementCodes,
      screenCodes: inquiry.screenCodes,
      source: inquiry.source,
      confidence: 'CONFIRMED',
    };
    const given = Object.fromEntries(Object.entries(input).filter(([, v]) => v !== undefined));
    return { ...filled, ...given };
  }

  private async assertRefs(
    tx: Prisma.TransactionClient,
    projectId: string,
    input: DecisionInput,
  ): Promise<void> {
    await assertInProject('MeetingOccurrence', tx.meetingOccurrence, projectId, input.meetingOccurrenceId);
    await assertInProject('Inquiry', tx.inquiry, projectId, input.inquiryId);
    await assertInProject('Decision', tx.decision, projectId, input.supersedesId);
  }

  /** 前の決定をさかのぼって、自分に戻ってこないか確かめる。 */
  private async assertNoLoop(tx: Prisma.TransactionClient, id: string, supersedesId: string): Promise<void> {
    if (supersedesId === id) throw new ValidationError('自分自身を「前の決定」にはできません');
    const seen = new Set<string>();
    let at: string | null = supersedesId;
    while (at && !seen.has(at)) {
      seen.add(at);
      const row: { supersedesId: string | null } | null = await tx.decision.findUnique({
        where: { id: at },
        select: { supersedesId: true },
      });
      at = row?.supersedesId ?? null;
      if (at === id) throw new ValidationError('決定の前後関係が循環するため、この決定は選択できません');
    }
  }

  private async markSuperseded(tx: Prisma.TransactionClient, id: string | null | undefined): Promise<void> {
    if (id) await tx.decision.update({ where: { id }, data: { status: 'SUPERSEDED' } });
  }

  /** 次の決定がなくなった決定を「有効」に戻す。 */
  private async reviveIfLatest(tx: Prisma.TransactionClient, id: string | null): Promise<void> {
    if (!id) return;
    if ((await tx.decision.count({ where: { supersedesId: id } })) > 0) return;
    await tx.decision.updateMany({ where: { id, status: 'SUPERSEDED' }, data: { status: 'ACTIVE' } });
  }

  /** 送られた項目だけを DB の列にする（undefined の項目は変えない）。 */
  private columns(input: DecisionInput) {
    return {
      title: input.title,
      detail: input.detail,
      reason: input.reason,
      rejected: input.rejected,
      decidedBy: emptyToNull(input.decidedBy),
      decidedAt: toJstDay(input.decidedAt),
      meetingOccurrenceId: emptyToNull(input.meetingOccurrenceId),
      status: input.status,
      supersedesId: emptyToNull(input.supersedesId),
      inquiryId: emptyToNull(input.inquiryId),
      requirementCodes: input.requirementCodes && normalizeCodes(input.requirementCodes),
      screenCodes: input.screenCodes && normalizeCodes(input.screenCodes),
      externalRef: emptyToNull(input.externalRef),
      source: input.source === undefined ? undefined : sourceInput(input.source),
      confidence: input.confidence,
      order: input.order,
    };
  }
}
