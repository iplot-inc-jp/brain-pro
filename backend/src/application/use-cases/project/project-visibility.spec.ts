import { CreateProjectUseCase } from './create-project.use-case';
import { GetProjectsUseCase } from './get-projects.use-case';

const project = (id: string) => ({ id, organizationId: 'o1', name: id, slug: id, description: null, createdAt: new Date(0), updatedAt: new Date(0) });
const orgs = { isMember: jest.fn().mockResolvedValue(true) } as any;

describe('プロジェクトの一覧', () => {
  const list = (visible: Set<string> | null) =>
    new GetProjectsUseCase(
      { findByOrganizationId: jest.fn().mockResolvedValue([project('a'), project('b')]) } as any,
      orgs,
      { visibleProjectIds: jest.fn().mockResolvedValue(visible) } as any,
    ).execute({ userId: 'u', principal: { id: 'u' }, organizationId: 'o1' });

  it('参画していないプロジェクトは、名前も返さない', async () => {
    expect((await list(new Set(['b']))).map(({ id }) => id)).toEqual(['b']);
    expect(await list(new Set())).toEqual([]);
  });

  it('管理者には、すべて返す', async () => {
    expect((await list(null)).map(({ id }) => id)).toEqual(['a', 'b']);
  });
});

describe('プロジェクトを作った人', () => {
  const create = async (principal: object) => {
    const repo = { existsByOrganizationIdAndSlug: jest.fn().mockResolvedValue(false), generateId: () => 'new', create: jest.fn() };
    await new CreateProjectUseCase(repo as any, orgs).execute({ userId: 'hana', principal: principal as any, organizationId: 'o1', name: '新しい仕事', slug: 'new' });
    return repo.create.mock.calls[0];
  };

  it('そのままメンバーになる（登録しないと、作った本人が開けない）', async () => {
    expect(await create({ id: 'hana' })).toEqual([expect.objectContaining({ id: 'new', name: '新しい仕事' }), 'hana']);
  });

  it('会社の API キーで作ったときは、だれも登録しない', async () => {
    expect(await create({ id: 'hana', apiKeyRole: 'COMPANY_ADMIN', organizationId: 'o1' })).toEqual([expect.objectContaining({ id: 'new' }), null]);
  });
});
