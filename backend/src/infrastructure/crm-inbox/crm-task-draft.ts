import { createHash } from 'node:crypto';
import type { MeetingOccurrence, Prisma } from '@prisma/client';

/** 過去の会議をまとめて割り当てたときに、終わった話の候補を大量に作らないよう、最近の会議だけを対象にする */
const RECENT_MS = 14 * 86_400_000;

type Recorded = Pick<MeetingOccurrence, 'id' | 'heldAt' | 'minutes' | 'decisions' | 'nextActions'>;

/** 届いた会議のタスク候補を「作成待ち」にする。作る必要がなければ false。 */
export async function queueTaskDraft(tx: Prisma.TransactionClient, meeting: Recorded): Promise<boolean> {
  const { id: occurrenceId, heldAt } = meeting;
  const record = [meeting.minutes, meeting.decisions, meeting.nextActions].map((text) => (text ?? '').replace(/\r\n/g, '\n').trim());
  if (!record.some(Boolean) || !heldAt || heldAt.getTime() < Date.now() - RECENT_MS) return false;

  const recordHash = createHash('sha256').update(record.join('\u0000')).digest('hex');
  const draft = await tx.meetingTaskDraft.findUnique({ where: { occurrenceId } });
  if (draft && (draft.status === 'DONE' || draft.recordHash === recordHash)) return false;
  await tx.meetingTaskDraft.upsert({
    where: { occurrenceId },
    create: { occurrenceId, recordHash },
    update: { recordHash, status: 'PENDING', startedAt: null, attempts: 0, error: null },
  });
  return true;
}
