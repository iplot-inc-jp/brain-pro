import { hideDeleted, KEPT_MODELS, tidyResult, withDeleted } from './soft-delete';

const live = { isDeleted: false };

describe('削除した行を、普段の読み込みから除く', () => {
  it('人が行として見る表だけが対象', () => {
    for (const model of ['risk', 'task', 'requirement', 'kpi', 'issueNode', 'stakeholder', 'knowledgeNode', 'table']) {
      expect(KEPT_MODELS.has(model)).toBe(true);
    }
    for (const model of ['user', 'project', 'operationRecord', 'flowNode', 'taskComment']) expect(KEPT_MODELS.has(model)).toBe(false);
  });

  it('一覧・1件・件数・まとめての変更に、条件を足す', () => {
    expect(hideDeleted('risk', { where: { projectId: 'p' } })).toEqual({ where: { projectId: 'p', ...live } });
    expect(hideDeleted('risk', undefined)).toEqual({ where: live });
    expect(hideDeleted('risk', { where: { OR: [{ id: 'a' }] } })).toEqual({ where: { OR: [{ id: 'a' }], ...live } });
    expect(hideDeleted('user', { where: { id: 'u' } })).toEqual({ where: { id: 'u' } });
  });

  it('一緒に読む行と、その件数からも除く。1件だけのつながりは、そのまま読む', () => {
    expect(hideDeleted('project', { where: { id: 'p' }, include: { risks: true, tasks: { where: { parentId: null }, include: { children: true, epic: true } } } })).toEqual({
      where: { id: 'p' },
      include: {
        risks: { where: live },
        tasks: { where: { parentId: null, ...live }, include: { children: { where: live }, epic: true } },
      },
    });
    expect(hideDeleted('risk', { select: { id: true, category: { select: { risks: { select: { id: true } } } } } })).toEqual({
      where: live,
      select: { id: true, category: { select: { risks: { select: { id: true }, where: live } } } },
    });
    expect(hideDeleted('task', { include: { _count: { select: { children: true, comments: true } } } })).toEqual({
      where: live,
      include: { _count: { select: { children: { where: live }, comments: true } } },
    });
  });

  it('「つながりがある・無い」で絞るときも、削除した行を数えない', () => {
    expect(hideDeleted('attachment', { where: { meetingDocuments: { none: {} } } })).toEqual({ where: { meetingDocuments: { none: live } } });
    expect(hideDeleted('issueTree', { where: { nodes: { some: { kind: 'CAUSE' } } } })).toEqual({ where: { nodes: { some: { kind: 'CAUSE', ...live } }, ...live } });
    expect(hideDeleted('issueNode', { where: { tree: { projectId: 'p' }, AND: [{ children: { some: {} } }] } })).toEqual({
      where: { tree: { projectId: 'p' }, AND: [{ children: { some: live } }], ...live },
    });
    expect(hideDeleted('issueTree', { where: { nodes: { every: { kind: 'CAUSE' } } } })).toEqual({
      where: { nodes: { every: { OR: [{ isDeleted: true }, { kind: 'CAUSE' }] } }, ...live },
    });
  });

  it('削除した行が見たいときは、そう書けば読める。渡した条件は書き換えない', () => {
    const args = { where: { projectId: 'p', isDeleted: true } };
    expect(hideDeleted('risk', args)).toEqual({ where: { projectId: 'p', isDeleted: true } });
    expect(hideDeleted('risk', { where: withDeleted('risk', { id: 'a' }) })).toEqual({ where: withDeleted('risk', { id: 'a' }) });
    expect(withDeleted('user', { id: 'a' })).toEqual({ id: 'a' });
    const plain = { where: { projectId: 'p' }, include: { category: true } };
    hideDeleted('risk', plain);
    expect(plain).toEqual({ where: { projectId: 'p' }, include: { category: true } });
  });
});

describe('読み込んだ結果', () => {
  const marks = { isDeleted: false, deletedAt: null, deletedById: null };

  it('印の3項目は返さない（画面が行をそのまま送り返しても、知らない項目として断られない）', () => {
    expect(tidyResult('risk', {}, [{ id: 'a', event: '遅延', ...marks }])).toEqual([{ id: 'a', event: '遅延' }]);
    const project = { id: 'p', risks: [{ id: 'a', ...marks }], tasks: [{ id: 't', epic: { id: 'e', ...marks }, ...marks }] };
    expect(tidyResult('project', { include: { risks: true, tasks: { include: { epic: true } } } }, project)).toEqual({
      id: 'p',
      risks: [{ id: 'a' }],
      tasks: [{ id: 't', epic: { id: 'e' } }],
    });
  });

  it('削除した行を読んだときは、印を残す', () => {
    const row = { id: 'a', isDeleted: true, deletedAt: new Date(0), deletedById: 'u' };
    expect(tidyResult('risk', {}, [row])).toEqual([row]);
    expect(tidyResult('risk', {}, null)).toBeNull();
    expect(tidyResult('risk', {}, 3)).toBe(3);
  });
});
