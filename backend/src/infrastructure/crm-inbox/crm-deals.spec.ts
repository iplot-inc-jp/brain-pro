import { A, B, ORG, setup } from './crm-setup.for-spec';

const SFA = { id: '345', name: '新SFA' };
const STOCK = { id: '346', name: '棚卸し' };
const customer = { id: '5', name: '架空商事' };
/** いまの CRM が送る形（customer と deals）。 */
const about = (...deals: Array<{ id: string; name: string | null }>) => ({ customer, deals });

describe('CRM受信箱: 案件ごとの割り当て', () => {
  it('案件にプロジェクトを決めると、その案件の部屋と会議が、今あるものもこれから届くものも入る', async () => {
    const s = setup();
    await s.say('m1', 'SFAの話', { room: 'C1', ...about(SFA) });
    await s.minutes({}, about(SFA));
    await s.say('m2', '棚卸しの話', { room: 'C2', ...about(STOCK) });
    await s.say('m3', '案件のない話', { room: 'C3', ...about() });

    await expect(s.inbox.setDealProject(ORG, s.dealId('345'), A)).resolves.toEqual({ projectId: A, changed: 2, unfinished: 0, failed: 0, kept: [] });
    await s.inbox.setDealProject(ORG, s.dealId('346'), B);
    await s.say('m4', 'SFAの続き', { room: 'C4', ...about(SFA) });

    expect(s.texts(A)).toEqual(['SFAの話', 'SFAの続き'].sort());
    expect(s.meetings(A)).toHaveLength(1);
    expect(s.texts(B)).toEqual(['棚卸しの話']);
    expect(await s.list('unassigned')).toMatchObject([{ title: '部屋C3', deals: [] }]);
    expect((await s.list()).find((row) => row.title === '部屋C1')).toMatchObject({
      state: 'ASSIGNED', via: 'DEAL', attention: null, project: { id: A }, deals: [{ id: s.dealId('345'), externalId: '345', name: '新SFA', project: { id: A } }],
    });
  });

  it('細かい指定が勝つ: 人が選んだもの → 案件 → お客様の既定。外すと、1つずつ手前に戻る', async () => {
    const s = setup();
    await s.say('m1', '一つめ', about(SFA));
    const id = s.idOf('部屋C1');
    const row = async () => (await s.list())[0];
    await s.inbox.setCompanyDefault(ORG, s.customer(), A);
    expect(await row()).toMatchObject({ via: 'CUSTOMER', project: { id: A } });
    await s.inbox.setDealProject(ORG, s.dealId('345'), B);
    expect(await row()).toMatchObject({ via: 'DEAL', project: { id: B } });
    expect([s.texts(A), s.texts(B)]).toEqual([[], ['一つめ']]);
    await s.inbox.assign(ORG, [id], A);
    expect(await row()).toMatchObject({ via: 'HAND', project: { id: A } });

    // 個別に選んだものは、案件やお客様の既定を変えても動かない
    await expect(s.inbox.setDealProject(ORG, s.dealId('345'), null)).resolves.toMatchObject({ changed: 0 });
    await s.inbox.setDealProject(ORG, s.dealId('345'), B);
    expect([s.texts(A), s.texts(B)]).toEqual([['一つめ'], []]);

    await s.inbox.assign(ORG, [id], null);
    expect([s.texts(A), s.texts(B)]).toEqual([[], ['一つめ']]);
    await s.inbox.setDealProject(ORG, s.dealId('345'), null);
    expect([s.texts(A), s.texts(B)]).toEqual([['一つめ'], []]);
    await s.inbox.setCompanyDefault(ORG, s.customer(), null);
    expect([s.texts(A), s.texts(B)]).toEqual([[], []]);
    expect(await row()).toMatchObject({ state: 'UNASSIGNED', via: null, attention: null });
  });

  it('お客様の既定を変えても、案件にプロジェクトがあるものは動かない', async () => {
    const s = setup();
    await s.say('m1', 'SFAの話', { room: 'C1', ...about(SFA) });
    await s.say('m2', '棚卸しの話', { room: 'C2', ...about(STOCK) });
    await s.inbox.setDealProject(ORG, s.dealId('345'), B);
    await expect(s.inbox.setCompanyDefault(ORG, s.customer(), A)).resolves.toMatchObject({ changed: 1 });
    expect([s.texts(A), s.texts(B)]).toEqual([['棚卸しの話'], ['SFAの話']]);
  });

  it('案件がいくつもある部屋: 決まっている案件がすべて同じプロジェクトなら入り、違えば入れずに理由を示す', async () => {
    const s = setup();
    await s.say('m1', '両方の話', about(SFA, STOCK));
    const row = async () => (await s.list())[0];
    await s.inbox.setCompanyDefault(ORG, s.customer(), A);
    await s.inbox.setDealProject(ORG, s.dealId('345'), B);
    expect(await row()).toMatchObject({ via: 'DEAL', project: { id: B } });
    await s.inbox.setDealProject(ORG, s.dealId('346'), A);
    // 案件どうしで割れているときは、お客様の既定にも入れない
    expect(await row()).toMatchObject({ state: 'UNASSIGNED', via: null, project: null, attention: 'DEALS_DISAGREE', unfinished: false });
    expect([s.texts(A), s.texts(B)]).toEqual([[], []]);
    expect(await s.inbox.list(ORG, {})).toMatchObject({ total: 1, unassigned: 1, unfinished: 0 });

    await s.inbox.assign(ORG, [s.idOf('部屋C1')], B);
    expect(await row()).toMatchObject({ via: 'HAND', project: { id: B }, attention: null });
    await s.inbox.assign(ORG, [s.idOf('部屋C1')], null);
    expect(s.texts(B)).toEqual([]);
    await s.inbox.setDealProject(ORG, s.dealId('345'), A);
    expect(await row()).toMatchObject({ via: 'DEAL', project: { id: A }, attention: null });
    expect(s.texts(A)).toEqual(['両方の話']);
  });

  it('割れていた片方のプロジェクトが消えたら、残ったほうに入る', async () => {
    const s = setup();
    await s.say('m1', '両方の話', about(SFA, STOCK));
    await s.inbox.setDealProject(ORG, s.dealId('345'), A);
    await s.inbox.setDealProject(ORG, s.dealId('346'), B);
    await s.db.project.delete({ where: { id: A } });
    expect(await s.inbox.list(ORG, {})).toMatchObject({ unassigned: 0, unfinished: 1 });
    await expect(s.inbox.resume(ORG)).resolves.toMatchObject({ changed: 1, unfinished: 0 });
    expect(s.texts(B)).toEqual(['両方の話']);
  });

  it('案件は ID で見分ける。名前が変わっても割り当てはそのまま、同じ名前でも ID が違えば別の案件', async () => {
    const s = setup();
    await s.say('m1', '一つめ', { room: 'C1', ...about(SFA) });
    await s.inbox.setDealProject(ORG, s.dealId('345'), A);
    await s.say('m2', '二つめ', { room: 'C1', ...about({ id: '345', name: '新SFA（第2期）' }) });
    await s.say('m3', '同じ名前の別の案件', { room: 'C2', ...about({ id: '999', name: '新SFA（第2期）' }) });
    await s.say('m4', '三つめ', { room: 'C1', ...about({ id: '345', name: null }) });

    expect(s.db.rows('crmDeal').map((row) => [row.externalId, row.name, row.projectId])).toEqual([['345', '新SFA（第2期）', A], ['999', '新SFA（第2期）', null]]);
    expect(s.texts(A)).toHaveLength(3);
    expect(await s.list('unassigned')).toMatchObject([{ title: '部屋C2' }]);
  });

  it('前の形（数字の ID）で届いても、同じ案件につながる', async () => {
    const s = setup();
    await s.say('m1', '前の形', { room: 'C1', deals: [{ id: 345, name: '新SFA' }], projectIds: [345] });
    await s.inbox.setDealProject(ORG, s.dealId('345'), A);
    await s.say('m2', '今の形', { room: 'C2', ...about(SFA) });
    expect(s.db.rows('crmDeal')).toHaveLength(1);
    expect(s.texts(A)).toEqual(['今の形', '前の形']);
  });

  it('案件の ID を持たない前からの部屋は、そのまま使えて、次に届いたものから案件に従う', async () => {
    const s = setup();
    await s.say('m1', '前からの話', about());
    await s.db.crmInboxThread.update({ where: { id: s.idOf('部屋C1') }, data: { deals: ['新SFA'] } });
    await s.inbox.setCompanyDefault(ORG, s.customer(), A);
    expect(await s.list()).toMatchObject([{ via: 'CUSTOMER', deals: [], dealNames: ['新SFA'] }]);

    await s.say('m2', '別の部屋', { room: 'C2', ...about(SFA) });
    await s.inbox.setDealProject(ORG, s.dealId('345'), B);
    expect(s.texts(A)).toEqual(['前からの話']);
    await s.say('m3', '続き', { room: 'C1', ...about(SFA) });
    expect([s.texts(A), s.texts(B)]).toEqual([[], ['別の部屋', '前からの話', '続き'].sort()]);
    expect((await s.list()).find((row) => row.title === '部屋C1')).toMatchObject({ via: 'DEAL', attention: null, dealNames: [] });
  });

  it('案件の項目がない JSON では、前の案件を外さない', async () => {
    const s = setup();
    await s.say('m1', '一つめ', about(SFA));
    await s.inbox.setDealProject(ORG, s.dealId('345'), A);
    await s.say('m2', '二つめ', { customer, deals: undefined });
    expect(s.texts(A)).toHaveLength(2);
    expect(await s.list()).toMatchObject([{ via: 'DEAL' }]);
  });
});

describe('CRM受信箱: CRM で案件が付け替えられたとき', () => {
  const [toA, toB] = [SFA, STOCK];
  async function placed() {
    const s = setup();
    await s.say('b0', 'もう一つの案件の部屋', { room: 'C9', ...about(toB) });
    await s.say('m1', '前の案件の話', about(toA));
    await s.inbox.setDealProject(ORG, s.dealId(toA.id), A);
    await s.inbox.setDealProject(ORG, s.dealId(toB.id), B);
    const row = async (title = '部屋C1') => (await s.list()).find((thread) => thread.title === title);
    return { ...s, row };
  }

  it('チャットは、前の案件の話が混ざっているので、人が確かめるまで新しい案件には入れない', async () => {
    const s = await placed();
    await s.say('m2', '新しい案件の話', about(toB));
    expect(s.texts(A)).toEqual([]);
    expect(s.texts(B)).toEqual(['もう一つの案件の部屋']);
    expect(await s.row()).toMatchObject({ state: 'UNASSIGNED', attention: 'DEAL_CHANGED', deals: [{ externalId: '346' }], unfinished: false });

    // 案件のプロジェクトを決め直しても入らない。人が「案件に従う」にして、はじめて入る
    await s.inbox.setDealProject(ORG, s.dealId(toB.id), A);
    expect(s.texts(A)).toEqual(['もう一つの案件の部屋']);
    await s.inbox.assign(ORG, [s.idOf('部屋C1')], null);
    expect(s.texts(A)).toHaveLength(3);
    expect(await s.row()).toMatchObject({ via: 'DEAL', attention: null });
  });

  it('案件が外れたときも同じ。お客様の既定に勝手には入れない', async () => {
    const s = await placed();
    await s.inbox.setCompanyDefault(ORG, s.customer(), B);
    await s.say('m2', '案件が外れたあとの話', about());
    expect(s.texts(A)).toEqual([]);
    expect(await s.row()).toMatchObject({ state: 'UNASSIGNED', attention: 'DEAL_CHANGED' });
  });

  it('入る先が変わらないなら、そのまま（案件が足された・前と同じプロジェクトの案件に替わった）', async () => {
    const s = await placed();
    await s.say('m2', '案件が足された', about(toA, { id: '400', name: 'まだ決めていない案件' }));
    await s.inbox.setDealProject(ORG, s.dealId('400'), A);
    await s.say('m3', '同じプロジェクトの別の案件に替わった', about({ id: '400', name: 'まだ決めていない案件' }));
    expect(s.texts(A)).toHaveLength(3);
    expect(await s.row()).toMatchObject({ via: 'DEAL', attention: null, deals: [{ externalId: '400' }] });
  });

  it('まだどこにも入れていないときも、案件が替わったら人が確かめるまで待つ', async () => {
    const s = setup();
    await s.say('m1', '前の案件の話', about(toA));
    await s.say('m2', '新しい案件の話', about(toB));
    await s.inbox.setDealProject(ORG, s.dealId(toB.id), B);
    expect(s.texts(B)).toEqual([]);
    expect(await s.list('unassigned')).toMatchObject([{ attention: 'DEAL_CHANGED' }]);
  });

  it('人が選んだ割り当て先は変えずに、印だけを付ける', async () => {
    const s = await placed();
    await s.inbox.assign(ORG, [s.idOf('部屋C1')], A);
    await s.say('m2', '新しい案件の話', about(toB));
    expect(s.texts(A)).toHaveLength(2);
    expect(await s.row()).toMatchObject({ via: 'HAND', project: { id: A }, attention: 'DEAL_CHANGED' });
  });

  it('会議は同じ中身がもう一度届く。議事録を2つにせず、新しい案件に付いていく', async () => {
    const s = setup();
    await s.minutes({}, about());
    await s.inbox.setCompanyDefault(ORG, s.customer(), A);
    expect(s.meetings(A)).toHaveLength(1);
    await s.say('b0', '別の部屋', { room: 'C9', ...about(toB) });
    await s.inbox.setDealProject(ORG, s.dealId(toB.id), B);

    await expect(s.minutes({}, about(toB))).resolves.toEqual({ duplicate: false });
    expect([s.meetings(A).length, s.meetings(B).length]).toEqual([0, 1]);
    // 入る先が同じ案件に替わっただけなら、その1件のまま
    const [{ id }] = s.meetings(B);
    await s.minutes({}, about(toB, { id: '401', name: '足された案件' }));
    expect(s.meetings(B).map((row) => row.id)).toEqual([id]);
    expect(s.db.rows('crmInboxItem').filter((row) => row.externalId === 'mt-1')).toHaveLength(1);
    expect((await s.list()).find((row) => row.kind === 'MEETING')).toMatchObject({ via: 'DEAL', attention: null, project: { id: B } });
  });

  it('プロジェクトで手を加えた会議は、CRM の付け替えでは動かさず（2つに分けず）、確かめてもらう', async () => {
    const s = setup();
    await s.minutes({}, about(toA));
    await s.say('b0', '別の部屋', { room: 'C9', ...about(toB) });
    await s.inbox.setDealProject(ORG, s.dealId(toA.id), A);
    await s.inbox.setDealProject(ORG, s.dealId(toB.id), B);
    const [{ id }] = s.meetings(A);
    s.db.seed('decision', { id: 'd', projectId: A, title: '据え置き', meetingOccurrenceId: id });

    await s.minutes({ minutes: '直した議事録' }, about(toB));
    expect(s.meetings(A)).toMatchObject([{ id, minutes: '直した議事録' }]);
    expect(s.meetings(B)).toEqual([]);
    const row = async () => (await s.list()).find((thread) => thread.kind === 'MEETING')!;
    expect(await row()).toMatchObject({ via: 'HAND', project: { id: A }, attention: 'DEAL_CHANGED' });

    // 人が「案件に従う」にしたときは、これまでどおり元を残して知らせる
    await expect(s.inbox.assign(ORG, [(await row()).id], null)).resolves.toMatchObject({ kept: [{ reasons: ['decisions'] }] });
    expect(s.meetings(B)).toHaveLength(1);
    expect(await row()).toMatchObject({ via: 'DEAL', attention: null });
  });

  it('お客様ごと替わったときは、お客様が替わったことを先に知らせる', async () => {
    const s = await placed();
    await s.say('m2', '別のお客様の話', { customer: { id: '6', name: '見本食品' }, deals: [{ id: '700', name: '別のお客様の案件' }] });
    expect(await s.row()).toMatchObject({ state: 'UNASSIGNED', attention: 'CUSTOMER_CHANGED' });
    expect(s.db.rows('crmDeal').find((row) => row.externalId === '700')!.companyId).toBe(s.thread('部屋C1').companyId);
  });

  it('「元に戻す」では、確かめる前の状態（待っている状態）にも戻せる', async () => {
    const s = await placed();
    await s.say('m2', '新しい案件の話', about(toB));
    const id = s.idOf('部屋C1');
    await s.inbox.assign(ORG, [id], A);
    expect(s.texts(A)).toHaveLength(2);
    await s.inbox.assign(ORG, [id], null, 'DEAL_CHANGED');
    expect(await s.row()).toMatchObject({ state: 'UNASSIGNED', attention: 'DEAL_CHANGED', via: null });
    expect([s.texts(A), s.texts(B)]).toEqual([[], ['もう一つの案件の部屋']]);
  });
});

describe('CRM受信箱: 案件の一覧と検索', () => {
  async function sample() {
    const s = setup();
    const at = (day: number) => ({ occurredAt: `2026-12-0${day}T00:00:00.000Z` });
    await s.say('m1', 'a', { room: 'C1', ...about(SFA), ...at(1) });
    await s.say('m2', 'b', { room: 'C2', ...about(SFA, STOCK), ...at(2) });
    await s.say('m3', 'c', { room: 'C3', ...about(), ...at(3) });
    await s.say('m4', 'd', { room: 'C4', customer: { id: '6', name: '見本食品' }, deals: [{ id: '500', name: '新SFA' }], ...at(4) });
    return s;
  }

  it('お客様 → 案件 → 件数・新しい時刻にまとめ、割り当てていないものがある所を先に出す', async () => {
    const s = await sample();
    await s.inbox.setDealProject(ORG, s.dealId('500'), B);
    await s.inbox.setDealProject(ORG, s.dealId('345'), A);
    const tree = await s.inbox.tree(ORG, { state: 'all' });
    expect(tree).toMatchObject({ connected: true, total: 4, unassigned: 1, unfinished: 0 });
    expect(tree.customers).toMatchObject([
      {
        name: '架空商事', project: null, count: 3, unassigned: 1, lastAt: new Date('2026-12-03T00:00:00.000Z'),
        groups: [
          { deal: null, count: 1, unassigned: 1 },
          // 2つの案件にまたがる部屋は両方に出るが、お客様の件数では1件
          { deal: { externalId: '345', name: '新SFA', project: { id: A } }, count: 2, unassigned: 0 },
          { deal: { externalId: '346', name: '棚卸し', project: null }, count: 1, unassigned: 0 },
        ],
      },
      { name: '見本食品', count: 1, unassigned: 0, groups: [{ deal: { externalId: '500', project: { id: B } }, count: 1 }] },
    ]);
    expect((await s.inbox.tree(ORG, {})).customers).toMatchObject([{ name: '架空商事', groups: [{ deal: null, count: 1 }] }]);
    expect(await s.inbox.tree('org-2', {})).toMatchObject({ connected: false, customers: [], destinations: [] });
  });

  it('プロジェクトごとに、何が入ってくるか（お客様・案件・個別の件数）が分かる。絞り込みには左右されない', async () => {
    const s = await sample();
    const other = s.db.rows('crmCompany').find((row) => row.externalId === '6')!.id;
    await s.inbox.setDealProject(ORG, s.dealId('345'), A);
    await s.inbox.setCompanyDefault(ORG, other, A);
    await s.inbox.assign(ORG, [s.idOf('部屋C3')], B);
    const { destinations } = await s.inbox.tree(ORG, { q: '見つからない言葉' });
    expect(destinations).toEqual([
      { projectId: A, customers: [{ id: other, name: '見本食品' }], deals: [{ id: s.dealId('345'), externalId: '345', name: '新SFA', customer: '架空商事' }], byHand: 0 },
      { projectId: B, customers: [], deals: [], byHand: 1 },
    ]);
  });

  it('部屋が残っていない案件・お客様も、プロジェクトが決まっているうちは「すべて」に出る（外せるように）', async () => {
    const s = setup();
    await s.minutes({}, about(SFA));
    await s.inbox.setDealProject(ORG, s.dealId('345'), A);
    await s.minutes({}, about(STOCK));
    const groups = async (state: 'all' | 'unassigned') => (await s.inbox.tree(ORG, { state })).customers.flatMap((row) => row.groups.map((group) => [group.deal?.externalId, group.count]));
    expect(await groups('all')).toEqual([['346', 1], ['345', 0]]);
    expect(await groups('unassigned')).toEqual([['346', 1]]);
  });

  it('案件の名前でも ID でも探せる。全角・大文字小文字は区別しない', async () => {
    const s = await sample();
    const found = async (q: string) => (await s.inbox.list(ORG, { state: 'all', q })).threads.map((row) => row.title).sort();
    expect(await found('新ｓｆａ')).toEqual(['部屋C1', '部屋C2', '部屋C4']);
    expect(await found('#346')).toEqual(['部屋C2']);
    expect(await found('500')).toEqual(['部屋C4']);
    expect(await found('見本')).toEqual(['部屋C4']);
    expect(await found('部屋c3')).toEqual(['部屋C3']);
    // 案件で探したときは、その案件だけを出す（同じ部屋にある別の案件は出さない）
    const tree = await s.inbox.tree(ORG, { state: 'all', q: '346' });
    expect(tree.customers.flatMap((row) => row.groups.map((group) => group.deal?.externalId))).toEqual(['346']);
  });

  it('案件ごと・「案件なし」だけの一覧を取れる。続きも読める', async () => {
    const s = await sample();
    const titles = async (query: object) => (await s.inbox.list(ORG, { state: 'all', ...query })).threads.map((row) => row.title);
    expect(await titles({ dealId: s.dealId('345') })).toEqual(['部屋C2', '部屋C1']);
    expect(await titles({ companyId: s.customer(), dealId: 'none' })).toEqual(['部屋C3']);
    expect(await titles({ companyId: s.customer(), limit: 1, offset: 1 })).toEqual(['部屋C2']);
    const page = await s.inbox.list(ORG, { state: 'all', dealId: s.dealId('345'), limit: 1 });
    expect(page).toMatchObject({ total: 2, unassigned: 4 });
  });

  it('別の会社からは、案件を見ることも決めることもできない', async () => {
    const s = await sample();
    s.db.seed('crmConnection', { id: 'conn-2', organizationId: 'org-2', tokenHash: 'h2', secretEnc: 's' });
    await expect(s.inbox.setDealProject('org-2', s.dealId('345'), 'project-x')).rejects.toMatchObject({ status: 404 });
    await expect(s.inbox.setDealProject(ORG, s.dealId('345'), 'project-x')).rejects.toMatchObject({ status: 404 });
    expect((await s.inbox.list('org-2', { state: 'all', dealId: s.dealId('345') })).threads).toEqual([]);
    expect(s.db.rows('crmDeal').every((row) => row.projectId === null)).toBe(true);
  });
});
