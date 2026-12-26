import { FakePrisma } from '../services/fake-prisma.for-spec';
import { parseCrmEvent, CrmContentEvent } from './crm-event';
import { CrmInboxService } from './crm-inbox.service';
import { CrmIngestService } from './crm-ingest.service';
import { CrmPlacementService } from './crm-placement.service';

const ORG = 'org-1';
const [A, B] = ['project-a', 'project-b'];

function setup() {
  const db = new FakePrisma();
  db.seed('organization', { id: ORG, name: '見本の会社', slug: 'sample' }, { id: 'org-2', name: '別の会社', slug: 'other' });
  db.seed(
    'project',
    { id: A, organizationId: ORG, name: '発注の見直し', slug: 'a' },
    { id: B, organizationId: ORG, name: '在庫の見直し', slug: 'b' },
    { id: 'project-x', organizationId: 'org-2', name: '別会社の案件', slug: 'x' },
  );
  db.seed('crmConnection', { id: 'conn', organizationId: ORG, tokenHash: 'h', secretEnc: 's' });
  const placement = new CrmPlacementService(db as any);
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
  return { db, inbox, ingest, placement, receive, say, minutes, thread, idOf, texts, documents, meetings, list, customer };
}

describe('CRM受信箱: チャットの割り当て', () => {
  it('割り当てるまで、どのプロジェクトにも現れない', async () => {
    const s = setup();
    await expect(s.say('m1', 'はじめまして')).resolves.toEqual({ duplicate: false });
    await s.minutes();

    expect(s.db.rows('iproActivityMessage')).toEqual([]);
    expect(s.db.rows('iproActivityDocument')).toEqual([]);
    expect(s.db.rows('meetingOccurrence')).toEqual([]);
    expect(await s.list('unassigned')).toMatchObject([{ state: 'UNASSIGNED', project: null }, { state: 'UNASSIGNED', project: null }]);
  });

  it('割り当てると、それまでの発言もこれから届く発言も、チャット履歴と文書検索の表に入る', async () => {
    const s = setup();
    await s.say('m1', '一つめ');
    await s.say('m2', '二つめ');
    const result = await s.inbox.assign(ORG, [s.idOf('部屋C1')], A);
    await s.say('m3', '三つめ');

    expect(result).toEqual({ projectId: A, changed: 1, unfinished: 0, failed: 0, kept: [] });
    expect(s.texts(A)).toEqual(['一つめ', '三つめ', '二つめ'].sort());
    expect(s.documents(A)).toEqual(s.texts(A));
    expect(s.db.rows('iproActivityRoom')).toMatchObject([{ projectId: A, platform: 'slack', externalRoomId: 'C1', name: '部屋C1' }]);
    expect(s.db.rows('iproActivityMessage').every((m) => m.origin === 'crm')).toBe(true);
    expect(await s.list()).toMatchObject([{ state: 'ASSIGNED', byHand: true, count: 3, unfinished: false, project: { id: A, name: '発注の見直し' } }]);
  });

  it('同じ発言が送り直されたら上書きし、同じイベントなら何もしない', async () => {
    const s = setup();
    await s.say('m1', '元の文', { eventId: 'x1', data: { media: [{ name: '図.png' }] } });
    await s.inbox.assign(ORG, [s.idOf('部屋C1')], A);
    await expect(s.say('m1', '直した文', { eventId: 'x2' })).resolves.toEqual({ duplicate: false });
    await expect(s.say('m1', '直した文', { eventId: 'x2' })).resolves.toEqual({ duplicate: true });

    expect(s.texts(A)).toEqual(['直した文']);
    expect(s.documents(A)).toEqual(['直した文']);
    expect(s.db.rows('iproActivityMessage')[0]).toMatchObject({ hasMedia: false, media: null });
    expect(s.thread('部屋C1').itemCount).toBe(1);
  });

  it('お客様の既定は、人が選んでいないものだけに、今あるものとこれから届くものの両方で効く', async () => {
    const s = setup();
    await s.say('m1', '既定に従う', { room: 'C1' });
    await s.say('m2', '人が選んだ', { room: 'C2' });
    await s.inbox.assign(ORG, [s.idOf('部屋C2')], B);
    await s.inbox.setCompanyDefault(ORG, s.customer(), A);
    await s.say('m3', 'あとから届いた部屋', { room: 'C3' });

    expect(s.texts(A)).toEqual(['あとから届いた部屋', '既定に従う'].sort());
    expect(s.texts(B)).toEqual(['人が選んだ']);
    expect(await s.list('unassigned')).toEqual([]);

    // 人が選んだものを外すと、お客様の既定に戻る。既定も外すと、未割り当てに戻る
    await s.inbox.assign(ORG, [s.idOf('部屋C2')], null);
    expect(s.texts(A)).toHaveLength(3);
    expect(s.texts(B)).toEqual([]);
    await s.inbox.setCompanyDefault(ORG, s.customer(), null);
    expect(s.texts(A)).toEqual([]);
    expect(await s.list('unassigned')).toHaveLength(3);
  });

  it('割り当て先を変えると中身ごと移り、そのプロジェクトの別の受信元から届いたものは残る', async () => {
    const s = setup();
    await s.say('m1', '一つめ');
    await s.say('m2', '二つめ');
    // 同じ部屋を、このプロジェクトの ipro-db 受信元でも受け取っていた
    s.db.seed('iproActivityRoom', { id: 'r', projectId: A, platform: 'slack', externalRoomId: 'C1' });
    s.db.seed('iproActivityMessage', { id: 'own', projectId: A, activityRoomId: 'r', platform: 'slack', externalRoomId: 'C1', externalMessageId: 'm1', content: '元からあった一つめ', sentAt: new Date(), receivedEventId: 'ipro-1' });
    s.db.seed('iproActivityDocument', { id: 'own-doc', projectId: A, source: 'chat', sourceRef: 'slack:C1:m1', platform: 'slack', roomId: 'C1', content: '元からあった一つめ', occurredAt: new Date(), eventId: 'ipro-1' });

    await s.inbox.assign(ORG, [s.idOf('部屋C1')], A);
    expect(s.texts(A)).toEqual(['二つめ', '元からあった一つめ'].sort());
    // 移す発言は、フォルダの分類からも外れる
    const moved = s.db.rows('iproActivityDocument').find((d) => d.content === '二つめ')!;
    s.db.seed('knowledgeFolder', { id: 'f', projectId: A, name: '要確認' });
    s.db.seed('knowledgeFolderItem', { id: 'fi', folderId: 'f', projectId: A, itemType: 'CHAT', itemId: moved.id }, { id: 'fi2', folderId: 'f', projectId: A, itemType: 'CHAT', itemId: 'own-doc' });

    await s.inbox.assign(ORG, [s.idOf('部屋C1')], B);
    expect(s.texts(A)).toEqual(['元からあった一つめ']);
    expect(s.documents(A)).toEqual(['元からあった一つめ']);
    expect(s.texts(B)).toEqual(['一つめ', '二つめ']);
    expect(s.db.rows('knowledgeFolderItem').map((row) => row.id)).toEqual(['fi2']);

    await s.inbox.assign(ORG, [s.idOf('部屋C1')], null);
    expect(s.texts(B)).toEqual([]);
    expect(s.db.rows('iproActivityRoom').map((room) => room.projectId)).toEqual([A]);
  });

  describe('CRM で部屋のお客様が付け替えられたとき', () => {
    async function moved(handAssigned: boolean) {
      const s = setup();
      const other = { companyId: '6', companyName: '見本食品' };
      await s.say('x1', '見本食品の別の部屋', { room: 'C6', ...other });
      const next = s.customer();
      await s.inbox.setCompanyDefault(ORG, next, B);
      await s.say('m1', '架空商事との話');
      await s.say('m2', '直す前');
      const first = s.db.rows('crmCompany').find((row) => row.externalId === '5')!.id;
      if (handAssigned) await s.inbox.assign(ORG, [s.idOf('部屋C1')], A);
      else await s.inbox.setCompanyDefault(ORG, first, A);
      expect(s.texts(A)).toHaveLength(2);
      await s.say('m2', '直した後', other);
      return { ...s, other, next, id: s.idOf('部屋C1') };
    }

    it('部屋は1つのまま新しいお客様へ移り、前のお客様の発言は新しいお客様の既定に勝手に入らない', async () => {
      const s = await moved(false);
      await s.say('m3', '見本食品との話', s.other);

      expect(s.db.rows('crmInboxThread').filter((row) => row.externalId === 'C1')).toMatchObject([{ companyId: s.next, itemCount: 3 }]);
      expect(s.texts(A)).toEqual([]);
      expect(s.texts(B)).toEqual(['見本食品の別の部屋']);
      const waiting = { id: s.id, state: 'UNASSIGNED', customerChanged: true, project: null, unfinished: false };
      expect(await s.list('unassigned')).toMatchObject([waiting]);
      expect(await s.inbox.list(ORG, {})).toMatchObject({ unassigned: 1, unfinished: 0 });

      // 既定を決め直しても入らない。人がこの部屋を「既定に従う」にして、はじめて入る
      await s.inbox.setCompanyDefault(ORG, s.next, A);
      expect(s.texts(A)).toEqual(['見本食品の別の部屋']);
      await s.inbox.assign(ORG, [s.id], null);
      expect(s.texts(A)).toEqual(['架空商事との話', '直した後', '見本食品との話', '見本食品の別の部屋'].sort());
      expect(await s.list('unassigned')).toEqual([]);
    });

    it('前のお客様のときに受け取った発言が遅れて送り直されても、部屋は前のお客様へ戻らない', async () => {
      const s = setup();
      await s.say('m1', '一つめ', { eventId: 'crm-chat-1-c5-aaa' });
      await s.say('m2', '二つめ', { companyId: '6', companyName: '見本食品' });
      await expect(s.say('m1', '一つめ', { eventId: 'crm-chat-1-c5-aaa' })).resolves.toEqual({ duplicate: true });
      expect((await s.inbox.list(ORG, {})).companies).toMatchObject([{ name: '見本食品' }]);
    });

    it('人が選んだ割り当て先は変えないが、確かめられるように印を付け、選び直したら消す', async () => {
      const s = await moved(true);
      expect(s.texts(A)).toEqual(['架空商事との話', '直した後'].sort());
      const row = async () => (await s.list()).find((thread) => thread.id === s.id);
      expect(await row()).toMatchObject({ state: 'ASSIGNED', companyId: s.next, customerChanged: true, project: { id: A } });
      await s.inbox.assign(ORG, [s.id], A);
      expect(await row()).toMatchObject({ customerChanged: false });
    });
  });

  it.each(['P2002', 'P2034'])('同時に作ろうとしてぶつかったら（%s）、エラーを返さずにやり直す', async (code) => {
    const s = setup();
    const threads = s.db.crmInboxThread;
    let collisions = 0;
    s.db.crmInboxThread = {
      ...threads,
      upsert: (args: any) => ((collisions += 1) <= 2 ? Promise.reject(Object.assign(new Error('collision'), { code })) : threads.upsert(args)),
    };
    await expect(s.say('m1', '一つめ')).resolves.toEqual({ duplicate: false });
    expect(collisions).toBe(3);
    expect(s.db.rows('crmInboxItem')).toHaveLength(1);
  });

  it('発言が多い部屋も、発言ごとに問い合わせずに写す', async () => {
    const s = setup();
    await s.say('m0', '最初');
    const threadId = s.idOf('部屋C1');
    s.db.seed('crmInboxItem', ...Array.from({ length: 1300 }, (_, i) => ({
      id: `i${i}`, threadId, externalId: `n${i}`, eventId: `n${i}`, occurredAt: new Date(),
      data: { platform: 'slack', roomId: 'C1', messageId: `n${i}`, text: `発言${i}` },
    })));
    const before = s.db.statements;
    await expect(s.inbox.assign(ORG, [threadId], A)).resolves.toMatchObject({ unfinished: 0 });
    expect(s.texts(A)).toHaveLength(1301);
    expect(s.db.statements - before).toBeLessThan(60);
  });

  it('時間内に終わらなかった分は、続きから写せる', async () => {
    const s = setup();
    await s.say('m1', '一つめ');
    await s.minutes();
    jest.spyOn(s.placement, 'budgetMs', 'get').mockReturnValue(0);
    const ids = s.db.rows('crmInboxThread').map((row) => row.id);
    await expect(s.inbox.assign(ORG, ids, A)).resolves.toMatchObject({ unfinished: 2 });
    expect((await s.list()).map((row) => row.unfinished)).toEqual([true, true]);

    jest.restoreAllMocks();
    await expect(s.inbox.resume(ORG)).resolves.toMatchObject({ unfinished: 0, failed: 0 });
    expect(s.texts(A)).toEqual(['一つめ']);
    expect(s.meetings(A)).toHaveLength(1);
  });

  it('写すのに失敗しても、届いた中身は失わず、次に続きから写す', async () => {
    const s = setup();
    await s.say('m1', '一つめ');
    await s.inbox.assign(ORG, [s.idOf('部屋C1')], A);
    const room = s.db.iproActivityRoom;
    s.db.iproActivityRoom = { ...room, upsert: async () => { throw new Error('接続が切れました'); } };
    await expect(s.say('m2', '二つめ')).resolves.toEqual({ duplicate: false });
    expect(s.texts(A)).toEqual(['一つめ']);
    await expect(s.inbox.resume(ORG)).resolves.toMatchObject({ unfinished: 1, failed: 1 });

    s.db.iproActivityRoom = room;
    await s.say('m3', '三つめ');
    expect(s.texts(A)).toHaveLength(3);
  });
});

describe('CRM受信箱: 議事録の割り当て', () => {
  it('実会議を1件作り、送り直しではその1件を直す', async () => {
    const s = setup();
    await s.minutes({ decisions: '金額は据え置き', url: 'https://crm.example.com/meetings?id=1' });
    await s.inbox.assign(ORG, [s.idOf('定例')], A);
    expect(s.meetings(A)).toMatchObject([{
      title: '定例', heldAt: new Date('2026-12-01T01:00:30.000Z'), attendees: '山田、鈴木', minutes: '一つめの議事録',
      decisions: '金額は据え置き', nextActions: null, source: 'CRM', sourceRef: 'mt-1', meetingId: null,
    }]);

    await s.minutes({ minutes: '直した議事録', decisions: null });
    expect(s.meetings(A)).toHaveLength(1);
    expect(s.meetings(A)[0]).toMatchObject({ minutes: '直した議事録', decisions: null });
  });

  it('送り直しで上書きするのは、Brain Pro で人が直していない欄だけ', async () => {
    const s = setup();
    await s.minutes({ nextActions: '見積もりを送る' });
    await s.inbox.assign(ORG, [s.idOf('定例')], A);
    const [row] = s.meetings(A);
    // 画面で保存すると、日時は分までになり、前後の空白が落ちる。中身を変えていない欄は「直した」とみなさない
    await s.db.meetingOccurrence.update({
      where: { id: row.id },
      data: { minutes: '人が直した議事録', nextActions: null, heldAt: new Date('2026-12-01T01:00:00.000Z'), attendees: '山田、鈴木 ' },
    });
    await s.minutes({ title: '定例（12月）', minutes: '二つめ', nextActions: '見積もりを送り直す', attendees: ['山田'], startedAt: '2026-12-01T02:00:00Z' });
    expect(s.meetings(A)[0]).toMatchObject({
      title: '定例（12月）', attendees: '山田', heldAt: new Date('2026-12-01T02:00:00Z'), minutes: '人が直した議事録', nextActions: null,
    });
    await s.minutes({ minutes: '三つめ', attendees: ['山田'] });
    expect(s.meetings(A)[0]).toMatchObject({ minutes: '人が直した議事録', attendees: '山田' });
  });

  it('CRM で元の文に戻したときも、その通りに直る（イベントの ID が前と同じになる）', async () => {
    const s = setup();
    await s.minutes({ minutes: '甲' }, { eventId: 'hash-甲' });
    await s.inbox.assign(ORG, [s.idOf('定例')], A);
    await s.minutes({ minutes: '乙' }, { eventId: 'hash-乙' });
    await expect(s.minutes({ minutes: '甲' }, { eventId: 'hash-甲' })).resolves.toEqual({ duplicate: false });
    expect(s.meetings(A)[0].minutes).toBe('甲');
  });

  it('送られてこなかった項目は、前の値のまま残す', async () => {
    const s = setup();
    await s.minutes({ decisions: '決めたこと' });
    await s.inbox.assign(ORG, [s.idOf('定例')], A);
    await s.receive({ eventType: 'meeting.minutes.upserted', data: { meetingId: 'mt-1', minutes: '本文だけ' } });
    expect(s.meetings(A)[0]).toMatchObject({ title: '定例', decisions: '決めたこと', minutes: '本文だけ' });
  });

  it('何も付いていない会議は、割り当て先を変えると移る。検索用の要約も残さない', async () => {
    const s = setup();
    await s.minutes();
    await s.inbox.assign(ORG, [s.idOf('定例')], A);
    const old = s.meetings(A)[0].id;
    const rag = { projectId: A, featureType: 'MEETING', scopeLevel: 'COMPONENT', targetKey: A, sourceUrl: '/', title: 't', summary: 's', content: 'c', searchText: 's', sourceHash: 'h', model: 'm', promptVersion: 'v' };
    s.db.seed('ragDocument', { ...rag, id: 'gone', sourceKey: `occurrence:${old}` }, { ...rag, id: 'stay', sourceKey: 'occurrence:other' });
    await expect(s.inbox.assign(ORG, [s.idOf('定例')], B)).resolves.toMatchObject({ kept: [], unfinished: 0 });
    expect(s.meetings(A)).toEqual([]);
    expect(s.meetings(B)).toHaveLength(1);
    expect(s.db.rows('ragDocument').map((row) => row.id)).toEqual(['stay']);
  });

  it.each([
    ['documents', (s: any, id: string) => {
      s.db.seed('meeting', { id: 'series', projectId: A, name: '週次' });
      s.db.seed('meetingDocument', { id: 'd', projectId: A, meetingId: 'series', occurrenceId: id });
    }],
    ['decisions', (s: any, id: string) => s.db.seed('decision', { id: 'd', projectId: A, title: '据え置き', meetingOccurrenceId: id })],
    ['inquiries', (s: any, id: string) => s.db.seed('inquiry', { id: 'q', projectId: A, title: '確認', meetingOccurrenceId: id })],
    ['series', (s: any, id: string) => {
      s.db.seed('meeting', { id: 'series', projectId: A, name: '週次' });
      return s.db.meetingOccurrence.update({ where: { id }, data: { meetingId: 'series' } });
    }],
    ['edited', (s: any, id: string) => s.db.meetingOccurrence.update({ where: { id }, data: { agenda: '人が書いた議題' } })],
    ['edited', (s: any, id: string) => s.db.meetingOccurrence.update({ where: { id }, data: { minutes: '人が直した' } })],
  ])('%s がある会議は元の場所に残し、新しい割り当て先には別に作って、そのことを知らせる', async (reason, attach) => {
    const s = setup();
    await s.minutes();
    await s.inbox.assign(ORG, [s.idOf('定例')], A);
    const old = s.meetings(A)[0].id;
    await attach(s, old);

    const result = await s.inbox.assign(ORG, [s.idOf('定例')], B);
    expect(result.kept).toEqual([{ threadId: s.idOf('定例'), title: '定例', project: { id: A, name: '発注の見直し' }, reasons: [reason] }]);
    expect(s.meetings(A).map((row) => row.id)).toEqual([old]);
    expect(s.meetings(B)).toMatchObject([{ minutes: '一つめの議事録' }]);

    // 送り直しは新しいほうだけに入る。元へ戻したら、残っていた会議を使い、二つめは作らない
    await s.minutes({ title: '定例2' });
    expect(s.meetings(A)[0].title).toBe('定例');
    await s.inbox.assign(ORG, [s.db.rows('crmInboxThread')[0].id], A);
    expect(s.meetings(A).map((row) => [row.id, row.title])).toEqual([[old, '定例2']]);
    expect(s.meetings(B)).toEqual([]);
  });

  it('プロジェクト側で消された会議は、送り直しでは作り直さず、割り当て直したときだけ作る', async () => {
    const s = setup();
    await s.minutes();
    await s.inbox.assign(ORG, [s.idOf('定例')], A);
    await s.db.meetingOccurrence.delete({ where: { id: s.meetings(A)[0].id } });
    await s.minutes({ minutes: '二つめ' });
    expect(s.meetings(A)).toEqual([]);
    expect(await s.list()).toMatchObject([{ removedInProject: true, state: 'ASSIGNED' }]);

    await s.inbox.assign(ORG, [s.idOf('定例')], A);
    expect(s.meetings(A)).toMatchObject([{ minutes: '二つめ' }]);
    expect(await s.list()).toMatchObject([{ removedInProject: false }]);
  });

  it('CRM で会議のお客様が付け替えられたら、中身は丸ごと送り直されるので、新しいお客様の既定に従う', async () => {
    const s = setup();
    await s.minutes();
    await s.inbox.setCompanyDefault(ORG, s.customer(), A);
    await s.say('m1', '別のお客様', { companyId: '6', companyName: '見本食品', room: 'C6' });
    const other = s.db.rows('crmCompany').find((row) => row.externalId === '6')!;
    await s.inbox.setCompanyDefault(ORG, other.id, B);
    await s.minutes({}, { companyId: '6', companyName: '見本食品' });
    expect(s.meetings(A)).toEqual([]);
    expect(s.meetings(B)).toHaveLength(1);
    expect((await s.list()).filter((row) => row.kind === 'MEETING')).toMatchObject([{ customerChanged: false, project: { id: B } }]);
  });
});

describe('CRM受信箱: 取り込まない・プロジェクトの削除・会社の境目', () => {
  it('取り込まないものは一覧の既定から外れ、中身も入らない。戻すと、前の割り当てに戻る', async () => {
    const s = setup();
    await s.say('m1', '一つめ');
    const id = s.idOf('部屋C1');
    await s.inbox.assign(ORG, [id], A);
    await s.inbox.setIgnored(ORG, [id], true);
    await s.say('m2', '二つめ');
    expect(s.texts(A)).toEqual([]);
    expect(await s.list('unassigned')).toEqual([]);
    expect(await s.list('all')).toEqual([]);
    expect(await s.list('ignored')).toMatchObject([{ state: 'IGNORED', count: 2 }]);

    await s.inbox.setIgnored(ORG, [id], false);
    expect(s.texts(A)).toEqual(['一つめ', '二つめ']);
  });

  it('取り込まないものにプロジェクトを選ぶと、取り込みに戻る', async () => {
    const s = setup();
    await s.say('m1', '一つめ');
    const id = s.idOf('部屋C1');
    await s.inbox.setIgnored(ORG, [id], true);
    await s.inbox.assign(ORG, [id], B);
    expect(s.texts(B)).toEqual(['一つめ']);
  });

  it('プロジェクトを消すと未割り当てに戻り、別のプロジェクトへ割り当て直せる', async () => {
    const s = setup();
    await s.say('m1', '一つめ');
    await s.minutes();
    await s.inbox.assign(ORG, [s.idOf('部屋C1')], A);
    await s.inbox.setCompanyDefault(ORG, s.customer(), A);
    await s.db.project.delete({ where: { id: A } });
    expect(await s.list('unassigned')).toHaveLength(2);
    await s.say('m2', '二つめ');
    expect(s.db.rows('iproActivityMessage')).toEqual([]);

    await s.inbox.setCompanyDefault(ORG, s.customer(), B);
    expect(s.texts(B)).toEqual(['一つめ', '二つめ']);
    expect(s.meetings(B)).toHaveLength(1);
  });

  it('別の会社のプロジェクトや、別の会社の受信箱のものは指定できない', async () => {
    const s = setup();
    await s.say('m1', '一つめ');
    const id = s.idOf('部屋C1');
    await expect(s.inbox.assign(ORG, [id], 'project-x')).rejects.toMatchObject({ status: 404 });
    await expect(s.inbox.setCompanyDefault(ORG, s.customer(), 'project-x')).rejects.toMatchObject({ status: 404 });
    s.db.seed('crmConnection', { id: 'conn-2', organizationId: 'org-2', tokenHash: 'h2', secretEnc: 's' });
    await expect(s.inbox.assign('org-2', [id], 'project-x')).rejects.toMatchObject({ status: 404 });
    await expect(s.inbox.setIgnored('org-2', [id], true)).rejects.toMatchObject({ status: 404 });
    await expect(s.inbox.preview('org-2', id)).rejects.toMatchObject({ status: 404 });
    await expect(s.inbox.setCompanyDefault('org-2', s.customer(), null)).rejects.toMatchObject({ status: 404 });
    expect((await s.inbox.list('org-2', {})).threads).toEqual([]);
    expect(s.db.rows('iproActivityMessage')).toEqual([]);
  });
});

describe('CRM受信箱: 一覧と中身の確認', () => {
  it('お客様・題名で探せて、未割り当ての数と続きの有無が分かる', async () => {
    const s = setup();
    await s.say('m1', 'a', { room: 'C1' });
    await s.say('m2', 'b', { room: 'C2', companyId: '6', companyName: '見本食品', deals: [{ id: 1, name: '棚卸しの改善' }] });
    await s.inbox.assign(ORG, [s.idOf('部屋C1')], A);
    const page = await s.inbox.list(ORG, { limit: 1 });
    expect(page).toMatchObject({ connected: true, total: 1, unassigned: 1, unfinished: 0 });
    expect(page.companies).toEqual([{ id: expect.any(String), name: '見本食品', project: null }]);
    expect((await s.inbox.list(ORG, { state: 'all', limit: 1 })).total).toBe(2);
    expect((await s.inbox.list('org-2', {}))).toMatchObject({ connected: false, threads: [], total: 0, unassigned: 0 });
  });

  it('チャットは新しい発言から50件を古い順に、会議は議事録を見せる', async () => {
    const s = setup();
    for (let i = 0; i < 55; i += 1) await s.say(`m${i}`, `発言${i}`, { occurredAt: new Date(Date.UTC(2026, 11, 1, 0, i)).toISOString() });
    await s.minutes({ url: 'https://crm.example.com/meetings?id=1', seriesName: '毎週の定例' }, { deals: [{ id: 1, name: '棚卸しの改善' }] });

    const chat = await s.inbox.preview(ORG, s.idOf('部屋C1'));
    expect(chat.messages).toHaveLength(50);
    expect(chat.messages![0]).toMatchObject({ author: '佐藤', text: '発言5' });
    expect(chat.messages![49].text).toBe('発言54');
    const meeting = await s.inbox.preview(ORG, s.idOf('定例'));
    expect(meeting).toMatchObject({
      deals: ['棚卸しの改善'], messages: null,
      meeting: { minutes: '一つめの議事録', attendees: ['山田', '鈴木'], url: 'https://crm.example.com/meetings?id=1', seriesName: '毎週の定例' },
    });
  });
});
