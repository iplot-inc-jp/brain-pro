import { randomUUID } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import { parseCrmEvent, CrmContentEvent } from './crm-event';
import { CrmInboxService } from './crm-inbox.service';
import { CrmIngestService } from './crm-ingest.service';
import { CrmPlacementService } from './crm-placement.service';

/**
 * 同時に届いたときの行ロックは偽の DB では確かめられないので、手元の Postgres で動かす。
 *   CRM_TEST_DATABASE_URL=postgresql://…@localhost:…/… node_modules/.bin/jest crm-ingest.postgres
 * 手元（localhost）以外の DB では動かさない。作った会社は最後に消す。
 */
const url = process.env.CRM_TEST_DATABASE_URL ?? '';
const local = url !== '' && ['localhost', '127.0.0.1'].includes(new URL(url).hostname);

(local ? describe : describe.skip)('CRM受信箱: 同時に届いたとき（Postgres）', () => {
  let prisma: PrismaClient;
  let organizationId: string;
  let projectId: string;
  let connectionId: string;
  let ingest: CrmIngestService;
  let inbox: CrmInboxService;

  beforeAll(async () => {
    prisma = new PrismaClient({ datasources: { db: { url } } });
    const slug = `crm-test-${randomUUID()}`;
    ({ id: organizationId } = await prisma.organization.create({ data: { name: '見本の会社', slug } }));
    ({ id: projectId } = await prisma.project.create({ data: { organizationId, name: '見本の案件', slug } }));
    ({ id: connectionId } = await prisma.crmConnection.create({ data: { organizationId, tokenHash: slug, secretEnc: '-' } }));
    const placement = new CrmPlacementService(prisma as never);
    ingest = new CrmIngestService(prisma as never, placement);
    inbox = new CrmInboxService(prisma as never, placement);
  });
  afterAll(async () => {
    await prisma.organization.delete({ where: { id: organizationId } });
    await prisma.$disconnect();
  });

  const say = (room: string, message: string, companyId = '5') =>
    ingest.receive(connectionId, parseCrmEvent({
      specVersion: '1.0', eventId: randomUUID(), eventType: 'chat.message.created', companyId, companyName: `お客様${companyId}`,
      projectIds: [], deals: [], occurredAt: new Date().toISOString(),
      data: { platform: 'slack', roomId: room, roomName: room, messageId: message, text: message },
    }) as CrmContentEvent);
  const threads = (externalId: string) => prisma.crmInboxThread.findMany({ where: { connectionId, externalId }, include: { items: true } });

  it('新しいお客様の新しい部屋の発言が10件同時に届いても、部屋は1つで、1件も失わない（20回）', async () => {
    for (let round = 0; round < 20; round += 1) {
      await Promise.all(Array.from({ length: 10 }, (_, i) => say(`room-${round}`, `m${i}`, `c${round}`)));
      const [thread, ...others] = await threads(`room-${round}`);
      expect(others).toEqual([]);
      expect([thread.itemCount, thread.items.length]).toEqual([10, 10]);
    }
  }, 60_000);

  it('同じ部屋が2つのお客様から同時に届いても止まらず、部屋は1つのまま、既定には勝手に入らない', async () => {
    await say('shared', 'm0', 'c0');
    for (const company of await prisma.crmCompany.findMany({ where: { connectionId, externalId: { in: ['c0', 'c1'] } } })) {
      await inbox.setCompanyDefault(organizationId, company.id, projectId);
    }
    await Promise.all(Array.from({ length: 20 }, (_, i) => say('shared', `m${i}`, `c${i % 2}`)));
    const [thread, ...others] = await threads('shared');
    expect(others).toEqual([]);
    expect(thread).toMatchObject({ itemCount: 20, customerChanged: true, placedProjectId: null, pending: false });
    expect(await prisma.iproActivityMessage.count({ where: { projectId, externalRoomId: 'shared' } })).toBe(0);
  }, 60_000);

  it('割り当てている最中に届いた発言も、割り当て先に入る', async () => {
    await say('busy', 'm0');
    const [{ id }] = await threads('busy');
    await Promise.all([inbox.assign(organizationId, [id], projectId), ...Array.from({ length: 10 }, (_, i) => say('busy', `m${i}`))]);
    expect(await inbox.resume(organizationId)).toMatchObject({ unfinished: 0, failed: 0 });
    expect(await prisma.iproActivityMessage.count({ where: { projectId, externalRoomId: 'busy' } })).toBe(10);
  }, 60_000);

  describe('案件', () => {
    const deal = (id: string, name = `案件${id}`) => ({ id, name });
    const about = (room: string, message: string, deals: Array<{ id: string; name: string }>, customer = '9') =>
      ingest.receive(connectionId, parseCrmEvent({
        specVersion: '1.0', eventId: randomUUID(), eventType: 'chat.message.created', customer: { id: customer, name: `お客様${customer}` }, deals,
        occurredAt: new Date().toISOString(), data: { platform: 'slack', roomId: room, roomName: room, messageId: message, text: message },
      }) as CrmContentEvent);
    const stored = (externalId: string) => prisma.crmDeal.findUniqueOrThrow({ where: { connectionId_externalId: { connectionId, externalId } }, include: { links: true } });
    const placedIn = (project: string, rooms: string[]) => prisma.iproActivityMessage.count({ where: { projectId: project, externalRoomId: { in: rooms } } });

    it('新しい案件の新しい部屋が10件同時に届いても、案件は1つで、部屋はすべてつながる（20回）', async () => {
      for (let round = 0; round < 20; round += 1) {
        await Promise.all(Array.from({ length: 10 }, (_, i) => about(`d${round}-${i}`, 'm', [deal(`n${round}`)], `n${round}`)));
        expect((await stored(`n${round}`)).links).toHaveLength(10);
      }
    }, 60_000);

    it('受信の最中に案件のプロジェクトを決めても、入れ残しが出ない（20回）', async () => {
      const other = await prisma.project.create({ data: { organizationId, name: '別の見本', slug: randomUUID() } });
      for (let round = 0; round < 20; round += 1) {
        const rooms = Array.from({ length: 8 }, (_, i) => `r${round}-${i}`);
        await about(rooms[0], 'first', [deal(`r${round}`)]);
        const { id } = await stored(`r${round}`);
        await inbox.setDealProject(organizationId, id, projectId);
        await Promise.all([
          ...rooms.map((room) => about(room, 'm', [deal(`r${round}`)])),
          inbox.setDealProject(organizationId, id, other.id),
        ]);
        while ((await inbox.resume(organizationId)).unfinished > 0);
        expect([await placedIn(projectId, rooms), await placedIn(other.id, rooms)]).toEqual([0, 9]);
      }
    }, 120_000);

    it('同じ案件を2つのお客様から、案件の並びを変えて同時に受け取っても止まらない（10回）', async () => {
      for (let round = 0; round < 10; round += 1) {
        const [a, b] = [deal(`x${round}`), deal(`y${round}`)];
        const results = await Promise.allSettled(
          Array.from({ length: 10 }, (_, i) => about(`x${round}-${i}`, 'm', i % 2 ? [a, b] : [b, a], `x${i % 2}`)),
        );
        expect(results.filter((result) => result.status === 'rejected')).toEqual([]);
        expect((await stored(`x${round}`)).links).toHaveLength(10);
      }
    }, 60_000);
  });
});
