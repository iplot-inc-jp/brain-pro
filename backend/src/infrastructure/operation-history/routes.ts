/** 図の種類。DATA_MODEL はオブジェクトマップと ER 図（同じオブジェクトとテーブルを描く） */
export type DiagramKind = 'DFD' | 'DATA_MODEL' | 'ISSUE_TREE' | 'KNOWLEDGE_GRAPH' | 'FLOW';

export interface HistoryRoute {
  /**
   * 操作履歴の分け方。図の種類か、画面の分野。
   * ELEMENT は貼り付けた画像、NODE_FILE は箱に付けたファイル。どの図のものかは行を見て決める
   */
  kind: DiagramKind | 'ELEMENT' | 'NODE_FILE' | (string & {});
  /** id が何を指すか。図では self = 図そのもの。分野では表の名前・project・body（送られた内容から決める） */
  find: string;
  id: string;
  /** 前と後を比べる表。図の中の操作では持たない（diagrams.ts で決めている） */
  models?: string[];
  /** その行を消すリクエスト。道連れで消える行と、つながりが外れる行も読む */
  removes: boolean;
  /** ほかの行へまとめるリクエスト。無くなった行は、人が不要と判断したものではない */
  merges?: boolean;
  /** 機能ごとの取り込み。表は取り込みの側で決まる */
  section?: string;
}

const ID = '([0-9a-zA-Z-]{20,})';
const ANY = '[^/]+';
type DiagramRule = [methods: string, path: string, kind: HistoryRoute['kind'], find: string, models?: string[]];
type AreaRule = [methods: string, path: string, kind: string, models: string[], find?: string];

/** 図を変えるリクエスト */
const DIAGRAM_RULES: DiagramRule[] = [
  ['PATCH', `dfd-diagrams/${ID}`, 'DFD', 'self'],
  ['POST|PUT', `dfd-diagrams/${ID}/(?:nodes|flows|positions|annotations|json)`, 'DFD', 'self'],
  ['PATCH|DELETE', `dfd-nodes/${ID}`, 'DFD', 'dfdNode'],
  ['PATCH|DELETE', `dfd-flows/${ID}`, 'DFD', 'dfdFlow'],
  ['PATCH|DELETE', `dfd-annotations/${ID}`, 'DFD', 'dfdAnnotation'],
  ['POST|PUT', `projects/${ID}/dfd(?:/json)?`, 'DFD', 'projectDfd'],
  ['POST|PUT', `business-flows/${ID}/dfd(?:/json)?`, 'DFD', 'flowDfd'],

  ['POST|PUT', `projects/${ID}/(?:data-objects(?:/positions|/import-from-dfd|/import-mermaid)?|data-object-relations|data-object-annotations|er-positions)`, 'DATA_MODEL', 'self'],
  ['PATCH|DELETE', `data-objects/${ID}`, 'DATA_MODEL', 'dataObject'],
  ['PUT', `data-objects/${ID}/sub-project`, 'DATA_MODEL', 'dataObject'],
  ['PATCH|DELETE', `data-object-relations/${ID}`, 'DATA_MODEL', 'dataObjectRelation'],
  ['PATCH|DELETE', `data-object-annotations/${ID}`, 'DATA_MODEL', 'dataObjectAnnotation'],
  ['POST', `data-object-annotations/${ID}/apply-scope-links`, 'DATA_MODEL', 'dataObjectAnnotation'],
  ['PUT', `tables/${ID}/data-object`, 'DATA_MODEL', 'table'],

  ['PUT', `issue-trees/${ID}(?:/json)?`, 'ISSUE_TREE', 'self'],
  ['POST', `issue-trees/${ID}/(?:nodes|import)`, 'ISSUE_TREE', 'self'],
  ['PUT|DELETE', `issue-trees/${ID}/nodes/${ANY}(?:/verification)?`, 'ISSUE_TREE', 'self'],

  ['PATCH|DELETE', `knowledge-nodes/${ID}`, 'KNOWLEDGE_GRAPH', 'knowledgeNode'],
  ['POST', `knowledge-nodes/${ID}/merge`, 'KNOWLEDGE_GRAPH', 'knowledgeNode'],
  ['PATCH', `knowledge-documents/${ID}/position`, 'KNOWLEDGE_GRAPH', 'knowledgeDocument'],
  ['PUT', `knowledge-documents/${ID}/graph`, 'KNOWLEDGE_GRAPH', 'knowledgeDocument'],
  ['PATCH|DELETE', `knowledge-relations/${ID}`, 'KNOWLEDGE_GRAPH', 'knowledgeRelation'],

  ['PUT', `business-flows/${ID}(?:/json|/restore|/stakeholders)?`, 'FLOW', 'self'],
  ['PUT', `business-flows/${ID}/definition`, 'FLOW', 'self', ['flowDefinition']],
  ['PUT', `business-flows/${ID}/cruoa`, 'FLOW', 'self', ['cruoaCol', 'cruoaRow', 'cruoaCell']],
  ['POST', `business-flows/${ID}/(?:graph|auto-layout|import-mermaid)`, 'FLOW', 'self'],
  ['POST|PUT|PATCH|DELETE', `business-flows/${ID}/(?:nodes|edges|annotations)(?:/.+)?`, 'FLOW', 'self'],
  ['POST|DELETE', `business-flows/nodes/${ID}/(?:child-flow|links)`, 'FLOW', 'flowNode'],
  ['DELETE', `business-flows/node-links/${ID}`, 'FLOW', 'flowNodeLink'],
  ['PUT', `flow-edges/${ID}/api-links`, 'FLOW', 'flowEdge'],

  ['PATCH|DELETE', `diagram-elements/${ID}`, 'ELEMENT', 'diagramElement'],
  ['POST|PUT', `projects/${ID}/diagram-elements(?:/restore|/ops)?`, 'ELEMENT', 'body'],
  ['PATCH|DELETE', `node-attachments/${ID}`, 'NODE_FILE', 'nodeAttachment'],
  ['POST', `projects/${ID}/node-attachments`, 'NODE_FILE', 'body'],
];

/** 「プロジェクトの下に作る」「その行を直す・消す」が1組になっている、ふつうの一覧の画面 */
const crud = (path: string, kind: string, models: string[], extra = ''): AreaRule[] => [
  ['POST', `projects/${ID}/${path}`, kind, models, 'project'],
  ['POST|PUT|PATCH|DELETE', `${path}/${ID}${extra}`, kind, models],
];

/** 図のほかの画面を変えるリクエスト。find を書かないときは、models の先頭の行を指す */
const AREA_RULES: AreaRule[] = [
  ['POST', 'business-flows', 'FLOW_LIST', ['businessFlow'], 'body'],
  ['POST', `projects/${ID}/flows/json`, 'FLOW_LIST', ['businessFlow'], 'project'],
  ['DELETE', `business-flows/${ID}`, 'FLOW_LIST', ['businessFlow']],
  ...crud('flow-folders', 'FLOW_LIST', ['flowFolder']),
  ['POST', `projects/${ID}/dfd-diagrams`, 'DFD_LIST', ['dfdDiagram'], 'project'],
  ['DELETE', `dfd-diagrams/${ID}`, 'DFD_LIST', ['dfdDiagram']],
  ['POST', `projects/${ID}/issue-trees(?:/json)?`, 'TREE_LIST', ['issueTree'], 'project'],
  ['DELETE', `issue-trees/${ID}`, 'TREE_LIST', ['issueTree']],
  ['POST', `issue-trees/${ID}/merge`, 'TREE_LIST', ['issueTree', 'issueNode']],

  ['POST|PUT', `projects/${ID}/tasks(?:/bulk|/baseline|/generate-from-issue-tree|/import-backlog|/import-jira|/import-excel-ai)?`, 'TASK', ['task', 'taskDependency'], 'project'],
  ['PUT|DELETE', `tasks/${ID}`, 'TASK', ['task', 'taskDependency']],
  ['POST', `tasks/${ID}/dependencies`, 'TASK', ['taskDependency', 'task'], 'task'],
  ['DELETE', `tasks/dependencies/${ID}`, 'TASK', ['taskDependency', 'task']],
  ['POST', `tasks/${ID}/comments`, 'TASK', ['taskComment'], 'task'],
  ['PUT|DELETE', `task-comments/${ID}`, 'TASK', ['taskComment']],

  ['POST', `projects/${ID}/(?:phases/${ANY}/)?attachments(?:/register-blob)?`, 'FILE', ['attachment'], 'project'],
  ['POST', `tasks/${ID}/attachments`, 'FILE', ['attachment'], 'task'],
  ['POST', `information-types/${ID}/attachments(?:/link)?`, 'FILE', ['attachment'], 'informationType'],
  ['POST', `business-flows/${ID}/attachments`, 'FILE', ['attachment'], 'businessFlow'],
  ['PUT|DELETE', `attachments/${ID}`, 'FILE', ['attachment']],

  ...crud('risks', 'RISK', ['risk'], '(?:/review)?'),
  ...crud('risk-categories', 'RISK', ['riskCategory']),
  ...crud('stakeholders', 'STAKEHOLDER', ['stakeholder', 'stakeholderSubProject'], '(?:/domain-assignments)?'),
  ['PUT', `projects/${ID}/adoption-statuses/upsert`, 'STAKEHOLDER', ['adoptionStatus'], 'project'],
  ['DELETE', `adoption-statuses/${ID}`, 'STAKEHOLDER', ['adoptionStatus']],
  ...crud('interest-rows', 'STAKEHOLDER', ['interestMatrixRow']),
  ...crud('report-calendars', 'STAKEHOLDER', ['reportCalendar']),

  ['PUT', `projects/${ID}`, 'PROJECT', ['project']],
  ['PUT', `projects/${ID}/charter`, 'CHARTER', ['projectCharter'], 'project'],
  ...crud('phases', 'PHASE', ['projectPhase'], '(?:/transition)?'),
  ['POST', `projects/${ID}/phases/initialize`, 'PHASE', ['projectPhase'], 'project'],

  ['POST', 'roles', 'ROLE', ['role'], 'body'],
  ['PUT', `roles/project/${ID}/order`, 'ROLE', ['role'], 'project'],
  ['PUT|PATCH|DELETE', `roles/${ID}(?:/lane-height)?`, 'ROLE', ['role']],
  ...crud('systems', 'SYSTEM', ['system']),
  ...crud('information-types', 'INFORMATION_TYPE', ['informationType', 'table']),
  ...crud('sub-projects', 'SUB_PROJECT', ['subProject']),
  ...crud('constraints', 'CONSTRAINT', ['constraint']),
  ...crud('data-source-locations', 'DATA_SOURCE', ['dataSourceLocation'], '(?:/approve)?'),
  ...crud('glossary-terms', 'GLOSSARY', ['glossaryTerm', 'glossaryTermMapping'], '(?:/mappings)?'),
  ['PATCH|DELETE', `glossary-term-mappings/${ID}`, 'GLOSSARY', ['glossaryTermMapping']],
  ...crud('suppliers', 'MASTER_DATA', ['supplier']),
  ...crud('products', 'MASTER_DATA', ['product']),
  ...crud('demand-data', 'MASTER_DATA', ['demandData']),

  ['POST', 'tables', 'TABLE', ['table', 'column'], 'body'],
  ['POST', 'tables/import/csv', 'TABLE', ['table', 'column'], 'body'],
  ['POST', 'tables/crud-mappings', 'TABLE', ['crudMapping'], 'body'],
  ['DELETE', `tables/crud-mappings/${ID}`, 'TABLE', ['crudMapping']],
  ['PUT|DELETE', `tables/${ID}`, 'TABLE', ['table']],
  ['POST', `tables/${ID}/columns`, 'TABLE', ['column'], 'table'],
  ['PUT|DELETE', `tables/${ANY}/columns/${ID}`, 'TABLE', ['column']],
  ['POST', `tables/${ID}/statuses`, 'TABLE', ['tableStatus'], 'table'],
  ['PUT|DELETE', `statuses/${ID}`, 'TABLE', ['tableStatus']],
  ['PUT', `statuses/${ID}/roles/${ANY}`, 'TABLE', ['statusRolePermission'], 'tableStatus'],
  ['PUT|DELETE', `api-endpoints/${ID}`, 'TABLE', ['apiEndpoint']],
  ['PUT', `api-endpoints/${ID}/roles/${ANY}`, 'TABLE', ['apiRolePermission'], 'apiEndpoint'],
  ['POST', `projects/${ID}/catalog/analyze-schema`, 'TABLE', ['table', 'column', 'tableStatus'], 'project'],

  ['POST', 'requirements(?:/parse)?', 'REQUIREMENT', ['requirement'], 'body'],
  ['PUT|DELETE', `requirements/${ID}`, 'REQUIREMENT', ['requirement']],
  ['POST', `requirements/${ID}/refine`, 'REQUIREMENT', ['requirement']],
  ['POST', `requirements/${ID}/link-flow`, 'REQUIREMENT', ['requirementFlowMapping'], 'requirement'],
  ['DELETE', `requirements/${ANY}/link-flow/${ID}`, 'REQUIREMENT', ['requirementFlowMapping']],
  ['POST', `requirements/${ID}/link-crud`, 'REQUIREMENT', ['requirementCrudMapping'], 'requirement'],
  ['DELETE', `requirements/${ANY}/link-crud/${ID}`, 'REQUIREMENT', ['requirementCrudMapping']],

  ...crud('gap-items', 'GAP', ['gapItem'], '(?:/resolve|/reopen)?'),
  ['PUT', `projects/${ID}/gap-ledgers`, 'GAP', ['gapLedger'], 'project'],
  ['PUT', `projects/${ID}/analysis-pareto`, 'GAP', ['analysisParetoRow'], 'project'],
  ['PUT', `projects/${ID}/analysis-sensitivity`, 'GAP', ['analysisSensitivityRow'], 'project'],
  ['PUT', `projects/${ID}/analysis-gap`, 'GAP', ['analysisGapRow'], 'project'],
  ['PUT', `projects/${ID}/analysis-leak`, 'GAP', ['analysisLeakRow'], 'project'],
  ...crud('asis-memos', 'ASIS', ['asisMemo']),
  ...crud('tobe-visions', 'TOBE', ['tobeVision']),
  ...crud('tobe-roadmaps', 'TOBE', ['tobeRoadmap']),
  ...crud('roadmap-phases', 'ROADMAP', ['roadmapPhase']),
  ...crud('kpis', 'KPI', ['kpi', 'kpiInformationLink'], '(?:/information-types)?'),
  ['POST', `projects/${ID}/kpis/generate`, 'KPI', ['kpi', 'kpiInformationLink'], 'project'],

  ...crud('meetings', 'MEETING', ['meeting', 'meetingStakeholder', 'meetingSubProject'], '(?:/stakeholders|/sub-projects)?'),
  ...crud('meeting-occurrences', 'MEETING_RECORD', ['meetingOccurrence']),
  ...crud('meeting-documents', 'MEETING_DOCUMENT', ['meetingDocument', 'attachment'], '(?:/fetch|/google-tabs)?'),
  ...crud('inquiries', 'INQUIRY', ['inquiry']),
  ...crud('decisions', 'DECISION', ['decision']),
  ['POST', `projects/${ID}/decisions/bulk`, 'DECISION', ['decision'], 'project'],
  ...crud('daily-digests', 'DAILY_DIGEST', ['dailyDigest'], '(?:/approve)?'),

  ...crud('screens', 'SCREEN', ['screen', 'screenImage']),
  ...crud('screen-images', 'SCREEN', ['screenImage', 'screen']),
  ['POST', `projects/${ID}/page-screenshots/(?:import|link|upload)`, 'SCREEN', ['pageScreenshot'], 'project'],
  ['PATCH|DELETE', `page-screenshots/${ID}`, 'SCREEN', ['pageScreenshot']],
  ...crud('overview-matrices', 'OVERVIEW_MATRIX', ['overviewMatrix', 'overviewMatrixAxis', 'overviewMatrixAxisItem', 'overviewMatrixCell']),
  ...crud('image-boards', 'IMAGE_BOARD', ['imageBoard']),

  ['POST', `projects/${ID}/knowledge-folders`, 'KNOWLEDGE_FOLDER', ['knowledgeFolder'], 'project'],
  ['PATCH|DELETE', `projects/${ANY}/knowledge-folders/${ID}`, 'KNOWLEDGE_FOLDER', ['knowledgeFolder', 'knowledgeFolderItem']],
  ['POST', `projects/${ANY}/knowledge-folders/${ID}/items`, 'KNOWLEDGE_FOLDER', ['knowledgeFolderItem'], 'knowledgeFolder'],
  ['PUT', `projects/${ID}/knowledge-library/items/${ANY}/${ANY}/folders`, 'KNOWLEDGE_FOLDER', ['knowledgeFolderItem'], 'project'],
  ['POST', `projects/${ID}/knowledge-folder-templates/${ANY}/apply`, 'KNOWLEDGE_FOLDER', ['knowledgeFolder'], 'project'],
  ['PATCH', `knowledge-documents/${ID}`, 'KNOWLEDGE_DOCUMENT', ['knowledgeDocument']],
  // どの文書にも出てこなくなった言葉は、グラフからも消える
  ['DELETE', `knowledge-documents/${ID}`, 'KNOWLEDGE_DOCUMENT', ['knowledgeDocument', 'knowledgeNode', 'knowledgeMention', 'knowledgeRelation', 'knowledgeNodeLink']],
  ['PUT', `projects/${ID}/knowledge/settings`, 'KNOWLEDGE_SETTINGS', ['projectKnowledgeSettings'], 'project'],
];

/** その行を持つ画面の、操作履歴の分け方 */
export const areaOf = (model: string): string | undefined => AREA_RULES.find(([, , , models]) => models[0] === model)?.[2];

/** 機能ごとの取り込み → その機能の画面の分野 */
const SECTION_KINDS: Record<string, string> = {
  phases: 'PHASE', domains: 'SUB_PROJECT', systems: 'SYSTEM', informationTypes: 'INFORMATION_TYPE', constraints: 'CONSTRAINT',
  stakeholders: 'STAKEHOLDER', roles: 'ROLE', meetings: 'MEETING', dataObjects: 'DATA_MODEL', dataCatalog: 'TABLE', apiCatalog: 'TABLE',
  flowFolders: 'FLOW_LIST', flows: 'FLOW_LIST', flowLinks: 'FLOW_LIST', cruoa: 'FLOW_LIST', flowExtras: 'FLOW_LIST', dfd: 'DFD_LIST',
  issues: 'TREE_LIST', gaps: 'GAP', requirements: 'REQUIREMENT', tobe: 'TOBE', roadmap: 'ROADMAP', asisMemo: 'ASIS', kpis: 'KPI',
  analysis: 'GAP', masterData: 'MASTER_DATA', risks: 'RISK', tasks: 'TASK', stakeholderTracking: 'STAKEHOLDER', charter: 'CHARTER',
  attachments: 'FILE', knowledge: 'KNOWLEDGE_DOCUMENT', glossary: 'GLOSSARY', dataSourceLocations: 'DATA_SOURCE',
  meetingRecords: 'MEETING_RECORD', overviewMatrices: 'OVERVIEW_MATRIX', imageBoards: 'IMAGE_BOARD', diagramElements: 'FLOW_LIST',
  inquiries: 'INQUIRY', decisions: 'DECISION',
};

const compile = (methods: string, path: string, make: (id: string, method: string) => HistoryRoute) => ({
  methods: new Set(methods.split('|')),
  path: new RegExp(`^/api/${path}$`),
  make,
});
const merging = (path: string) => (path.endsWith('/merge') ? { merges: true } : {});
const COMPILED = [
  ...DIAGRAM_RULES.map(([methods, path, kind, find, models]) =>
    compile(methods, path, (id) => ({ kind, find, id, removes: false, ...(models ? { models } : {}), ...merging(path) })),
  ),
  ...AREA_RULES.map(([methods, path, kind, models, find = models[0]]) =>
    compile(methods, path, (id, method) => ({ kind, find, id, models, removes: method === 'DELETE', ...merging(path) })),
  ),
];
const SECTION = new RegExp(`^/api/projects/${ID}/feature-sections/([a-zA-Z]+)/import$`);

/** 操作履歴に残すリクエストか。残すなら、何を比べるか */
export function matchRoute(method: string, path: string): HistoryRoute | null {
  for (const rule of COMPILED) {
    if (!rule.methods.has(method)) continue;
    const found = rule.path.exec(path);
    if (found) return rule.make(found[1] ?? '', method);
  }
  const section = method === 'POST' ? SECTION.exec(path) : null;
  if (section && SECTION_KINDS[section[2]]) {
    return { kind: SECTION_KINDS[section[2]], find: 'project', id: section[1], models: [], removes: false, section: section[2] };
  }
  return null;
}

/** 操作履歴に残さないリクエストと、その理由（routes.spec.ts が、抜けが無いことを確かめる） */
export const NOT_RECORDED: [RegExp, string][] = [
  [/^(auth|user|users|user-settings|user-invites|me|invites?|liveblocks|cron|jobs?|background-jobs|batch-jobs|sync)(\/|$)/, 'ログインや裏の処理で、プロジェクトの画面の操作ではない'],
  [/^organizations(\/|$)/, '会社の設定。プロジェクトの画面ではない'],
  [/^(webhooks|trackers)\//, '外からの受信'],
  [/operation-history/, '戻す・やり直すそのもの'],
  [/deleted-items/, '削除した行の復元。復元の処理の中で、操作履歴に残す'],
  [/(webhook|connection|api-key|service-account|github|drive|introspect|ipro-|share-link)/, '鍵・外部との接続・共有のURL。戻すと、止めたはずの接続が生き返る'],
  [/meeting-task-drafts/, '自動で作った候補の「確認済み」の印。画面の内容は変わらず、同じ API で戻せる'],
  [/^projects\/:projectId\/crm\//, 'CRM から届くものの入り先。外す・入れるは画面のボタンで逆にたどれ、ほかのプロジェクトの中身も一緒に動く'],
  [/\/members(\/|$)/, '見てよい人の設定。戻すと、外したはずの人が見えるようになる'],
  [/(^|\/)(prompts|rag)(\/|$)/, 'AIのモデルとプロンプトは、版の一覧から戻す'],
  [/(ingestion|external-materials|extract$|pages\/:id\/retry$|\/ai-jobs$|\/jobs\/)/, '時間のかかる取り込み。終わる前に返るので、前後を比べられない'],
  [/(upload-token|ai-suggest|suggest|check-dates|readiness|\/chat|fill$|snapshots$|google-check$)/, '案や控えを作るだけで、画面の内容は変わらない'],
  [/^projects\/:(id|projectId)(\/import)?$/, 'プロジェクトごとの削除と取り込み。取り込みは、前の控え（書き出し）から戻す'],
  [/knowledge-folder-templates/, '会社で共有するフォルダのひな形'],
];
