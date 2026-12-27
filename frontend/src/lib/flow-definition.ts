import type { InformationCategory } from './dfd';
import { responseMessage } from './response-message';

const API_URL = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:5021';

/** INPUT/OUTPUT（共通マスタ）の1項目 */
export interface FlowInformation {
  id: string;
  name: string;
  category: InformationCategory;
  /** 付いている見本などのファイルの数 */
  fileCount: number;
}
export interface FlowStep {
  nodeId: string;
  no: number;
  label: string;
  description: string | null;
  type: string;
  role: { id: string; name: string; type: string } | null;
  inputs: FlowInformation[];
  outputs: FlowInformation[];
  screens: { slug: string; label: string | null }[];
}
/** フロー図から分かること。サーバーが図とマスタから毎回組み立てる（保存はしない） */
export interface FlowContent {
  trigger: string | null;
  owners: { roleId: string; name: string }[];
  systems: string[];
  /** 外から受け取るもの（このフローの前の工程で作ったものは除く） */
  inputs: FlowInformation[];
  outputs: FlowInformation[];
  previousFlows: { flowId: string; name: string }[];
  nextFlows: { flowId: string; name: string }[];
  people: string[];
  steps: FlowStep[];
}

export interface FlowDefinition {
  flowId: string;
  purpose: string | null;
  owner: string | null;
  stakeholders: string | null;
  input: string | null;
  inputDetail: string | null;
  trigger: string | null;
  doSteps: string[];
  output: string | null;
  nextProcess: string | null;
  exceptionHandling: string | null;
  frequency: string | null;
  system: string | null;
  tacitNotes: string | null;
}

export interface FlowDefinitionRow {
  flowId: string;
  flowName: string;
  kind: 'ASIS' | 'TOBE';
  parentId: string | null;
  depth: number;
  definition: FlowDefinition;
  fromFlow: FlowContent;
  // フローに紐づく添付ファイル件数（一覧のバッジ表示用。古いAPIレスポンスでは未定義）
  attachmentCount?: number;
}

export const EMPTY_DEFINITION: Omit<FlowDefinition, 'flowId'> = {
  purpose: null, owner: null, stakeholders: null, input: null, inputDetail: null,
  trigger: null, doSteps: [], output: null, nextProcess: null, exceptionHandling: null,
  frequency: null, system: null, tacitNotes: null,
};

const fold = (text: string) => text.normalize('NFKC').replace(/\s+/g, '').toLowerCase();

/** 手で書いた文のうち、フロー図やマスタからもう出ているもの（known）を除いた残り。同じ名前を2回見せないため */
export function extraText(text: string | null | undefined, known: string[]): string {
  const shown = new Set(known.map(fold));
  const parts = (text ?? '').split(/([、,，\n]|\s*\/\s+)/);
  const kept: string[] = [];
  for (let i = 0; i < parts.length; i += 2) {
    if (!parts[i].trim() || shown.has(fold(parts[i]))) continue;
    if (kept.length > 0) kept.push(parts[i - 1]);
    kept.push(parts[i]);
  }
  return kept.join('').trim();
}

/** 手で書いた手順のうち、図の工程と同じもの（以前「フロー図から取り込む」で写したもの）を除いた残り */
export function extraSteps(written: string[], steps: FlowStep[]): string[] {
  const shown = new Set(steps.flatMap((step) => [fold(step.label), fold(`【${step.role?.name ?? ''}】${step.label}`)]));
  return written.filter((line) => line.trim() && !shown.has(fold(line)));
}

function headers(): Record<string, string> {
  const h: Record<string, string> = { 'Content-Type': 'application/json' };
  const t = typeof window !== 'undefined' ? localStorage.getItem('accessToken') : null;
  if (t) h['Authorization'] = `Bearer ${t}`;
  return h;
}

export const flowDefinitionApi = {
  async get(flowId: string): Promise<FlowDefinition & { fromFlow: FlowContent }> {
    const res = await fetch(`${API_URL}/api/business-flows/${flowId}/definition`, { headers: headers() });
    if (!res.ok) throw new Error('業務定義の取得に失敗しました');
    return res.json();
  },
  async upsert(flowId: string, patch: Partial<FlowDefinition>): Promise<FlowDefinition> {
    const res = await fetch(`${API_URL}/api/business-flows/${flowId}/definition`, {
      method: 'PUT', headers: headers(), body: JSON.stringify(patch),
    });
    if (!res.ok) throw new Error('業務定義の保存に失敗しました');
    return res.json();
  },
  async listByProject(projectId: string): Promise<FlowDefinitionRow[]> {
    const res = await fetch(`${API_URL}/api/projects/${projectId}/flow-definitions`, { headers: headers() });
    if (!res.ok) throw new Error('業務定義一覧の取得に失敗しました');
    return res.json();
  },
};

export type InformationLinkInput = { informationTypeId: string; direction: 'INPUT' | 'OUTPUT'; order: number };

/** フロー図の工程を、個別定義の表から直す */
async function putStep(flowId: string, nodeId: string, path: string, body: unknown): Promise<void> {
  const res = await fetch(`${API_URL}/api/business-flows/${flowId}/nodes/${nodeId}${path}`, {
    method: 'PUT', headers: headers(), body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(await responseMessage(res, '工程を保存できませんでした'));
}
export interface StepPatch {
  label?: string;
  description?: string;
  roleId?: string | null;
  positionX?: number;
  positionY?: number;
}
export const flowStepApi = {
  update: (flowId: string, nodeId: string, patch: StepPatch) => putStep(flowId, nodeId, '', patch),
  setInformation: (flowId: string, nodeId: string, links: InformationLinkInput[]) => putStep(flowId, nodeId, '/information-links', { links }),
  setScreens: (flowId: string, nodeId: string, screens: { slug: string; label: string | null }[]) => putStep(flowId, nodeId, '/screens', { screens }),
};
