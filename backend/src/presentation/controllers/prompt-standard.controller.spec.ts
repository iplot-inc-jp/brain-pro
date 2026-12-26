import { ForbiddenError } from '../../domain';
import { PromptStandardController } from './prompt-standard.controller';

const user = { id: 'u1' } as any;

function setup(admin: boolean) {
  const standards = {
    list: jest.fn(async () => 'list'),
    getSettings: jest.fn(async () => 'settings'),
    update: jest.fn(async () => 'updated'),
    reset: jest.fn(async () => 'reset'),
  };
  const access = { isPrincipalOrganizationAdmin: jest.fn(async () => admin) };
  return { standards, controller: new PromptStandardController(standards as any, access as any) };
}

describe('PromptStandardController', () => {
  it('会社の管理者は、標準を見て変えられる', async () => {
    const { controller, standards } = setup(true);
    await expect(controller.list(user, 'o1')).resolves.toBe('list');
    await expect(controller.settings(user, 'o1', 'rag')).resolves.toBe('settings');
    await controller.update(user, 'o1', 'rag', { model: 'claude-opus-5-6' });
    await controller.reset(user, 'o1', 'rag');
    expect(standards.update).toHaveBeenCalledWith('o1', 'rag', { model: 'claude-opus-5-6' }, 'u1');
    expect(standards.reset).toHaveBeenCalledWith('o1', 'rag', 'u1');
  });

  it('管理者でなければ、どの操作も断る', async () => {
    const { controller, standards } = setup(false);
    for (const attempt of [
      () => controller.list(user, 'o1'),
      () => controller.settings(user, 'o1', 'rag'),
      () => controller.update(user, 'o1', 'rag', {}),
      () => controller.reset(user, 'o1', 'rag'),
    ]) {
      await expect(attempt()).rejects.toThrow(ForbiddenError);
    }
    for (const call of Object.values(standards)) expect(call).not.toHaveBeenCalled();
  });
});
