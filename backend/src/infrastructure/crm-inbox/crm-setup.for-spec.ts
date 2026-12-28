import { FakePrisma } from '../services/fake-prisma.for-spec';
import { parseCrmEvent, CrmContentEvent } from './crm-event';
import { CrmInboxService } from './crm-inbox.service';
import { CrmIngestService } from './crm-ingest.service';
import { CrmPlacementService } from './crm-placement.service';

export const ORG = 'org-1';
export const [A, B] = ['project-a', 'project-b'];

/** 受信箱の部品一式と、CRM から届いたことにする関数。 */
export function setup({ start = jest.fn(async (_occurrenceId: string): Promise<void> => undefined) } = {}) {
  const db = new FakePrisma();
  db.seed('organization', { id: ORG, name: '見本の会社', slug: 'sample' }, { id: 'org-2', name: '別の会社', slug: 'other' });
  db.seed(
    'project',
    { id: A, organizationId: ORG, name: '発注の見直し', slug: 'a' },
    { id: B, organizationId: ORG, name: '在庫の見直し', slug: 'b' },
    { id: 'project-x', organizationId: 'org-2', name: '別会社の案件', slug: 'x' },
  );
  db.seed('crmConnection', { id: 'conn', organizationId: ORG, tokenHash: 'h', secretEnc: 's' });
  const placement = new CrmPlacementService(db as any, { start } as any);
  const ingest = new CrmIngestService(db as any, placement);
  const inbox = new CrmInboxService(db as any, placement);
  let serial = 0;

  const receive = (body: Record<string, unknown>) => {
    const event = parseCrmEvent({
      specVersion: '1.0', eventId: `e${(serial += 1)}`, companyId: '5', companyName: '架空商事', projectIds: [], deals: [],
      occurredAt: '2026-12-01T00:00:00.000Z', ...body,
    });
    if (!event) throw new Error('形が違います');
    return ingest.receive('conn', event as CrmContentEvent);
  };
  const say = (messageId: string, text: string, { room = 'C1', data = {}, ...top }: Record<string, any> = {}) =>
    receive({ eventType: 'chat.message.created', data: { platform: 'slack', roomId: room, roomName: `部屋${room}`, messageId, text, userName: '佐藤', ...data }, ...top });
  const minutes = (data: Record<string, unknown> = {}, top: Record<string, unknown> = {}) =>
    receive({
      eventType: 'meeting.minutes.upserted',
      data: { meetingId: 'mt-1', title: '定例', startedAt: '2026-12-01T01:00:30.000Z', attendees: ['山田', '鈴木'], minutes: '一つめの議事録', ...data },
      ...top,
    });
  const thread = (title: string) => db.rows('crmInboxThread').find((row) => row.title === title)!;
  const idOf = (title: string) => thread(title).id as string;
  const texts = (projectId: string) => db.rows('iproActivityMessage').filter((m) => m.projectId === projectId).map((m) => m.content).sort();
  const documents = (projectId: string) => db.rows('iproActivityDocument').filter((d) => d.projectId === projectId).map((d) => d.content).sort();
  const meetings = (projectId: string) => db.rows('meetingOccurrence').filter((m) => m.projectId === projectId);
  const list = async (state: any = 'all') => (await inbox.list(ORG, { state })).threads;
  const customer = () => db.rows('crmCompany')[0].id as string;
  /** CRM の案件 ID から、こちらの ID。 */
  const dealId = (externalId: string) => db.rows('crmDeal').find((row) => row.externalId === externalId)!.id as string;
  return { db, start, inbox, ingest, placement, receive, say, minutes, thread, idOf, texts, documents, meetings, list, customer, dealId };
}
