import { CryptoService } from '../services/crypto.service';
import { FakePrisma } from '../services/fake-prisma.for-spec';
import { CrmApiService } from './crm-api.service';

jest.mock('../services/url-safety', () => ({
  assertSafeOutboundUrl: jest.fn(async (url: string) => {
    if (url.includes('internal')) throw new Error('内部のアドレスです');
    return new URL(url);
  }),
}));

const ORG = 'org-1';
const KEY = 'crmk_test_0123456789';
const TOKEN = 'receiver-token';

/** CRM の返事を決めて、送ったものを覚える。 */
function setup(answer: (path: string, init: RequestInit) => { status?: number; body?: unknown } | Error) {
  const db = new FakePrisma();
  const crypto = new CryptoService();
  db.seed('organization', { id: ORG, name: '見本の会社', slug: 'sample' });
  db.seed('crmConnection', { id: 'conn', organizationId: ORG, tokenHash: 'h', tokenEnc: crypto.encrypt(TOKEN), secretEnc: 's' });
  const sent: Array<{ path: string; init: RequestInit }> = [];
  jest.spyOn(global, 'fetch').mockImplementation(async (input, init = {}) => {
    const path = String(input);
    sent.push({ path, init });
    const reply = answer(path, init);
    if (reply instanceof Error) throw reply;
    return new Response(JSON.stringify(reply.body ?? {}), { status: reply.status ?? 200 });
  });
  return { db, crypto, sent, api: new CrmApiService(db as any, crypto) };
}
const connected = async (answer: Parameters<typeof setup>[0]) => {
  let live = false;
  const all = setup((path, init) => (live ? answer(path, init) : { body: { rows: [] } }));
  await all.api.save(ORG, { url: 'https://crm.example.test/companies?x=1', key: KEY });
  live = true;
  all.sent.length = 0;
  return all;
};

afterEach(() => jest.restoreAllMocks());

describe('CRM を読む鍵', () => {
  it('CRM で使えることを確かめてから、暗号にして残す。アドレスは先頭だけにそろえる', async () => {
    const { db, crypto, api, sent } = setup(() => ({ body: { rows: [] } }));
    await api.save(ORG, { url: ' https://crm.example.test/companies?x=1 ', key: ` ${KEY} ` });

    expect(sent[0].path).toBe('https://crm.example.test/api/data/picker?kind=company');
    expect(sent[0].init).toMatchObject({ redirect: 'manual', headers: { authorization: `Bearer ${KEY}` } });
    const row = db.row('crmConnection', 'conn')!;
    expect(row.apiUrl).toBe('https://crm.example.test');
    expect(row.apiKeyEnc).not.toContain(KEY);
    expect(crypto.decrypt(row.apiKeyEnc)).toBe(KEY);
  });

  it.each([
    ['鍵が違う', { url: 'https://crm.example.test', key: KEY }, 401, 'CRM がこのキーを受け付けませんでした'],
    ['アドレスが CRM ではない', { url: 'https://other.example.test', key: KEY }, 404, 'CRM が見つかりませんでした'],
    ['https でない', { url: 'http://crm.example.test', key: KEY }, 200, 'https://'],
    ['内部のアドレス', { url: 'https://internal.example.test', key: KEY }, 200, 'このアドレスは使用できません'],
    ['鍵に空白や日本語がある', { url: 'https://crm.example.test', key: 'crmk_ 鍵' }, 200, 'キーの形式が違います'],
  ])('%s ときは残さず、理由を出す', async (_name, input, status, reason) => {
    const { db, api } = setup(() => ({ status }));
    await expect(api.save(ORG, input)).rejects.toThrow(reason);
    expect(db.row('crmConnection', 'conn')).toMatchObject({ apiUrl: null, apiKeyEnc: null });
  });

  it('CRM の返事が JSON でない・つながらないときも、理由を出す', async () => {
    const { api } = setup(() => Object.assign(new Error('fetch failed'), { cause: { code: 'ECONNREFUSED' } }));
    await expect(api.save(ORG, { url: 'https://crm.example.test', key: KEY })).rejects.toThrow('CRM に接続できませんでした（ECONNREFUSED）');
  });
});

describe('CRM を探す', () => {
  it('お客様と案件を名前で探す。知っている項目だけを返す', async () => {
    const { api, sent } = await connected((path) =>
      path.includes('kind=company')
        ? { body: { rows: [{ id: 5, name: '架空商事', prefecture: '東京都', industry: null, memo: '社外秘' }, { name: 'id がない' }] } }
        : { body: { rows: [{ id: 51, title: '発注の見直し', stage: '提案', assignee: '山田 花子', companyId: 5, companyName: '架空商事', amount: 100 }] } });

    expect(await api.companies(ORG, '架空 & 商事')).toEqual([{ externalId: '5', name: '架空商事', sub: '東京都' }]);
    expect(await api.deals(ORG, '')).toEqual([
      { externalId: '51', name: '発注の見直し', sub: '提案・担当：山田 花子', customer: { externalId: '5', name: '架空商事' } },
    ]);
    expect(new URL(sent[0].path).searchParams.get('q')).toBe('架空 & 商事');
  });

  it('人を渡すと、その人が CRM で見られる範囲だけを頼む。自分が担当の案件を先に出す。アドレスは URL に載せない', async () => {
    const row = (id: number, assignee: string | null) => ({ id, title: `案件${id}`, assignee, companyId: 5, companyName: '架空商事' });
    const { api, sent } = await connected(() => ({
      body: { rows: [row(1, '佐藤'), row(2, '山田花子'), row(3, null)], as: { email: 'hanako@example.test', name: '山田 花子', found: true } },
    }));
    const deals = await api.deals(ORG, '', 'Hanako@example.test');
    expect(deals.map((deal) => deal.externalId)).toEqual(['2', '1', '3']);
    expect(sent[0].init.headers).toMatchObject({ 'x-view-as': 'Hanako@example.test' });
    expect(sent[0].path).not.toContain('anako');
  });

  it.each([
    ['CRM がユーザーごとの表示範囲に対応していない（全部が返ってくる）', { rows: [{ id: 5, name: '架空商事' }] }, 'ユーザーごとの表示範囲'],
    ['別の人の範囲が返ってきた', { rows: [{ id: 5, name: '架空商事' }], as: { email: 'other@example.test', found: true } }, 'ユーザーごとの表示範囲'],
    ['CRM にいない人', { rows: [], as: { email: 'hanako@example.test', found: false } }, 'CRM に hanako@example.test のユーザーがいません'],
  ])('%s ときは、何も出さずに断る', async (_name, body, reason) => {
    const { api } = await connected(() => ({ body }));
    await expect(api.companies(ORG, '', 'hanako@example.test')).rejects.toThrow(reason);
  });

  it('鍵が使えなくなったら理由を残し、また使えたら消す', async () => {
    let status = 401;
    const { db, api } = await connected(() => ({ status, body: { rows: [] } }));
    await expect(api.companies(ORG, '')).rejects.toThrow('CRM の APIキーが無効になっています');
    expect(db.row('crmConnection', 'conn')!.apiError).toContain('CRM の APIキーが無効になっています');
    status = 200;
    await api.companies(ORG, '');
    expect(db.row('crmConnection', 'conn')!.apiError).toBeNull();
  });

  it('鍵がないときは、読みに行かない', async () => {
    const { api, sent } = setup(() => ({}));
    await expect(api.companies(ORG, '')).rejects.toThrow('CRM の APIキーが未登録です');
    expect(sent).toHaveLength(0);
  });
});

describe('過去の分を送ってもらう', () => {
  const here = { id: 1, url: `https://api.example.test/api/webhooks/crm/${TOKEN}`, active: true, allCompanies: true, companies: [] };
  const other = { ...here, id: 2, url: 'https://api.example.test/api/webhooks/crm/another' };

  it('この受け口への送り先だけに、そのお客様の分を、終わりまで頼む', async () => {
    const asked: any[] = [];
    const { api } = await connected((_path, init) => {
      if (init.method !== 'POST') return { body: { items: [other, here] } };
      asked.push(JSON.parse(String(init.body)));
      return { body: asked.length === 1 ? { ok: true, queued: 500, next: 'chat:9' } : { ok: true, queued: 3, next: null } };
    });
    expect(await api.sendPast(ORG, '5', '2025-12-28')).toEqual({ queued: 503 });
    expect(asked).toEqual([
      { op: 'backfill', id: 1, from: '2025-12-28', companyId: 5 },
      { op: 'backfill', id: 1, from: '2025-12-28', companyId: 5, cursor: 'chat:9' },
    ]);
  });

  it.each([
    ['送り先がない', [other], 'CRM の「外部連携」に、この受信URLがありません'],
    ['送り先を止めている', [{ ...here, active: false }], 'CRM の「外部連携」で、送信が停止中です'],
    ['このお客様を送っていない', [{ ...here, allCompanies: false, companies: [{ id: 6, name: '別' }] }], '送信対象に、この顧客が含まれていません'],
  ])('%s ときは、理由を出す', async (_name, items, reason) => {
    const { api } = await connected(() => ({ body: { items } }));
    await expect(api.sendPast(ORG, '5', '2025-12-28')).rejects.toThrow(reason);
  });

  it('鍵の持ち主が CRM の管理者でないときは、そう伝える', async () => {
    const { api } = await connected(() => ({ status: 403 }));
    await expect(api.sendPast(ORG, '5', '2025-12-28')).rejects.toThrow('CRM の会社管理者の APIキーが必要です');
  });
});
