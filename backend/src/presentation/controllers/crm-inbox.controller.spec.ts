import { createHash, createHmac } from 'node:crypto';
import { ForbiddenError } from '../../domain';
import { CrmApiService } from '../../infrastructure/crm-inbox/crm-api.service';
import { CrmConnectionService } from '../../infrastructure/crm-inbox/crm-connection.service';
import { CrmInboxService } from '../../infrastructure/crm-inbox/crm-inbox.service';
import { CrmIngestService } from '../../infrastructure/crm-inbox/crm-ingest.service';
import { CrmPlacementService } from '../../infrastructure/crm-inbox/crm-placement.service';
import { CryptoService } from '../../infrastructure/services/crypto.service';
import { FakePrisma } from '../../infrastructure/services/fake-prisma.for-spec';
import { ProjectAccessService } from '../../infrastructure/services/project-access.service';
import { CrmConnectionController } from './crm-connection.controller';
import { CrmInboxController } from './crm-inbox.controller';
import { CrmWebhookController } from './crm-webhook.controller';

const ORG = 'org-1';
const person = (id: string) => ({ id, email: `${id}@example.test` });
const [owner, admin, member, viewer, outsider, root] = ['owner', 'admin', 'member', 'viewer', 'outsider', 'root'].map(person);
const companyKey = (id: string, organizationId = ORG) => ({ id, email: '', apiKeyId: 'k', apiKeyRole: 'COMPANY_ADMIN', organizationId });
const projectKey = (id: string) => ({ id, email: '', apiKeyId: 'k', apiKeyRole: 'GENERAL_USER', organizationId: ORG, projectIds: ['project-a'] });
const token = (id: string, scopeOrgId: string | null) => ({ id, scopeOrgId });

function setup() {
  const db = new FakePrisma();
  db.seed('organization', { id: ORG, name: '見本の会社', slug: 'sample' }, { id: 'org-2', name: '別の会社', slug: 'other' });
  db.seed('project', { id: 'project-a', organizationId: ORG, name: '発注の見直し', slug: 'a' });
  for (const id of ['owner', 'admin', 'member', 'viewer', 'outsider', 'root']) {
    db.seed('user', { id, email: `${id}@example.test`, password: '', isSuperAdmin: id === 'root' });
  }
  db.seed(
    'organizationMember',
    { id: 'm1', organizationId: ORG, userId: 'owner', role: 'OWNER' },
    { id: 'm2', organizationId: ORG, userId: 'admin', role: 'ADMIN' },
    { id: 'm3', organizationId: ORG, userId: 'member', role: 'MEMBER' },
    { id: 'm4', organizationId: ORG, userId: 'viewer', role: 'VIEWER' },
    { id: 'm5', organizationId: 'org-2', userId: 'outsider', role: 'OWNER' },
  );
  const access = new ProjectAccessService(db as any);
  const crypto = new CryptoService();
  const connections = new CrmConnectionService(db as any, crypto);
  const placement = new CrmPlacementService(db as any);
  const ingest = new CrmIngestService(db as any, placement);
  const connection = new CrmConnectionController(connections, access, new CrmApiService(db as any, crypto));
  const inbox = new CrmInboxController(new CrmInboxService(db as any, placement), access);
  const webhook = new CrmWebhookController(connections, ingest);
  return { db, connections, connection, inbox, webhook, ingest };
}

describe('CRM受信箱を扱える人', () => {
  it.each([
    ['会社の持ち主', owner, true],
    ['会社の管理者', admin, true],
    ['全体管理者', root, true],
    ['一般のメンバー', member, false],
    ['閲覧だけの人', viewer, false],
    ['別の会社の管理者', outsider, false],
    ['会社の管理者が発行した、会社全体のキー', companyKey('admin'), true],
    ['一般のメンバーに戻った人が発行した、会社全体のキー', companyKey('member'), false],
    ['別の会社のキー', companyKey('admin', 'org-2'), false],
    ['全体管理者が発行した、別の会社のキー', companyKey('root', 'org-2'), false],
    ['プロジェクトに絞ったキー（発行者が管理者でも）', projectKey('owner'), false],
    ['管理者のトークン', token('admin', null), true],
    ['この会社に絞ったトークン', token('admin', ORG), true],
    ['別の会社に絞ったトークン', token('root', 'org-2'), false],
    ['一般のメンバーのトークン', token('member', ORG), false],
  ])('%s → %s', async (_name, user: any, allowed) => {
    const { inbox, connection } = setup();
    const calls = [
      () => inbox.list(user, ORG, {}),
      () => inbox.tree(user, ORG, {}),
      () => inbox.preview(user, ORG, 'なし').catch((e) => (e.status === 404 ? null : Promise.reject(e))),
      () => inbox.resume(user, ORG),
      () => connection.get(user, ORG),
    ];
    for (const call of calls) {
      if (allowed) await expect(call()).resolves.not.toThrow();
      else await expect(call()).rejects.toBeInstanceOf(ForbiddenError);
    }
    if (!allowed) {
      await expect(inbox.assign(user, ORG, { threadIds: ['t'], projectId: null })).rejects.toBeInstanceOf(ForbiddenError);
      await expect(inbox.setDealProject(user, ORG, 'd', { projectId: null })).rejects.toBeInstanceOf(ForbiddenError);
      await expect(inbox.ignore(user, ORG, { threadIds: ['t'], ignored: true })).rejects.toBeInstanceOf(ForbiddenError);
      await expect(inbox.setDefault(user, ORG, 'c', { projectId: null })).rejects.toBeInstanceOf(ForbiddenError);
      await expect(connection.update(user, ORG, { active: false })).rejects.toBeInstanceOf(ForbiddenError);
    }
  });

  it('鍵が返る操作と削除は、画面からログインした管理者だけ', async () => {
    const { connection } = setup();
    for (const user of [companyKey('owner'), token('owner', ORG), member] as any[]) {
      await expect(connection.create(user, ORG)).rejects.toBeInstanceOf(ForbiddenError);
      await expect(connection.rotate(user, ORG)).rejects.toBeInstanceOf(ForbiddenError);
      await expect(connection.keys(user, ORG)).rejects.toBeInstanceOf(ForbiddenError);
      await expect(connection.remove(user, ORG)).rejects.toBeInstanceOf(ForbiddenError);
      await expect(connection.saveApi(user, ORG, { url: 'https://crm.example.test', key: 'crmk_0123456789' })).rejects.toBeInstanceOf(ForbiddenError);
      await expect(connection.clearApi(user, ORG)).rejects.toBeInstanceOf(ForbiddenError);
    }
  });
});

describe('受け口を作る・作り直す・止める', () => {
  const base = process.env.PUBLIC_BASE_URL;
  beforeEach(() => { process.env.PUBLIC_BASE_URL = 'https://brain.example.test/'; });
  afterAll(() => { if (base === undefined) delete process.env.PUBLIC_BASE_URL; else process.env.PUBLIC_BASE_URL = base; });

  it('状態には URL と署名の鍵を載せず、保存するのは暗号にしたものだけ', async () => {
    const { db, connection } = setup();
    expect(await connection.get(owner, ORG)).toEqual({ connected: false, active: false, lastReceivedAt: null, lastError: null, createdAt: null, api: null });
    const issued = await connection.create(owner, ORG);
    const [, urlToken] = issued.receiverUrl.match(/^https:\/\/brain\.example\.test\/api\/webhooks\/crm\/([\w-]{43})$/)!;
    const [row] = db.rows('crmConnection');
    expect(row.tokenHash).toBe(createHash('sha256').update(urlToken).digest('hex'));
    expect(JSON.stringify(row)).not.toContain(issued.secret);
    expect(JSON.stringify(row)).not.toContain(urlToken);
    const status = await connection.get(owner, ORG);
    expect(status).toMatchObject({ connected: true, active: true });
    expect(JSON.stringify(status)).not.toMatch(/secret|token|Hash/i);
    await expect(connection.create(owner, ORG)).rejects.toMatchObject({ status: 409 });
  });

  it('URL と署名の鍵は、あとからいつでも表示できる。作り直したあとは新しいほうが出る', async () => {
    const { connection } = setup();
    await expect(connection.keys(owner, ORG)).rejects.toMatchObject({ status: 404 });
    const first = await connection.create(owner, ORG);
    expect(await connection.keys(owner, ORG)).toEqual({ receiverUrl: first.receiverUrl, secret: first.secret });
    const second = await connection.rotate(owner, ORG);
    expect(await connection.keys(owner, ORG)).toEqual({ receiverUrl: second.receiverUrl, secret: second.secret });
  });

  it('URL を残していない前からの受け口は、作り直すよう伝える。一度でも届けば、表示できるようになる', async () => {
    const { db, connection, connections } = setup();
    const issued = await connection.create(owner, ORG);
    db.rows('crmConnection')[0].tokenEnc = null;
    await expect(connection.keys(owner, ORG)).rejects.toMatchObject({ status: 409, message: expect.stringMatching(/再発行/) });
    await connections.findByToken(issued.receiverUrl.split('/').pop()!);
    expect(await connection.keys(owner, ORG)).toEqual({ receiverUrl: issued.receiverUrl, secret: issued.secret });
  });

  it('CRM を読む設定は、アドレスとうまくいっていない理由だけを返し、鍵は返さない。消すと空に戻る', async () => {
    const { db, connection } = setup();
    await connection.create(owner, ORG);
    Object.assign(db.rows('crmConnection')[0], { apiUrl: 'https://crm.example.test', apiKeyEnc: '暗号文', apiError: '読めませんでした' });
    expect((await connection.get(owner, ORG)).api).toEqual({ url: 'https://crm.example.test', error: '読めませんでした' });
    expect((await connection.clearApi(owner, ORG)).api).toBeNull();
    expect(db.rows('crmConnection')[0].apiKeyEnc).toBeNull();
  });

  it('作り直すと前の URL は使えなくなり、受信箱の中身は残る。削除すると受信箱ごと消える', async () => {
    const { db, connection, connections } = setup();
    const first = await connection.create(owner, ORG);
    const { id } = db.rows('crmConnection')[0];
    db.seed('crmCompany', { id: 'c', connectionId: id, externalId: '5', name: '架空商事', lastAt: new Date() });
    const second = await connection.rotate(owner, ORG);
    const tokenOf = (url: string) => url.split('/').pop()!;
    expect(await connections.findByToken(tokenOf(first.receiverUrl))).toBeNull();
    expect(await connections.findByToken(tokenOf(second.receiverUrl))).toMatchObject({ id, secret: second.secret });
    expect(db.rows('crmCompany')).toHaveLength(1);

    await connection.remove(owner, ORG);
    expect(db.rows('crmCompany')).toEqual([]);
    await expect(connection.rotate(owner, ORG)).rejects.toMatchObject({ status: 404 });
    await expect(connection.update(owner, ORG, { active: true })).rejects.toMatchObject({ status: 404 });
  });
});

describe('POST /webhooks/crm/:token', () => {
  const chat = (over: Record<string, unknown> = {}) => ({
    specVersion: '1.0', eventId: 'e1', eventType: 'chat.message.created', companyId: '5', companyName: '架空商事', projectIds: [], deals: [],
    occurredAt: '2026-12-01T00:00:00.000Z', data: { platform: 'slack', roomId: 'C1', messageId: 'm1', text: 'こんにちは' }, ...over,
  });

  async function receiver() {
    const s = setup();
    const issued = await s.connection.create(owner, ORG);
    const urlToken = issued.receiverUrl.split('/').pop()!;
    const send = (body: any, over: { token?: string; secret?: string; ts?: string; eventId?: string; type?: string; raw?: string; signature?: string } = {}) => {
      const raw = over.raw ?? JSON.stringify(body);
      const ts = over.ts ?? String(Math.floor(Date.now() / 1000));
      const signature = over.signature ?? `v1=${createHmac('sha256', over.secret ?? issued.secret).update(`${ts}.${raw}`).digest('hex')}`;
      return s.webhook.receive(over.token ?? urlToken, over.eventId ?? body?.eventId, over.type ?? body?.eventType, ts, signature, { rawBody: raw } as any, body);
    };
    return { ...s, send, status: () => s.connection.get(owner, ORG) };
  }

  it('受け取って、二度目の同じイベントは duplicate で返す', async () => {
    const { send, db, status } = await receiver();
    await expect(send(chat())).resolves.toEqual({ ok: true, duplicate: false });
    await expect(send(chat())).resolves.toEqual({ ok: true, duplicate: true });
    expect(db.rows('crmInboxItem')).toHaveLength(1);
    expect((await status()).lastReceivedAt).toBeInstanceOf(Date);
  });

  it('ping は、届いた時刻だけを残す', async () => {
    const { send, db, status } = await receiver();
    await expect(send({ specVersion: '1.0', eventId: 'p', eventType: 'ping', companyId: 'test', projectIds: [], deals: [], occurredAt: new Date().toISOString(), data: { message: 'テスト' } })).resolves.toEqual({ ok: true, duplicate: false });
    expect((await status()).lastReceivedAt).toBeInstanceOf(Date);
    expect(db.rows('crmCompany')).toEqual([]);
  });

  it('違う URL・違う鍵・古い時刻・停止中は 401 で、何も保存しない。理由は画面に出し、次に届いたら消す', async () => {
    const { send, db, connection, status } = await receiver();
    await expect(send(chat(), { token: 'なし' })).rejects.toMatchObject({ status: 401 });
    expect((await status()).lastError).toBeNull();
    await expect(send(chat(), { secret: '別の鍵' })).rejects.toMatchObject({ status: 401 });
    expect((await status()).lastError).toMatch(/署名キー/);
    await expect(send(chat(), { signature: '' })).rejects.toMatchObject({ status: 401 });
    await expect(send(chat(), { ts: String(Math.floor(Date.now() / 1000) - 301) })).rejects.toMatchObject({ status: 401 });
    expect((await status()).lastError).toMatch(/時刻/);
    await connection.update(owner, ORG, { active: false });
    await expect(send(chat())).rejects.toMatchObject({ status: 401 });
    expect(db.rows('crmInboxItem')).toEqual([]);

    await connection.update(owner, ORG, { active: true });
    await send(chat());
    expect((await status()).lastError).toBeNull();
  });

  it('形が違うもの・見出しと中身が合わないものは 400、大きすぎるものは 413', async () => {
    const { send, db, status } = await receiver();
    await expect(send(chat({ data: { platform: 'slack' } }))).rejects.toMatchObject({ status: 400 });
    expect((await status()).lastError).toMatch(/形/);
    await expect(send(chat(), { eventId: '別' })).rejects.toMatchObject({ status: 400 });
    await expect(send(chat(), { type: 'ping' })).rejects.toMatchObject({ status: 400 });
    await expect(send(chat(), { raw: 'x'.repeat(1_048_577) })).rejects.toMatchObject({ status: 413 });
    expect(db.rows('crmInboxItem')).toEqual([]);
  });

  it('保存できなかったときはエラーを返して、CRM に送り直してもらう', async () => {
    const { send, ingest, status } = await receiver();
    jest.spyOn(ingest, 'receive').mockRejectedValue(new Error('接続が切れました: postgres://user:pw@host'));
    await expect(send(chat())).rejects.toMatchObject({ status: 503 });
    expect((await status()).lastError).toMatch(/保存できませんでした/);
    expect((await status()).lastError).not.toMatch(/postgres/);
  });
});
