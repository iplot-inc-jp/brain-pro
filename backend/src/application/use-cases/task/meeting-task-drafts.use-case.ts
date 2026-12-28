import { HttpException, Injectable } from '@nestjs/common';
import type { MeetingTaskDraft, Prisma } from '@prisma/client';
import { DomainError, EntityNotFoundError, parseJstDay, ValidationError } from '../../../domain';
import { readGone } from '../../../infrastructure/known-items/known-items';
import { PrismaService } from '../../../infrastructure/persistence/prisma/prisma.service';
import { GetTasksUseCase } from './get-tasks.use-case';
import { refreshTaskPlans } from './refresh-task-plans';
import { SuggestMeetingTasksUseCase, type SuggestMeetingTasksOutput } from './suggest-meeting-tasks.use-case';

const MAX_ATTEMPTS = 3;
/** これより前に始めた作成は、途中で止まったものとみなす（1回の処理は5分で打ち切られる） */
const STALLED_MS = 10 * 60_000;
const MAX_LISTED = 100;
const FAILURE = 'タスク候補を作成できませんでした。会議の「AIでタスクと日程を作成」から再度お試しください。';

export interface MeetingTaskDraftSummary {
  occurrenceId: string;
  title: string;
  heldAt: Date | null;
  /** PENDING=作成中 / READY=確認待ち / FAILED=作成できなかった / DONE=確認済み */
  status: MeetingTaskDraft['status'];
  /** まだ登録していない候補の件数 */
  count: number;
  error: string | null;
}
export type MeetingTaskDraftDetail = MeetingTaskDraftSummary & SuggestMeetingTasksOutput;

interface Scope {
  userId: string;
  projectId: string;
}
const EMPTY: SuggestMeetingTasksOutput = { tasks: [], known: [], milestones: [], cut: false };
const WITH_MEETING = { occurrence: { select: { id: true, projectId: true, title: true, heldAt: true } } } as const;
type DraftRow = Prisma.MeetingTaskDraftGetPayload<{ include: typeof WITH_MEETING }>;

/** 届いた会議の記録から自動で作る、タスクの候補。作っておき、人が確認して登録するまで残す。 */
@Injectable()
export class MeetingTaskDraftsUseCase {
  constructor(
    private readonly prisma: PrismaService,
    private readonly suggest: SuggestMeetingTasksUseCase,
    private readonly getTasks: GetTasksUseCase,
  ) {}

  /** 裏の処理から呼ぶ。やり直せば直りそうな失敗だけ、例外を返して作り直させる。 */
  async run(occurrenceId: string): Promise<void> {
    const draft = await this.prisma.meetingTaskDraft.findFirst({
      where: { occurrenceId, status: 'PENDING', occurrence: { isDeleted: false } },
      include: WITH_MEETING,
    });
    if (!draft) return;
    const { id, recordHash, occurrence } = draft;
    const claimed = await this.prisma.meetingTaskDraft.updateMany({
      where: { id, recordHash, status: 'PENDING', OR: [{ startedAt: null }, { startedAt: { lt: new Date(Date.now() - STALLED_MS) } }] },
      data: { startedAt: new Date(), attempts: { increment: 1 } },
    });
    if (claimed.count === 0) return;
    // 作っている間に記録が変わっていたら、書き込まない（新しい記録の依頼が別に届く）
    const save = (data: Prisma.MeetingTaskDraftUpdateManyMutationInput) =>
      this.prisma.meetingTaskDraft.updateMany({ where: { id, recordHash, status: 'PENDING' }, data });

    if (draft.attempts >= MAX_ATTEMPTS) {
      await save({ status: 'FAILED', error: draft.error ?? FAILURE });
      return;
    }
    try {
      const userId = await this.actor(occurrence.projectId);
      const result = await this.suggest.execute({ userId, projectId: occurrence.projectId, meetingOccurrenceId: occurrenceId });
      await save({
        status: result.tasks.length > 0 ? 'READY' : 'DONE',
        result: result as unknown as Prisma.InputJsonValue,
        error: null,
      });
    } catch (error) {
      const known = error instanceof DomainError || error instanceof HttpException;
      const message = known ? error.message : FAILURE;
      const worthRetry = !known || (error instanceof HttpException && error.getStatus() >= 500);
      if (worthRetry && draft.attempts + 1 < MAX_ATTEMPTS) {
        await save({ startedAt: null, error: message });
        throw error;
      }
      await save({ status: 'FAILED', error: message });
    }
  }

  /** 新しい順。確認済みのものも返す（status で見分ける）。 */
  async list({ userId, projectId }: Scope): Promise<MeetingTaskDraftSummary[]> {
    const rows = await this.prisma.meetingTaskDraft.findMany({
      where: { occurrence: { projectId, isDeleted: false } },
      include: WITH_MEETING,
      orderBy: { createdAt: 'desc' },
      take: MAX_LISTED,
    });
    return (await this.refresh(rows, { userId, projectId })).map(({ tasks: _tasks, known: _known, milestones: _milestones, cut: _cut, ...summary }) => summary);
  }

  async get({ occurrenceId, ...scope }: Scope & { occurrenceId: string }): Promise<MeetingTaskDraftDetail> {
    return (await this.refresh([await this.require(scope.projectId, occurrenceId)], scope))[0];
  }

  /** 確認を終えた印を付ける・外す。 */
  async finish({ projectId, occurrenceId, done }: Scope & { occurrenceId: string; done: boolean }): Promise<void> {
    const { id, status, result } = await this.require(projectId, occurrenceId);
    if (status === 'PENDING') throw new ValidationError('タスク候補を作成中です。作成後に再度お試しください。');
    await this.prisma.meetingTaskDraft.update({ where: { id }, data: { status: done ? 'DONE' : result ? 'READY' : 'FAILED' } });
  }

  private async refresh(rows: DraftRow[], scope: Scope): Promise<MeetingTaskDraftDetail[]> {
    const stored = rows.map((row) => (row.status === 'PENDING' ? null : (row.result as unknown as SuggestMeetingTasksOutput | null)));
    const today = parseJstDay(new Date().toISOString())!;
    const [tasks, gone] = stored.some(Boolean)
      ? await Promise.all([
          this.getTasks.execute(scope).then((found) => found.tasks),
          readGone(this.prisma, 'task', { projectId: scope.projectId }),
        ])
      : [[], []];
    return rows.map(({ occurrence, status, error }, i) => {
      const plans = stored[i] ? refreshTaskPlans(stored[i], tasks, gone, today) : EMPTY;
      const { id: occurrenceId, title, heldAt } = occurrence;
      return { occurrenceId, title, heldAt, status, count: plans.tasks.length, error: status === 'FAILED' ? error : null, ...plans };
    });
  }

  private async require(projectId: string, occurrenceId: string): Promise<DraftRow> {
    const row = await this.prisma.meetingTaskDraft.findFirst({
      where: { occurrenceId, occurrence: { projectId, isDeleted: false } },
      include: WITH_MEETING,
    });
    if (!row) throw new EntityNotFoundError('MeetingTaskDraft', occurrenceId);
    return row;
  }

  /** AI を使う人。CRM をつないだ人が、いまも会社の管理者ならその人。離れていれば、ほかの管理者。 */
  private async actor(projectId: string): Promise<string> {
    const project = await this.prisma.project.findUnique({ where: { id: projectId }, select: { organizationId: true } });
    const organizationId = project!.organizationId;
    const [connection, managers] = await Promise.all([
      this.prisma.crmConnection.findUnique({ where: { organizationId }, select: { createdById: true } }),
      this.prisma.organizationMember.findMany({
        where: { organizationId, role: { in: ['OWNER', 'ADMIN'] } },
        select: { userId: true },
        orderBy: { createdAt: 'asc' },
      }),
    ]);
    const actor = managers.find(({ userId }) => userId === connection?.createdById) ?? managers[0];
    if (!actor) throw new ValidationError('会社に管理者がいないため、タスク候補を作成できませんでした。');
    return actor.userId;
  }
}
