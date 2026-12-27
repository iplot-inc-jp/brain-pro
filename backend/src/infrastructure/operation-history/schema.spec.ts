import { columnsOf, inProject, referencesOf, referrersOf, writeOrder } from './schema';

describe('表のつながり', () => {
  it('指される側を先に作る順に並べる', () => {
    const order = writeOrder(['nodeInformationLink', 'flowEdge', 'flowNode', 'businessFlow', 'informationType']);
    expect(order.indexOf('businessFlow')).toBeLessThan(order.indexOf('flowNode'));
    expect(order.indexOf('flowNode')).toBeLessThan(order.indexOf('flowEdge'));
    expect(order.indexOf('informationType')).toBeLessThan(order.indexOf('nodeInformationLink'));
    expect(order).toHaveLength(5);
  });
  it('projectId を持たない表は、親をたどってプロジェクトを絞る', () => {
    expect(inProject('task', 'p')).toEqual({ projectId: 'p' });
    expect(inProject('taskComment', 'p')).toEqual({ task: { projectId: 'p' } });
    expect(inProject('project', 'p')).toEqual({ id: 'p' });
  });
  it('projectId と組の参照は、id のほうだけを見る', () => {
    expect(referencesOf('knowledgeFolderItem')).toContainEqual(expect.objectContaining({ key: 'folderId', to: 'knowledgeFolder' }));
  });
  it('消えると道連れになるものと、つながりだけが外れるものを分ける', () => {
    const of = (model: string) => referrersOf('role').find((r) => r.model === model);
    expect(of('crudMapping')?.cascades).toBe(true);
    expect(of('flowNode')?.cascades).toBe(false);
  });
  it('ファイルの中身は読まない', () => {
    expect(columnsOf('attachment')).toContain('filename');
    expect(columnsOf('attachment')).not.toContain('data');
  });
});
