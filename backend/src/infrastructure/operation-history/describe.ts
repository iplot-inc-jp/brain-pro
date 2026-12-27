import type { RowChange } from './changes';
import { nameIn } from './read';
import { referencesOf } from './schema';

const LINES = new Set(['dfdFlow', 'flowEdge', 'dataObjectRelation', 'knowledgeRelation']);
const NOTES = new Set(['dfdAnnotation', 'flowAnnotation', 'dataObjectAnnotation']);
const DIAGRAMS = new Set(['dfdDiagram', 'businessFlow', 'issueTree']);
/** 本体にぶら下がる紐付け。それ自体ではなく、本体を編集したこととして言う */
const OWNER_KEY: Record<string, string> = {
  nodeInformationLink: 'nodeId',
  flowNodeScreen: 'nodeId',
  flowNodeLink: 'nodeId',
  flowEdgeApiLink: 'edgeId',
  flowStakeholder: 'flowId',
  knowledgeMention: 'nodeId',
  knowledgeNodeLink: 'knowledgeNodeId',
  nodeAttachment: 'nodeId',
  kpiInformationLink: 'kpiId',
  meetingStakeholder: 'meetingId',
  meetingSubProject: 'meetingId',
  stakeholderSubProject: 'stakeholderId',
};
/** 名前を持たないものの呼び方 */
const NOUNS: Record<string, string> = {
  diagramElement: '画像',
  taskComment: 'コメント',
  taskDependency: 'タスクの前後関係',
  crudMapping: 'CRUDの対応',
  requirementFlowMapping: '要求と業務フローの紐付け',
  requirementCrudMapping: '要求とCRUDの紐付け',
  apiRolePermission: 'APIの権限',
  statusRolePermission: '状態の権限',
  adoptionStatus: '定着の記録',
  interestMatrixRow: '関心事の行',
  reportCalendar: '報告の予定',
  projectCharter: '背景・目的',
  projectPhase: 'フェーズ',
  gapLedger: 'GAP台帳',
  gapItem: 'GAP',
  analysisParetoRow: '分析の表',
  analysisSensitivityRow: '分析の表',
  analysisGapRow: '分析の表',
  analysisLeakRow: '分析の表',
  asisMemo: 'ASISのメモ',
  tobeVision: 'TOBE',
  tobeRoadmap: 'TOBEの施策',
  meetingOccurrence: '会議の記録',
  meetingDocument: '会議の資料',
  attachment: 'ファイル',
  screenImage: '画面の画像',
  pageScreenshot: '画面の画像',
  overviewMatrix: 'マトリクス',
  overviewMatrixAxis: 'マトリクスの軸',
  overviewMatrixAxisItem: 'マトリクスの項目',
  overviewMatrixCell: 'マトリクスのマス',
  knowledgeFolderItem: 'フォルダの中身',
  projectKnowledgeSettings: 'ナレッジの設定',
  flowDefinition: '個別定義',
  cruoaCol: '情報の地図',
  cruoaRow: '情報の地図',
  cruoaCell: '情報の地図',
  glossaryTermMapping: '用語の対応',
  dailyDigest: '日報',
};
/** 1項目だけを変えたときの、項目の呼び方 */
const FIELDS: Record<string, string> = {
  status: '状態', stage: '段階', priority: '優先度', assigneeName: '担当', assigneeRoleId: '担当', ownerName: '担当', owner: '担当',
  ownerStakeholderId: '担当', roleId: '担当', startDate: '開始日', dueDate: '期限', deadline: '期限', heldAt: '日時', progress: '進み具合',
  description: '説明', summary: '要約', note: 'メモ', body: '本文', content: '本文', contentText: '本文', agenda: '議題', attendees: '出席者',
  minutes: '議事録', transcript: '全文', decisions: '決定事項', nextActions: '次にすること', answer: '回答', category: '分類',
  categoryId: '分類', informationTypeId: '帳票', folderId: '置き場所', folder: '置き場所', subProjectId: '領域', parentId: '親', meetingId: '会議', occurrenceId: '会議',
  probability: '起こりやすさ', impact: '影響', countermeasure: '対策', responsePlan: '対策', type: '種類', kind: '種類', color: '色',
  milestone: 'マイルストーン', sprint: 'スプリント', epicId: 'エピック', storyPoints: 'ポイント', estimatedHours: '予定の工数',
  actualHours: '実際の工数', definition: '定義', purpose: '目的', influence: '影響力', interest: '関心', role: '役割',
  targetValue: '目標', currentValue: '現状の値', dataType: '型', value: '値',
};
const TITLE_KEYS = ['label', 'name', 'title', 'dataItem', 'text'];
const PLACE_KEYS = new Set(['positionX', 'positionY', 'erPositionX', 'erPositionY', 'order']);
const SIZE_KEYS = new Set([...Array.from(PLACE_KEYS), 'width', 'height']);
const MAX_NAME = 20;

const quote = (name: string) => {
  const flat = name.replace(/\s+/g, ' ').trim();
  return `「${flat.length > MAX_NAME ? `${flat.slice(0, MAX_NAME)}…` : flat}」`;
};
const isEdit = (change: RowChange) => change.before !== null && change.after !== null;

function noun(change: RowChange, names: Map<string, string>): string {
  if (LINES.has(change.model)) return '線';
  if (NOTES.has(change.model)) {
    const kind = (change.after ?? change.before)?.kind;
    return kind === 'SCOPE' ? '囲み' : kind === 'COMMENT' ? 'メモ' : '付箋';
  }
  if (change.model === 'diagramElement') return '画像';
  if (DIAGRAMS.has(change.model) && isEdit(change)) return '図の設定';
  const name = names.get(change.id) ?? nameIn(change.before) ?? nameIn(change.after);
  return name ? quote(name) : (NOUNS[change.model] ?? '1件');
}

/** 消したものに付いて消えた行（子や紐付け）を除く。足したときは、別の表の行だけを除く */
function withoutCarried(changes: RowChange[]): RowChange[] {
  const gone = new Set(changes.filter((c) => c.after === null).map((c) => c.id));
  const made = new Map(changes.filter((c) => c.before === null).map((c) => [c.id, c.model]));
  return changes.filter((change) => {
    if (isEdit(change)) return true;
    const row = (change.after ?? change.before) as Record<string, unknown>;
    return !referencesOf(change.model).some(({ key }) => {
      const to = row[key];
      if (typeof to !== 'string' || to === change.id) return false;
      return change.after === null ? gone.has(to) : made.has(to) && made.get(to) !== change.model;
    });
  });
}

/** 線や紐付けより本体、本体より図の設定を後に見る（消した線は、箱を消した道連れであることが多い） */
function mainOf(all: RowChange[]): RowChange[] {
  const changes = withoutCarried(all);
  // DFD のデータストアを変えると、同じ名前のオブジェクトも変わる。見えているのはデータストアのほう
  const onDfd = changes.some((c) => c.model === 'dfdNode' && 'label' in (c.after ?? c.before ?? {}));
  const boxes = changes.filter(
    (c) =>
      !LINES.has(c.model) &&
      !(DIAGRAMS.has(c.model) && isEdit(c)) &&
      !OWNER_KEY[c.model] &&
      !(onDfd && c.model === 'dataObject'),
  );
  if (boxes.length > 0) return boxes;
  const lines = changes.filter((c) => LINES.has(c.model));
  return lines.length > 0 ? lines : changes;
}

function describeEdit(change: RowChange, names: Map<string, string>): string {
  const keys = Object.keys(change.after ?? {});
  const what = noun(change, names);
  if (keys.every((key) => PLACE_KEYS.has(key))) return `${what}を移動`;
  if (keys.every((key) => SIZE_KEYS.has(key))) return `${what}の大きさを変更`;
  const renamed = TITLE_KEYS.find((key) => keys.includes(key));
  const from = renamed ? change.before?.[renamed] : null;
  const to = renamed ? change.after?.[renamed] : null;
  if (typeof to === 'string' && to.trim() && renamed !== 'text') {
    return typeof from === 'string' && from.trim() ? `${quote(from)}を${quote(to)}に変更` : `${what}に${quote(to)}と名前を付ける`;
  }
  const field = keys.length === 1 && what.startsWith('「') ? FIELDS[keys[0]] : undefined;
  return field ? `${what}の${field}を変更` : `${what}を編集`;
}

/** 俯瞰マトリクスは、直すたびに中身を丸ごと送り直す。作り直した数ではなく、変えたことを言う */
function describeMatrix(changes: RowChange[]): string | null {
  if (!changes.some((c) => c.model.startsWith('overviewMatrix')) || changes.some((c) => c.model === 'overviewMatrix')) return null;
  const items = changes.filter((c) => c.model === 'overviewMatrixAxisItem');
  const say = (list: RowChange[], before: string, after: string) =>
    list.length === 0 ? null : `${before}${list.length === 1 ? quote(nameIn(list[0].after ?? list[0].before) ?? '') : `${list.length}項目`}${after}`;
  const renamed = items.find((c) => isEdit(c) && typeof c.after?.label === 'string');
  return (
    say(items.filter((c) => c.before === null), '表に', 'を追加') ??
    say(items.filter((c) => c.after === null), '表から', 'を削除') ??
    (renamed ? `表の${quote(String(renamed.before?.label ?? ''))}を${quote(String(renamed.after?.label))}に変更` : '表のマスを変更')
  );
}

/** 操作履歴に出す、何をしたかの短い文 */
export function describeChanges(all: RowChange[], names: Map<string, string>): string {
  const own = all.filter((change) => !change.followed);
  const count = all.length - own.length;
  if (own.length === 0 || count === 0) return describeOwn(all, names);
  return `${describeOwn(own, names)}（使っている${count}か所も変更）`;
}

function describeOwn(changes: RowChange[], names: Map<string, string>): string {
  const matrix = describeMatrix(changes);
  if (matrix) return matrix;
  const owned = changes.filter((c) => OWNER_KEY[c.model]);
  if (owned.length > 0 && owned.length === changes.length) {
    const row = (owned[0].after ?? owned[0].before) as Record<string, unknown>;
    const owner = names.get(String(row[OWNER_KEY[owned[0].model]]));
    return owner ? `${quote(owner)}の紐付けを変更` : '紐付けを変更';
  }

  const main = mainOf(changes);
  const added = main.filter((c) => c.before === null);
  const removed = main.filter((c) => c.after === null);
  const edited = main.filter(isEdit);

  // 足す・消すがあれば、それに伴う書き換えは言わない
  if (added.length + removed.length > 0) {
    const both = [...added, ...removed];
    // 名前の無いものだけなら、何なのかを言う（作り直した表は「を編集」）
    const kinds = new Set(both.map((c) => (nameIn(c.after ?? c.before) || names.has(c.id) ? '' : (NOUNS[c.model] ?? ''))));
    const nameless = kinds.size === 1 ? Array.from(kinds)[0] : '';
    if (nameless && added.length > 0 && removed.length > 0) return `${nameless}を編集`;
    const say = (list: RowChange[], verb: string) => {
      if (list.length === 0) return [];
      if (both.length === 1) return [`${noun(list[0], names)}を${verb}`];
      return [nameless ? `${nameless}を${list.length}件${verb}` : `${list.length}個を${verb}`];
    };
    return [...say(added, '追加'), ...say(removed, '削除')].join('、');
  }
  if (edited.length === 1) return describeEdit(edited[0], names);
  const moved = edited.every((c) => Object.keys(c.after ?? {}).every((key) => PLACE_KEYS.has(key)));
  return `${edited.length}個を${moved ? '移動' : '編集'}`;
}
