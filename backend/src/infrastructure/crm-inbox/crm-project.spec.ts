import { ConflictException, NotFoundException } from '@nestjs/common';
import { ForbiddenError } from '../../domain';
import { ProjectAccessService } from '../services/project-access.service';
import { CrmProjectService } from './crm-project.service';
import { A, B, ORG, setup as inboxSetup } from './crm-setup.for-spec';

const person = (id: string) => ({ id });
const [admin, onlyA, both] = ['admin', 'only-a', 'both'].map(person);
const customer5 = { kind: 'customer', externalId: '5', name: '架空商事' } as const;
const meetingOf = (id: string, deals: unknown[] = [], top = {}) => [{ meetingId: id, title: `会議${id}`, minutes: '話した' }, { deals, ...top }] as const;

/** A に参画している人・両方に参画している人・会社の管理者と、CRM の代わり。 */
function setup({ key = true }: { key?: boolean } = {}) {
  const base = inboxSetup();
  const { db } = base;
  for (const id of ['admin', 'only-a', 'both', 'stranger']) {
    db.seed('user', { id, email: `${id}@example.test`, password: '', googleId: `google-${id}` });
    db.seed('organizationMember', { id: `m-${id}`, organizationId: ORG, userId: id, role: id === 'admin' ? 'ADMIN' : 'MEMBER' });
  }
  db.seed(
    'projectMember',
    { id: 'p1', projectId: A, userId: 'only-a', accessLevel: 'EDIT' },
    { id: 'p2', projectId: A, userId: 'both', accessLevel: 'EDIT' },
    { id: 'p3', projectId: B, userId: 'both', accessLevel: 'EDIT' },
  );
  if (key) Object.assign(db.row('crmConnection', 'conn')!, { apiUrl: 'https://crm.example.test', apiKeyEnc: 'x' });
  const api = {
    companies: jest.fn(async (_org: string, _q: string, _as?: string) => [
      { externalId: '5', name: '架空商事', sub: '東京都' },
      { externalId: '6', name: 'まだ届いていない商会', sub: null },
    ]),
    deals: jest.fn(async (_org: string, _q: string, _as?: string) => [
      { externalId: '51', name: '架空の案件', sub: null, customer: { externalId: '5', name: '架空商事' } },
      { externalId: '61', name: '初めての案件', sub: '提案', customer: { externalId: '6', name: 'まだ届いていない商会' } },
    ]),
    sendPast: jest.fn(async () => ({ queued: 3 })),
  };
  const access = new ProjectAccessService(db as any);
  return { ...base, api, project: new CrmProjectService(db as any, base.inbox, api as any, access) };
}

describe('参画しているプロジェクトに、CRM のお客様・案件を入れる', () => {
  it('お客様を入れると、届いていた会議もこれから届く会議も、そのプロジェクトに入る', async () => {
    const { project, minutes, meetings } = setup();
    await minutes(...meetingOf('1'));
    expect(meetings(A)).toHaveLength(0);

    const done = await project.link(onlyA, A, { kind: 'customer', externalId: '5', name: '架空商事' });
    expect(done).toMatchObject({ projectId: A, changed: 1, unfinished: 0 });
    await minutes(...meetingOf('2'));
    expect(meetings(A).map((m) => m.title).sort()).toEqual(['会議1', '会議2']);

    const now = await project.status(onlyA, A);
    expect(now).toMatchObject({ connected: true, admin: false, blocked: null });
    expect(now.links).toEqual([
      expect.objectContaining({
        kind: 'customer', externalId: '5', name: '架空商事', meetings: 2, chats: 0,
        url: 'https://crm.example.test/companies?company=5',
      }),
    ]);
  });

  it('まだ何も届いていない案件も、CRM で確かめてから入れられる。届いたら、そのまま入る', async () => {
    const { project, minutes, meetings, db } = setup();
    await project.link(onlyA, A, { kind: 'deal', externalId: '61', name: '初めての案件' });
    expect(db.rows('crmDeal')).toEqual([expect.objectContaining({ externalId: '61', name: '初めての案件', projectId: A })]);
    expect((await project.status(onlyA, A)).links).toEqual([
      expect.objectContaining({ kind: 'deal', name: '初めての案件', customer: 'まだ届いていない商会', url: 'https://crm.example.test/board?card=61' }),
    ]);

    await minutes(...meetingOf('9', [{ id: '61', name: '初めての案件' }], { companyId: '6', companyName: 'まだ届いていない商会' }));
    expect(meetings(A)).toHaveLength(1);
  });

  it('参画している人が入れられるのは、本人が CRM で見られるものだけ。受信箱に届いていても、見られないものは断る', async () => {
    const { project, api, minutes, meetings } = setup();
    await minutes(...meetingOf('1', [], { companyId: '8', companyName: '見えない商会' }));
    const hidden = { kind: 'customer', externalId: '8', name: '見えない商会' } as const;
    await expect(project.link(onlyA, A, hidden)).rejects.toBeInstanceOf(NotFoundException);
    expect(api.companies).toHaveBeenLastCalledWith(ORG, '見えない商会', 'only-a@example.test');
    expect(meetings(A)).toHaveLength(0);

    await project.link(admin, A, hidden);
    expect(meetings(A)).toHaveLength(1);
  });

  it('CRM にないものは、管理者でも入れない。鍵がなくても、管理者なら届いたことのあるものを入れられる', async () => {
    const { project } = setup();
    await expect(project.link(admin, A, { kind: 'customer', externalId: '999', name: 'うそ' })).rejects.toBeInstanceOf(NotFoundException);

    const without = setup({ key: false });
    await without.minutes(...meetingOf('1'));
    await expect(without.project.link(onlyA, A, customer5)).rejects.toBeInstanceOf(ForbiddenError);
    await without.project.link(admin, A, customer5);
    expect(without.meetings(A)).toHaveLength(1);
    expect(without.api.companies).not.toHaveBeenCalled();
  });

  it('入れられるのは、メンバーとして登録されている人だけ。だれも登録していないプロジェクトは、管理者だけ', async () => {
    const { project, db } = setup();
    const reason = 'このプロジェクトのメンバー';
    await expect(project.link(onlyA, B, customer5)).rejects.toThrow(reason);
    expect(await project.status(onlyA, A)).toMatchObject({ blocked: null });

    db.seed('project', { id: 'open', organizationId: ORG, name: 'メンバー未登録', slug: 'open' });
    await expect(project.link(onlyA, 'open', customer5)).rejects.toThrow(reason);
    await expect(project.candidates(onlyA, 'open', '')).rejects.toThrow(reason);
    expect(await project.status(onlyA, 'open')).toMatchObject({ blocked: expect.stringContaining(reason) });
    await project.link(admin, 'open', customer5);
    await expect(project.unlink(onlyA, 'open', 'customer', db.rows('crmCompany')[0].id)).rejects.toThrow(reason);

    // 見るだけの人
    db.seed('projectMember', { id: 'p9', projectId: A, userId: 'stranger', accessLevel: 'VIEW' });
    await expect(project.link(person('stranger'), A, customer5)).rejects.toThrow(reason);
  });

  it('メールアドレスを Google で確かめていない人は、本人か分からないので入れられない', async () => {
    const { project, db, api } = setup();
    db.row('user', 'only-a')!.googleId = null;
    await expect(project.link(onlyA, A, customer5)).rejects.toThrow('Google でログイン');
    expect(await project.status(onlyA, A)).toMatchObject({ blocked: expect.stringContaining('Google でログイン') });
    expect(api.companies).not.toHaveBeenCalled();
  });

  it('別のプロジェクトに入っているものは、そちらも編集できる人だけが動かせる', async () => {
    const { project, inbox, minutes, customer, dealId, meetings } = setup();
    await minutes(...meetingOf('1', [{ id: '51', name: '案件X' }]));
    await inbox.setCompanyDefault(ORG, customer(), B);

    await expect(project.link(onlyA, A, { kind: 'customer', externalId: '5', name: '架空商事' })).rejects.toBeInstanceOf(ForbiddenError);
    // 案件にはまだプロジェクトがなくても、いまは B に入っているので、横から取れない
    await expect(project.link(onlyA, A, { kind: 'deal', externalId: '51', name: '案件X' })).rejects.toThrow('別のプロジェクトに追加されています');
    expect(meetings(B)).toHaveLength(1);

    await project.link(both, A, { kind: 'deal', externalId: '51', name: '案件X' });
    expect(meetings(A)).toHaveLength(1);
    expect(meetings(B)).toHaveLength(0);
    await inbox.setDealProject(ORG, dealId('51'), B);
    await project.link(admin, A, { kind: 'deal', externalId: '51', name: '案件X' });
    expect(meetings(A)).toHaveLength(1);
  });

  it('外せるのは、このプロジェクトに入っているものだけ', async () => {
    const { project, inbox, minutes, customer, meetings } = setup();
    await minutes(...meetingOf('1'));
    await project.link(onlyA, A, { kind: 'customer', externalId: '5', name: '架空商事' });
    expect(await project.unlink(onlyA, A, 'customer', customer())).toMatchObject({ projectId: A, changed: 1 });
    expect(meetings(A)).toHaveLength(0);
    expect((await project.status(onlyA, A)).links).toEqual([]);

    await inbox.setCompanyDefault(ORG, customer(), B);
    await expect(project.unlink(onlyA, A, 'customer', customer())).rejects.toBeInstanceOf(ConflictException);
    expect(meetings(B)).toHaveLength(1);
  });
});

describe('CRM の候補', () => {
  it('参画している人には、本人が CRM で見られるものだけを出し、いまの入り先を添える。見られないプロジェクトの名前は出さない', async () => {
    const { project, inbox, minutes, customer, api } = setup();
    await minutes(...meetingOf('1', [{ id: '51', name: '架空の案件' }, { id: '52', name: '受信箱だけの案件' }]));
    await inbox.setCompanyDefault(ORG, customer(), B);

    const seen = await project.candidates(onlyA, A, '');
    expect(seen.notice).toBeNull();
    expect(api.companies).toHaveBeenLastCalledWith(ORG, '', 'only-a@example.test');
    expect(api.deals).toHaveBeenLastCalledWith(ORG, '', 'only-a@example.test');
    expect(seen.items.map(({ kind, externalId, place, project: name, locked }) => [kind, externalId, place, name, locked])).toEqual([
      ['customer', '5', 'elsewhere', null, true],
      ['customer', '6', null, null, false],
      ['deal', '51', 'elsewhere', null, true],
      ['deal', '61', null, null, false],
    ]);
    const all = await project.candidates(both, A, '');
    expect(all.items[0]).toMatchObject({ place: 'elsewhere', project: '在庫の見直し', locked: false });
    // 管理者には、受信箱に受信済みのものも足す（言葉でも絞る）
    const shown = async (q: string) => (await project.candidates(admin, A, q)).items.some((item) => item.externalId === '52');
    expect([await shown(''), await shown('受信箱'), await shown('違う言葉')]).toEqual([true, true, false]);
    expect(api.companies).toHaveBeenLastCalledWith(ORG, '違う言葉', undefined);
  });

  it('CRM が読めないとき、参画している人には何も出さない。管理者には届いたことのあるものを出す。どちらにも理由を添える', async () => {
    const { project, api, minutes } = setup();
    await minutes(...meetingOf('1'));
    api.companies.mockRejectedValue(new Error('CRM につながりませんでした'));
    expect(await project.candidates(onlyA, A, '')).toEqual({ notice: 'CRM につながりませんでした', items: [] });
    expect(await project.candidates(admin, A, '')).toMatchObject({ notice: 'CRM につながりませんでした', items: [{ kind: 'customer', externalId: '5' }] });

    const without = setup({ key: false });
    await expect(without.project.candidates(onlyA, A, '')).rejects.toThrow('CRM の APIキー');
    expect(await without.project.candidates(admin, A, '')).toMatchObject({ items: [], notice: expect.stringContaining('受信済みのもの') });
  });
});

describe('過去の分', () => {
  it('入れたお客様・案件の分を、1年前から送ってもらう', async () => {
    jest.useFakeTimers({ now: new Date('2026-12-28T20:00:00Z'), doNotFake: ['nextTick', 'setImmediate'] });
    try {
      const { project, api, db } = setup();
      const { id } = await project.link(onlyA, A, { kind: 'deal', externalId: '61', name: '初めての案件' });
      expect(await project.fetchPast(onlyA, A, 'deal', id)).toEqual({ projectId: A, queued: 3 });
      expect(api.sendPast).toHaveBeenCalledWith(ORG, '6', '2025-12-29');
      await expect(project.fetchPast(onlyA, A, 'customer', db.rows('crmCompany')[0].id)).rejects.toBeInstanceOf(ConflictException);
    } finally {
      jest.useRealTimers();
    }
  });
});

it('続きを写すのは、このプロジェクトに関わるものだけ', async () => {
  const { project, inbox, db, minutes, customer } = setup();
  await minutes(...meetingOf('1'));
  await minutes(...meetingOf('2', [], { companyId: '7', companyName: '別の商会' }));
  await inbox.setCompanyDefault(ORG, customer(), A);
  const [mine, other] = ['会議1', '会議2'].map((title) => db.rows('crmInboxThread').find((row) => row.title === title)!);
  await inbox.setCompanyDefault(ORG, other.companyId, B);
  for (const row of [mine, other]) row.pending = true;

  expect((await project.status(onlyA, A)).unfinished).toBe(1);
  expect(await project.resume(A)).toMatchObject({ changed: 1, unfinished: 0 });
  expect(db.row('crmInboxThread', other.id)!.pending).toBe(true);
});
