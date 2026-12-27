/** 操作履歴。画面の ⌘Z・⌘⇧Z と同じもので、画面・API・MCP のどこから変えた操作も入っている。 */

import { z } from 'zod';
import { wrap } from '../lib/api.mjs';

const projectId = z.string().describe('プロジェクトID');
const on = z
  .string()
  .describe(
    '画面の範囲。カンマ区切りで複数。図: FLOW:<フローID> / DFD:<図のID> / ISSUE_TREE:<ツリーID> / OBJECT_MAP / ER / KNOWLEDGE_GRAPH。' +
      '一覧: TASK / RISK / MEETING / MEETING_RECORD / MEETING_DOCUMENT / DECISION / INQUIRY / ROLE / SYSTEM / INFORMATION_TYPE / TABLE / ' +
      'REQUIREMENT / GAP / GLOSSARY / STAKEHOLDER / SCREEN / CHARTER / KPI / ROADMAP / FLOW_LIST / DFD_LIST / TREE_LIST / KNOWLEDGE_DOCUMENT など。' +
      'TASK:<タスクID> のように書くと、その1件の操作だけになる',
  );

export function registerTools(server, call) {
  server.tool(
    'operation_history_list',
    '画面ごとの操作履歴（だれが・いつ・何をしたか。新しい順に200件まで）と、次に戻す・やり直す操作を見る。',
    { projectId, on },
    wrap(({ projectId, on }) => call('GET', `/projects/${projectId}/operation-history`, { query: { on } })),
  );

  server.tool(
    'operation_history_restore',
    '操作を戻す・やり直す。UNDO=自分（この鍵の持ち主）の直前の操作を1つ戻す / REDO=戻した操作を1つやり直す / ' +
      'GO_TO=選んだ操作の直後の状態にする。GO_TO は、あとの操作をほかの人の分も含めて戻すので、先に operation_history_list で確かめる。' +
      'ほかの人がそのあとに変えた項目は触らずに残す（戻り値の kept がその数）。',
    {
      projectId,
      on,
      action: z.enum(['UNDO', 'REDO', 'GO_TO']),
      operationId: z.string().nullable().optional().describe('GO_TO のとき必須: 操作のID。null なら、履歴のいちばん前の状態'),
    },
    wrap(async ({ projectId, on, action, operationId }) => {
      if (action === 'UNDO') return call('POST', `/projects/${projectId}/operation-history/undo`, { body: { on } });
      if (action === 'REDO') return call('POST', `/projects/${projectId}/operation-history/redo`, { body: { on } });
      if (operationId === undefined) throw new Error('GO_TO には operationId が必要です（operation_history_list で調べる）');
      return call('POST', `/projects/${projectId}/operation-history/go-to`, { body: { on, operationId } });
    }),
  );
}
