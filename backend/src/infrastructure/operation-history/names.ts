import { mergeChanges, type RowChange } from './changes';
import { inProject, modelFields, table, type Db } from './schema';

/**
 * 名前で持っているつながり。マスタの名前（key）を変えると、ここに書いた欄の同じ名前も一緒に変わる。
 * 欄は、1つの名前・「、」などで並べた名前・名前の配列のどれか。
 */
export const NAME_USES: Record<string, { key: string; used: [model: string, field: string][] }> = {
  stakeholder: {
    key: 'name',
    used: [
      ['task', 'assigneeName'], ['gapItem', 'ownerName'], ['risk', 'owner'], ['decision', 'decidedBy'], ['inquiry', 'person'],
      ['meeting', 'minutesOwner'], ['meeting', 'decisionMaker'], ['meeting', 'requiredAttendees'], ['meeting', 'optionalAttendees'],
      ['meetingOccurrence', 'attendees'], ['reportCalendar', 'reportTo'], ['reportCalendar', 'drafter'], ['reportCalendar', 'approver'],
      ['stakeholder', 'owner'], ['stakeholder', 'reportLine'], ['flowDefinition', 'stakeholders'], ['dfdDiagram', 'authorName'], ['dfdDiagram', 'approverName'],
    ],
  },
  role: { key: 'name', used: [['screen', 'roleNames'], ['flowDefinition', 'owner'], ['stakeholder', 'role']] },
  system: { key: 'name', used: [['flowDefinition', 'system'], ['glossaryTerm', 'sourceOfTruth'], ['glossaryTermMapping', 'systemName']] },
  informationType: { key: 'name', used: [['flowDefinition', 'input'], ['flowDefinition', 'output']] },
  businessFlow: { key: 'name', used: [['screen', 'flowNames'], ['flowDefinition', 'nextProcess']] },
  meeting: { key: 'name', used: [['interestMatrixRow', 'mainMeetings']] },
  subProject: { key: 'name', used: [['gapItem', 'businessArea'], ['tobeVision', 'area']] },
  roadmapPhase: { key: 'name', used: [['gapLedger', 'phase'], ['tobeRoadmap', 'phase']] },
  table: { key: 'name', used: [['screen', 'tableNames'], ['column', 'foreignKeyTable']] },
  requirement: { key: 'code', used: [['screen', 'requirementCodes'], ['inquiry', 'requirementCodes'], ['decision', 'requirementCodes']] },
  screen: { key: 'code', used: [['inquiry', 'screenCodes'], ['decision', 'screenCodes']] },
  supplier: { key: 'name', used: [['product', 'supplierName']] },
  product: { key: 'name', used: [['demandData', 'productName']] },
};

/** 名前の切れ目。空白は「東工場 営業」のように名前の中にも入るので、切れ目にしない */
const EDGE = '、,，・/()（）\\n';

/** 「、」で並べたもの。かっこの中の「、」では分けない */
const wordsOf = (text: string) => text.split(/、(?![^(（]*[)）])/).map((word) => word.trim());

export function renameIn(value: unknown, from: string, to: string): unknown {
  if (Array.isArray(value)) return Array.from(new Set(value.map((name) => (name === from ? to : name))));
  if (typeof value !== 'string') return value;
  const name = from.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const next = value.replace(
    new RegExp(`(?<=^|[${EDGE}])(\\s*)${name}(さん|様|氏)?(?=\\s*(?:$|[${EDGE}]))`, 'g'),
    (_, space: string, title = '') => space + to + (/(さん|様|氏)$/.test(to) ? '' : title),
  );
  // 同じ人を2回書かない
  return next === value ? value : Array.from(new Set(wordsOf(next))).join('、');
}

/** 名前が変わったマスタを使っている行を直し、直した行を返す */
export async function followNames(db: Db, projectId: string, changes: RowChange[]): Promise<RowChange[]> {
  const followed: RowChange[] = [];
  for (const { model: master, before, after } of changes) {
    const use = NAME_USES[master];
    const [from, to] = [before?.[use?.key], after?.[use?.key]];
    if (typeof from !== 'string' || typeof to !== 'string' || !from.trim() || !to.trim() || from === to) continue;
    // 同じ名前のものがほかにあれば、どちらを指していたか分からない
    const same = await table(db, master).findMany({ where: { AND: [inProject(master, projectId), { [use.key]: from }] }, select: { id: true }, take: 1 });
    if (same.length > 0) continue;
    for (const [model, field] of use.used) {
      const list = modelFields(model).some((f) => f.name === field && f.isList);
      const rows = await table(db, model).findMany({
        where: { AND: [inProject(model, projectId), { [field]: list ? { has: from } : { contains: from } }] },
        select: { id: true, [field]: true },
      });
      for (const row of rows) {
        const next = renameIn(row[field], from, to);
        if (next === row[field]) continue;
        await (table(db, model) as unknown as { updateMany(args: object): Promise<unknown> }).updateMany({ where: { id: row.id }, data: { [field]: next } });
        followed.push({ model, id: row.id, before: { [field]: row[field] }, after: { [field]: next }, followed: true });
      }
    }
  }
  return mergeChanges([], followed);
}
