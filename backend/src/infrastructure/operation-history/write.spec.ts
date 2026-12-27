import type { RestorePlan } from './changes';
import type { Db } from './schema';
import { writePlan } from './write';

/** 何をどの順で DB に頼んだかを控える */
function recorder() {
  const asked: string[] = [];
  const db = new Proxy({}, {
    get: (_, model: string) => new Proxy({}, {
      get: (_t, action: string) => async (args: { where?: { id?: unknown }; data?: unknown }) => {
        asked.push(`${action} ${model} ${JSON.stringify(args.where?.id ?? '')} ${JSON.stringify(args.data ?? '')}`);
        return [];
      },
    }),
  }) as unknown as Db;
  return { db, asked };
}

describe('writePlan', () => {
  it('同じ番号の軸を作り直すときは、番号だけ空けておき、項目を移し終えてから古い軸を消す（道連れで項目を消さない）', async () => {
    const { db, asked } = recorder();
    await writePlan(db, {
      create: [{ model: 'overviewMatrixAxis', id: 'new', data: { id: 'new', matrixId: 'm', axisIndex: 0, name: '行' } }],
      update: [{ model: 'overviewMatrixAxisItem', id: 'item', data: { axisId: 'new' } }],
      remove: [{ model: 'overviewMatrixAxis', id: 'old' }],
      kept: 0,
    } as unknown as RestorePlan);
    const at = (text: string) => asked.findIndex((line) => line.startsWith(text));
    expect(asked[at('updateMany overviewMatrixAxis ')]).toContain('"axisIndex":-');
    expect(at('updateMany overviewMatrixAxis ')).toBeLessThan(at('createMany overviewMatrixAxis '));
    expect(at('updateMany overviewMatrixAxisItem ')).toBeLessThan(at('deleteMany overviewMatrixAxis '));
  });
});
