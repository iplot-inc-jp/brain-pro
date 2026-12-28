import type { PrismaService } from '../persistence/prisma/prisma.service';
import { knownSection, readDeleted, readKnown, splitKnown, toKnownItems } from './known-items';

const at = new Date('2026-12-20T16:00:00Z');
const risk = (id: string, event: string, lifecycle = 'IDENTIFIED', over = {}) => ({ id, event, lifecycle, ...over });
const gone = { isDeleted: true, deletedAt: at, deletedById: 'u1' };

describe('登録済み・削除済みの項目', () => {
  const items = toKnownItems('risk', [
    risk('r1', '納期が遅れる', 'RESPONDING'),
    risk('r2', '予算が足りない', 'CLOSED'),
    risk('r3~deleted', '担当者が辞める', 'IDENTIFIED', gone),
    risk('r4~deleted', 'データが壊れる', 'IDENTIFIED', { ...gone, deletedById: null }),
    risk('r5', '  '),
  ]);

  it('進行中・終わったもの・削除したものを分け、だれが消したかを残す', () => {
    expect(items.map(({ ref, id, name, state, status }) => [ref, id, name, state, status])).toEqual([
      ['K1', 'r1', '納期が遅れる', 'ACTIVE', '対応中'],
      ['K2', 'r2', '予算が足りない', 'DONE', '終了'],
      ['K3', 'r3', '担当者が辞める', 'DELETED', '2026-12-21に人が削除'],
      ['K4', 'r4', 'データが壊れる', 'DELETED', '2026-12-21にAPIから削除'],
    ]);
  });

  it('同じ名前を避けるために足した目印は、名前に出さない', () => {
    expect(toKnownItems('role', [{ id: 'a~deleted', name: '営業~deleted:a', ...gone }])[0]).toMatchObject({ id: 'a', name: '営業' });
    expect(toKnownItems('apiEndpoint', [{ id: 'a', method: 'GET', path: '/orders' }])[0].name).toBe('GET /orders');
    expect(toKnownItems('gapItem', [{ id: 'g', businessArea: '発注', gapDescription: '承認が紙のまま', status: 'OPEN' }])[0].name).toBe('発注: 承認が紙のまま');
  });

  it('AI には、番号と状態を付けて渡し、同じ内容には番号を返させる', () => {
    const text = knownSection('リスク', items).join('\n');
    expect(text).toContain('K1 [対応中] 納期が遅れる');
    expect(text).toContain('K3 [2026-12-21に人が削除] 担当者が辞める');
    expect(text).toContain('sameAs');
    expect(text).toContain('まだ挙がっていない次の候補');
    expect(knownSection('リスク', [])).toEqual([]);
  });

  it('AI の返事を、新しい候補と、登録済み・削除済みに分ける', () => {
    const { fresh, known } = splitKnown(
      [
        { event: '新しいリスク' },
        { sameAs: 'K3', reason: '会議で再び話題になった' },
        { sameAs: 'k1' },
        { event: ' 予算が　足りない。' },
        { event: '別の候補', sameAs: 'K99' },
        { sameAs: 'K3' },
        { event: '新しいリスク' },
      ],
      items,
      (item) => item.event,
    );
    expect(fresh).toEqual([{ event: '新しいリスク' }, { event: '別の候補', sameAs: 'K99' }]);
    expect(known).toEqual([
      { model: 'risk', id: 'r1', name: '納期が遅れる', state: 'ACTIVE', status: '対応中', reason: null },
      { model: 'risk', id: 'r2', name: '予算が足りない', state: 'DONE', status: '終了', reason: null },
      { model: 'risk', id: 'r3', name: '担当者が辞める', state: 'DELETED', status: '2026-12-21に人が削除', reason: '会議で再び話題になった' },
    ]);
  });

  it('同じ名前が、いまも登録されていて前にも消されていれば、いまのほうを返す', () => {
    const both = toKnownItems('risk', [risk('a~deleted', '遅延', 'IDENTIFIED', gone), risk('b', '遅延', 'MONITORING')]);
    expect(splitKnown([{ event: '遅延' }, { sameAs: 'K1' }], both, (i) => i.event).known.map((k) => k.id)).toEqual(['b']);
  });

  it('削除した行の一覧には、復元するか決められるよう、中身も付ける', async () => {
    const row = risk('x~deleted', '消した', 'IDENTIFIED', { ...gone, owner: '佐藤', responsePlan: '予備の人を\n決めておく', deadline: '2027-01-08', reviewedAt: new Date('2027-01-07T15:00:00Z'), note: ' ', signKey: 'k' });
    const asked: object[] = [];
    const prisma = { risk: { findMany: async (args: { where: object }) => (asked.push(args.where), [row]) } } as unknown as PrismaService;
    expect(await readDeleted(prisma, 'p', ['risk'])).toEqual([{
      model: 'risk', id: 'x', name: '消した', status: '2026-12-21に人が削除', deletedAt: at, byPerson: true,
      details: [{ label: '担当', value: '佐藤' }, { label: '対応策', value: '予備の人を 決めておく' }, { label: '期限', value: '2027-01-08' }, { label: '確認日', value: '2027-01-08' }],
    }]);
    expect(asked).toEqual([{ AND: [{ projectId: 'p' }, {}], isDeleted: true }]);
  });

  it('業務KPIとAI精度指標、ASISとTOBEのフローは、どちらの一覧のものかも返す', async () => {
    const rows = { kpi: [{ id: 'k', name: '欠品率', category: 'BUSINESS', ...gone }], businessFlow: [{ id: 'f', name: '受注', kind: 'TOBE', ...gone }] };
    const prisma = { kpi: { findMany: async () => rows.kpi }, businessFlow: { findMany: async () => rows.businessFlow } } as unknown as PrismaService;
    expect((await readDeleted(prisma, 'p', ['kpi', 'businessFlow'])).map((item) => item.group)).toEqual(['BUSINESS', 'TOBE']);
  });

  it('課題ツリーの項目は、開いているツリーの分だけを読める', async () => {
    const asked: object[] = [];
    const prisma = { issueNode: { findMany: async (args: { where: object }) => (asked.push(args.where), []) } } as unknown as PrismaService;
    await readDeleted(prisma, 'p', ['issueNode'], { treeId: 't1' });
    expect(JSON.stringify(asked[0])).toContain('"treeId":"t1"');
  });

  it('いまある行と、新しく消した行を読む', async () => {
    const asked: unknown[] = [];
    const prisma = { risk: { findMany: async (args: { where: { isDeleted?: boolean } }) => {
      asked.push(args.where);
      return args.where.isDeleted ? [risk('x~deleted', '消した', 'IDENTIFIED', gone)] : [risk('y', '残っている')];
    } } } as unknown as PrismaService;
    expect((await readKnown(prisma, 'risk', { projectId: 'p' })).map((item) => [item.ref, item.name, item.state])).toEqual([
      ['K1', '残っている', 'ACTIVE'],
      ['K2', '消した', 'DELETED'],
    ]);
    expect(asked).toEqual([{ projectId: 'p' }, { projectId: 'p', isDeleted: true }]);
  });
});
