import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../persistence/prisma/prisma.service';
import { JobService } from './job.service';

/** これより前に頼んだのに作られていないものは、依頼が失われたとみなす */
const LOST_MS = 15 * 60_000;

/** タスク候補の作成を、裏の処理に頼む。 */
@Injectable()
export class MeetingTaskDraftQueue {
  private readonly logger = new Logger(MeetingTaskDraftQueue.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly jobs: JobService,
  ) {}

  async start(occurrenceId: string): Promise<void> {
    const { occurrence } = await this.prisma.meetingTaskDraft.update({
      where: { occurrenceId },
      data: { requestedAt: new Date() },
      include: { occurrence: { select: { projectId: true } } },
    });
    const job = this.jobs.enqueue('MEETING_TASKS', { occurrenceId }, { projectId: occurrence.projectId });
    if (this.jobs.inBackground) await job;
    // 手元では、頼んだその場で AI が動く。受信の返事を待たせない
    else void job.catch((error: unknown) => this.logger.error(error instanceof Error ? error.message : String(error)));
  }

  /** 頼んだまま作られていないものを、もう一度頼む。 */
  async resume(projectId: string): Promise<void> {
    const lost = await this.prisma.meetingTaskDraft.findMany({
      where: { status: 'PENDING', requestedAt: { lt: new Date(Date.now() - LOST_MS) }, occurrence: { projectId, isDeleted: false } },
      select: { occurrenceId: true },
      take: 10,
    });
    for (const { occurrenceId } of lost) await this.start(occurrenceId);
  }
}
