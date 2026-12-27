import { TaskByIdController, TaskController } from './task.controller';

const user = { id: 'u1' } as any;
const day = (s: string) => new Date(`${s}T00:00:00.000Z`);
const useCase = () => ({ execute: jest.fn(async () => ({})) });

function makeController() {
  const create = useCase();
  const bulk = useCase();
  const none = {} as any;
  const c = new TaskController(none, create as any, bulk as any, none, none, none, none, none, none, none, none);
  return { c, create, bulk };
}

describe('TaskController の開始日・期限（日本時間の暦日に揃える）', () => {
  it('時差付きの日時で作成しても、日本時間の日付になる', async () => {
    const { c, create } = makeController();
    await c.create(user, 'p1', {
      title: 'a',
      startDate: '2026-09-08T00:00:00+09:00',
      dueDate: '2026-09-10',
    });
    expect(create.execute).toHaveBeenCalledWith(
      expect.objectContaining({ startDate: day('2026-09-08'), dueDate: day('2026-09-10') }),
    );
  });

  it('一括更新も同じ。省略は変更なし、null は解除のまま', async () => {
    const { c, bulk } = makeController();
    await c.bulkUpdate(user, 'p1', {
      updates: [{ id: 't1', startDate: '2026-09-07T15:00:00Z', dueDate: null }, { id: 't2' }],
    } as any);
    const [{ updates }] = bulk.execute.mock.calls[0] as any;
    expect(updates[0]).toMatchObject({ startDate: day('2026-09-08'), dueDate: null });
    expect(updates[1].startDate).toBeUndefined();
  });

  it('更新も同じ', async () => {
    const update = useCase();
    const none = {} as any;
    const c = new TaskByIdController(none, update as any, none, none, none);
    await c.update(user, 't1', { dueDate: '2026-09-08T23:59:59+09:00' } as any);
    expect(update.execute).toHaveBeenCalledWith(
      expect.objectContaining({ startDate: undefined, dueDate: day('2026-09-08') }),
    );
  });
});
