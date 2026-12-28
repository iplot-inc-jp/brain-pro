import { ProjectAccessService } from './project-access.service';

/** 会社 o1 に、管理者 boss・一般の hana と taro。プロジェクト open は登録なし、closed は hana だけ登録。 */
const ORG: Record<string, string> = { open: 'o1', closed: 'o1', other: 'o2' };
const ROLE: Record<string, string> = { boss: 'ADMIN', hana: 'MEMBER', taro: 'MEMBER' };
const REGISTERED: Array<{ projectId: string; userId: string; accessLevel: string }> = [
  { projectId: 'closed', userId: 'hana', accessLevel: 'EDIT' },
  { projectId: 'closed', userId: 'left', accessLevel: 'EDIT' },
];

const service = () =>
  new ProjectAccessService({
    project: { findUnique: async ({ where }: any) => (ORG[where.id] ? { organizationId: ORG[where.id] } : null) },
    user: { findUnique: async ({ where }: any) => ({ isSuperAdmin: where.id === 'super' }) },
    organizationMember: {
      findUnique: async ({ where: { organizationId_userId: key } }: any) =>
        key.organizationId === 'o1' && ROLE[key.userId] ? { role: ROLE[key.userId] } : null,
    },
    projectMember: {
      count: async ({ where }: any) => REGISTERED.filter((row) => row.projectId === where.projectId).length,
      findUnique: async ({ where: { projectId_userId: key } }: any) =>
        REGISTERED.find((row) => row.projectId === key.projectId && row.userId === key.userId) ?? null,
      findMany: async ({ where }: any) =>
        REGISTERED.filter((row) => row.userId === where.userId && ORG[row.projectId] === where.project.organizationId),
    },
  } as any);

describe('プロジェクトを見られる人', () => {
  it.each([
    ['open', 'boss', 'EDIT'],
    ['open', 'super', 'EDIT'],
    ['open', 'hana', null],
    ['closed', 'boss', 'EDIT'],
    ['closed', 'hana', 'EDIT'],
    ['closed', 'taro', null],
  ])('%s を %s が開くと %s', async (project, user, level) => {
    expect(await service().resolveProjectAccess(project, user)).toBe(level);
  });

  it('会社から外れた人は、プロジェクトの登録が残っていても開けない', async () => {
    expect(await service().resolveProjectAccess('closed', 'left')).toBeNull();
    expect(await service().visibleProjectIds({ id: 'left' }, 'o1')).toEqual(new Set());
  });

  it('一覧に出してよいもの: 管理者はすべて、ほかの人は登録されているものだけ', async () => {
    const access = service();
    expect(await access.visibleProjectIds({ id: 'boss' }, 'o1')).toBeNull();
    expect(await access.visibleProjectIds({ id: 'super' }, 'o1')).toBeNull();
    expect(await access.visibleProjectIds({ id: 'hana' }, 'o1')).toEqual(new Set(['closed']));
    expect(await access.visibleProjectIds({ id: 'taro' }, 'o1')).toEqual(new Set());
  });

  it('API キーは、キーの範囲だけで決まる（発行した人の権限は使わない）', async () => {
    const access = service();
    const key = (over: object) => ({ id: 'boss', organizationId: 'o1', ...over }) as any;
    expect(await access.visibleProjectIds(key({ apiKeyRole: 'COMPANY_ADMIN' }), 'o1')).toBeNull();
    expect(await access.visibleProjectIds(key({ apiKeyRole: 'COMPANY_ADMIN' }), 'o2')).toEqual(new Set());
    expect(await access.visibleProjectIds(key({ apiKeyRole: 'GENERAL_USER', projectIds: ['open'] }), 'o1')).toEqual(new Set(['open']));
    expect(await access.visibleProjectIds(key({ apiKeyRole: 'GENERAL_USER', projectId: 'closed' }), 'o1')).toEqual(new Set(['closed']));
  });
});
