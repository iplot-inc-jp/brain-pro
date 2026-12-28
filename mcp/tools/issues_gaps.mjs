/**
 * イシューツリー・GAP（課題分析）
 */

import { z } from 'zod';
import { wrap } from '../lib/api.mjs';

const NODE_KINDS = [
  'ISSUE',
  'CAUSE',
  'COUNTERMEASURE',
  'POINT',
  'HYPOTHESIS',
  'VERIFICATION',
  'RESULT',
  'ELEMENT',
  'OPTION',
  'ACTION',
  'METRIC',
];

const verification = z
  .enum(['CONFIRMED', 'REJECTED', 'UNKNOWN', 'NEEDS_HEARING', 'NA'])
  .describe('検証状態（CONFIRMED=○ / REJECTED=× / UNKNOWN=△ / NEEDS_HEARING=要ヒアリング）');
const recommendation = z
  .enum(['ADOPT', 'HOLD', 'REJECT', 'NA'])
  .describe('推奨アクション（ADOPT=採用 / HOLD=保留 / REJECT=却下）');

/** GAP分析の表。種類ごとに送り先と列が違う。値はどの列も文字列で送る。 */
export const ANALYSIS_KINDS = {
  PARETO: 'analysis-pareto',
  SENSITIVITY: 'analysis-sensitivity',
  GAP: 'analysis-gap',
  LEAK: 'analysis-leak',
};
const analysisKind = z
  .enum(Object.keys(ANALYSIS_KINDS))
  .describe('PARETO=パレート分析 / SENSITIVITY=感度分析 / GAP=ギャップ分析 / LEAK=漏れ分析');

export function registerTools(server, call) {
  server.tool(
    'issue_tree_list',
    'イシューツリー一覧を取得する（任意で型フィルタ）。WHY=原因と打ち手 / SOLUTION=打ち手だけ（古い形）。原因・打ち手・タスクは1本のツリーでつなぐのが基本。',
    {
      projectId: z.string().describe('プロジェクトID'),
      type: z.enum(['WHY', 'SOLUTION']).optional().describe('ツリー型フィルタ'),
    },
    wrap(({ projectId, type }) =>
      call('GET', `/projects/${projectId}/issue-trees`, { query: { type } }),
    ),
  );

  server.tool(
    'issue_tree_get',
    'イシューツリー詳細を取得する（全ノード同梱）。',
    {
      id: z.string().describe('イシューツリーID'),
    },
    wrap(({ id }) => call('GET', `/issue-trees/${id}`)),
  );

  server.tool(
    'issue_tree_create',
    'イシューツリーを作成する。gapItemId を指定すると作成したツリーがその GAP に紐付く（GAP→打ち手ツリーのトレーサビリティ）。',
    {
      projectId: z.string().describe('プロジェクトID'),
      name: z.string().describe('ツリー名'),
      type: z.enum(['WHY', 'SOLUTION']).optional().describe('ツリー型（WHY=なぜ型 / SOLUTION=打ち手型）。省略時は pattern から決まる（HOW・MECE_ACTION→SOLUTION、他→WHY）'),
      pattern: z
        .enum(['ISSUE_POINT', 'WHY', 'WHAT', 'HOW', 'MECE_ACTION', 'KPI'])
        .optional()
        .describe('ツリーパターン（作成テンプレ）。省略時は type から決まる（SOLUTION→HOW、WHY→WHY）。type も無ければ ISSUE_POINT'),
      rootQuestion: z.string().optional().describe('ルートの問い'),
      gapItemId: z.string().optional().describe('リンクする GAP のID（このGAPの打ち手ツリーとして紐付け）'),
    },
    wrap(({ projectId, ...body }) => call('POST', `/projects/${projectId}/issue-trees`, { body })),
  );

  server.tool(
    'issue_node_add',
    'イシューツリーにノードを追加する（親子構造・種別・検証状態・根拠）。parentId 省略でルートノード。' +
      'ルートは作成時に自動で1つ作られるので、通常は issue_tree_get で得たルートのIDを parentId に指定する。' +
      '多数のノードは issue_tree_import_nodes でまとめて追加できる。',
    {
      treeId: z.string().describe('イシューツリーID'),
      label: z.string().describe('ノードのラベル（課題・原因・打ち手などの内容）'),
      parentId: z.string().optional().describe('親ノードID（ルートの場合は省略）'),
      kind: z
        .enum(NODE_KINDS)
        .optional()
        .describe('ノード種別（ISSUE=課題 / CAUSE=原因 / COUNTERMEASURE=打ち手 など）'),
      verification: z
        .enum(['CONFIRMED', 'REJECTED', 'UNKNOWN', 'NEEDS_HEARING', 'NA'])
        .optional()
        .describe('検証状態（CONFIRMED=○ / REJECTED=× / UNKNOWN=△ / NEEDS_HEARING=要ヒアリング）'),
      recommendation: z
        .enum(['ADOPT', 'HOLD', 'REJECT', 'NA'])
        .optional()
        .describe('推奨アクション（ADOPT=採用 / HOLD=保留 / REJECT=却下）'),
      evidence: z.string().optional().describe('根拠'),
      rootCauseNodeId: z.string().optional().describe('打ち手の元になった原因ノードのID'),
      order: z.number().optional().describe('兄弟内の表示順序（省略時は末尾）'),
    },
    wrap(({ treeId, ...body }) => call('POST', `/issue-trees/${treeId}/nodes`, { body })),
  );

  server.tool(
    'issue_node_update',
    'イシューノードを更新する（ラベル・検証状態・推奨アクション・親付け替え等）。自分の子孫を親にする付け替えはエラーになる。',
    {
      treeId: z.string().describe('イシューツリーID'),
      nodeId: z.string().describe('ノードID'),
      label: z.string().optional().describe('ラベル'),
      kind: z.enum(NODE_KINDS).optional().describe('ノード種別'),
      verification: z
        .enum(['CONFIRMED', 'REJECTED', 'UNKNOWN', 'NEEDS_HEARING', 'NA'])
        .optional()
        .describe('検証状態'),
      recommendation: z
        .enum(['ADOPT', 'HOLD', 'REJECT', 'NA'])
        .optional()
        .describe('推奨アクション'),
      evidence: z.string().nullable().optional().describe('根拠（null で空に戻す）'),
      rootCauseNodeId: z.string().nullable().optional().describe('打ち手の元になった原因ノードのID（null で解除）'),
      parentId: z.string().nullable().optional().describe('親ノードID（null でルート化）'),
      order: z.number().optional().describe('兄弟内の表示順序'),
    },
    wrap(({ treeId, nodeId, ...body }) =>
      call('PUT', `/issue-trees/${treeId}/nodes/${nodeId}`, { body }),
    ),
  );

  server.tool(
    'issue_node_delete',
    'イシューノードを削除する。',
    {
      treeId: z.string().describe('イシューツリーID'),
      nodeId: z.string().describe('ノードID'),
    },
    wrap(({ treeId, nodeId }) => call('DELETE', `/issue-trees/${treeId}/nodes/${nodeId}`)),
  );

  server.tool(
    'issue_node_suggest',
    'イシューノードの下に足す候補（原因・打ち手・論点など）を AI に考えさせる。登録はしないので、採用するものだけ issue_node_add で足す。' +
      '戻り値の known は、登録済み（ACTIVE=進行中 / DONE=終わった）か、前に削除された（DELETED）ため、新しい候補に入れなかったもの。' +
      'AI の料金がかかる。',
    {
      treeId: z.string().describe('イシューツリーID'),
      nodeId: z.string().describe('ノードID（この下に足す候補を考える）'),
      kind: z.enum(NODE_KINDS).optional().describe('考えてほしい候補の種別（例: 原因のノードに COUNTERMEASURE を渡すと打ち手を考える）。省略すると自動で決まる'),
      context: z.string().optional().describe('AI に伝える補足（例: 直近3か月の解約データを踏まえて）'),
      ideationMethodName: z.string().optional().describe('使う発想法の名前（例: SCAMPER）'),
      ideationLenses: z.array(z.string()).optional().describe('発想法の観点（例: 代用できないか）'),
    },
    wrap(({ treeId, nodeId, ...body }) => call('POST', `/issue-trees/${treeId}/nodes/${nodeId}/ai-suggest`, { body })),
  );

  server.tool(
    'gap_list',
    'GAP（ASIS↔TOBE の差分＝本当の課題）一覧を取得する。status / priority / phaseId でフィルタ可。',
    {
      projectId: z.string().describe('プロジェクトID'),
      status: z.enum(['OPEN', 'RESOLVED']).optional().describe('ステータスフィルタ（OPEN=未解決 / RESOLVED=解決済み）'),
      priority: z.enum(['HIGH', 'MEDIUM', 'LOW']).optional().describe('優先度フィルタ'),
      phaseId: z.string().optional().describe('フェーズIDフィルタ'),
    },
    wrap(({ projectId, ...query }) => call('GET', `/projects/${projectId}/gap-items`, { query })),
  );

  server.tool(
    'gap_create',
    'GAP を作成する。ASIS/TOBE フロー・ノード・打ち手ツリー（issueTreeId）へのトレーサビリティ付き。',
    {
      projectId: z.string().describe('プロジェクトID'),
      businessArea: z.string().describe('何の GAP か（業務や項目の名前）。領域は subProjectId で選ぶ'),
      asisDescription: z.string().optional().describe('ASIS（現状）の説明'),
      tobeDescription: z.string().optional().describe('TOBE（あるべき姿）の説明'),
      gapDescription: z.string().optional().describe('GAP（差分＝本当の課題）の説明'),
      priority: z.enum(['HIGH', 'MEDIUM', 'LOW']).optional().describe('優先度'),
      ownerName: z.string().optional().describe('担当者名'),
      order: z.number().optional().describe('表示順'),
      after: z.string().optional().describe('この GAP のすぐ下に入れる（1件を分けるときなど）。省略すると末尾'),
      phaseId: z.string().optional().describe('フェーズID'),
      asisFlowId: z.string().optional().describe('ASISフローID'),
      asisNodeId: z.string().optional().describe('ASISノードID'),
      tobeFlowId: z.string().optional().describe('TOBEフローID'),
      tobeNodeId: z.string().optional().describe('TOBEノードID'),
      issueTreeId: z.string().optional().describe('この GAP を改善する打ち手ツリー（SOLUTION型）のID'),
      subProjectId: z.string().optional().describe('領域のID'),
    },
    wrap(({ projectId, ...body }) => call('POST', `/projects/${projectId}/gap-items`, { body })),
  );

  server.tool(
    'gap_update',
    'GAP を更新する（内容・優先度・担当・スコープ外フラグ等）。' +
      '解決・再オープンは gap_status_set を使う。' +
      '送った項目だけが変わる（ノードだけ送ってもフローの紐付けは残る。フローを別のものに変えると、前のフローのノードは外れる）。',
    {
      id: z.string().describe('GAP ID'),
      businessArea: z.string().optional().describe('何の GAP か（業務や項目の名前）'),
      phaseId: z.string().nullable().optional().describe('フェーズID（null で解除）'),
      asisDescription: z.string().nullable().optional().describe('ASIS（現状）の説明'),
      tobeDescription: z.string().nullable().optional().describe('TOBE（あるべき姿）の説明'),
      gapDescription: z.string().nullable().optional().describe('GAP（差分）の説明'),
      priority: z.enum(['HIGH', 'MEDIUM', 'LOW']).optional().describe('優先度'),
      ownerName: z.string().nullable().optional().describe('担当者名（null で空に戻す）'),
      order: z.number().optional().describe('表示順'),
      outOfScope: z.boolean().optional().describe('スコープ外フラグ（今回の取り組み範囲から除外）'),
      asisFlowId: z.string().nullable().optional().describe('ASISフローID（null で解除）'),
      asisNodeId: z.string().nullable().optional().describe('ASISノードID（null で解除）'),
      tobeFlowId: z.string().nullable().optional().describe('TOBEフローID（null で解除）'),
      tobeNodeId: z.string().nullable().optional().describe('TOBEノードID（null で解除）'),
      issueTreeId: z.string().nullable().optional().describe('打ち手ツリーID（null で解除）'),
      subProjectId: z.string().nullable().optional().describe('領域のID（null で外す）'),
    },
    wrap(({ id, ...body }) => call('PUT', `/gap-items/${id}`, { body })),
  );

  server.tool(
    'issue_tree_import_nodes',
    'イシューツリーにノードをまとめて追加する（全件成功か全件取り消し）。親は nodes の中の位置（parentIndex）で指定し、' +
      '必ず親を子より前に書く。parentIndex を省略した項目は、ツリーにもとからあるルートの子になる。' +
      'まだルートしか無いツリーに最上位を1件だけ渡すと、そのルートが書き換わる。戻り値は { count }。',
    {
      treeId: z.string().describe('イシューツリーID'),
      nodes: z
        .array(
          z.object({
            parentIndex: z.number().int().min(0).nullable().optional().describe('親の位置（nodes の添字。0始まり）'),
            label: z.string().min(1).describe('ノードのラベル'),
            kind: z.enum(NODE_KINDS).optional().describe('ノード種別'),
            verification: verification.optional(),
            recommendation: recommendation.optional(),
            evidence: z.string().nullable().optional().describe('根拠'),
          }),
        )
        .min(1)
        .max(1000)
        .describe('追加するノード（1〜1000件）'),
      rootQuestion: z.string().optional().describe('ルートの問い（渡したときだけ変わる）'),
    },
    wrap(({ treeId, ...body }) => call('POST', `/issue-trees/${treeId}/import`, { body })),
  );

  server.tool(
    'issue_tree_merge',
    '2本の課題ツリーを1本にまとめる（例: 原因のツリーに、打ち手のツリーを入れる）。' +
      'rootCauseNodeId が残すツリーの原因を指している打ち手は、その原因の下に入る。ほかは元の親について行く。' +
      'タスクと GAP の紐付けは残る。sourceTreeId のツリーは無くなり、元には戻せないので、先に dryRun: true で件数を確かめる。',
    {
      treeId: z.string().describe('残すイシューツリーのID'),
      sourceTreeId: z.string().describe('中身を移して消すイシューツリーのID'),
      dryRun: z.boolean().optional().describe('true なら件数を返すだけで何も変えない'),
    },
    wrap(({ treeId, ...body }) => call('POST', `/issue-trees/${treeId}/merge`, { body })),
  );

  server.tool(
    'gap_status_set',
    'GAP を解決済みにする、または未解決に戻す。',
    {
      id: z.string().describe('GAP ID'),
      status: z.enum(['RESOLVED', 'OPEN']).describe('RESOLVED=解決済みにする / OPEN=未解決に戻す'),
    },
    wrap(({ id, status }) =>
      status === 'RESOLVED' ? call('POST', `/gap-items/${id}/resolve`) : call('POST', `/gap-items/${id}/reopen`),
    ),
  );

  server.tool(
    'gap_ledger_get',
    'GAP台帳の追記（影響度・難易度・時期・完了条件など、GAP ごとに足した項目）を取得する。GAP 本体は gap_list。',
    {
      projectId: z.string().describe('プロジェクトID'),
    },
    wrap(({ projectId }) => call('GET', `/projects/${projectId}/gap-ledgers`)),
  );

  server.tool(
    'gap_ledger_upsert',
    'GAP台帳の追記を保存する。渡した GAP の、渡した項目だけが変わる（ほかの行と項目は残る）。null で空に戻す。',
    {
      projectId: z.string().describe('プロジェクトID'),
      rows: z
        .array(
          z.object({
            gapId: z.string().describe('GAP ID'),
            impact: z.string().nullable().optional().describe('影響度'),
            difficulty: z.string().nullable().optional().describe('難易度'),
            phase: z.string().nullable().optional().describe('時期・フェーズ'),
            toComplete: z.string().nullable().optional().describe('完了に必要なこと'),
            target: z.string().nullable().optional().describe('対象・目標'),
            note: z.string().nullable().optional().describe('備考'),
            order: z.number().optional().describe('並び順'),
          }),
        )
        .describe('保存する行'),
    },
    wrap(({ projectId, rows }) => call('PUT', `/projects/${projectId}/gap-ledgers`, { body: { rows } })),
  );

  server.tool(
    'gap_analysis_get',
    'GAP分析の表（パレート・感度・ギャップ・漏れ）を取得する。',
    { projectId: z.string().describe('プロジェクトID'), kind: analysisKind },
    wrap(({ projectId, kind }) => call('GET', `/projects/${projectId}/${ANALYSIS_KINDS[kind]}`)),
  );

  server.tool(
    'gap_analysis_replace',
    'GAP分析の表をまるごと置き換える（渡さなかった行は消えるので、先に gap_analysis_get で読む）。並びは rows の順。値はすべて文字列。' +
      '列: PARETO={code,count,amount} / SENSITIVITY={measure,stars,difficulty} / ' +
      'GAP={metric,self,benchmark,factor,contribution,hasAction} / LEAK={stage,passCount,hypothesis}。',
    {
      projectId: z.string().describe('プロジェクトID'),
      kind: analysisKind,
      rows: z.array(z.record(z.string().nullable())).describe('行（列は kind ごとに上のとおり）'),
    },
    wrap(({ projectId, kind, rows }) =>
      call('PUT', `/projects/${projectId}/${ANALYSIS_KINDS[kind]}`, { body: { rows } }),
    ),
  );

  server.tool(
    'overview_matrix_replace',
    '俯瞰マトリクスの軸・項目・セルをまるごと置き換える（渡さなかったものは消える）。' +
      '項目の id は呼び出し側で決め、cells から rowItemId / colItemId で参照する。' +
      '一覧・取得・新規作成・名前の変更・削除は record_*（type=overview_matrix）。',
    {
      id: z.string().describe('俯瞰マトリクスID'),
      name: z.string().optional().describe('名前'),
      purpose: z.string().nullable().optional().describe('目的'),
      cellMode: z.enum(['TEXT', 'TAGS', 'SYMBOL']).optional().describe('セルの書き方（TEXT=文章 / TAGS=タグ / SYMBOL=記号）'),
      tagOptions: z
        .array(z.object({ key: z.string(), label: z.string(), color: z.string().optional() }))
        .nullable()
        .optional()
        .describe('cellMode=TAGS で選べるタグ'),
      axes: z
        .array(
          z.object({
            axisIndex: z.number().int().describe('軸の番号（0=行、1=列）'),
            name: z.string().describe('軸の名前（例: 業務 / システム）'),
            side: z.enum(['ROW', 'COL']).optional().describe('ROW=行 / COL=列（既定）'),
            items: z.array(
              z.object({
                id: z.string().describe('項目のID（呼び出し側で決める。マトリクスをまたいで重複しない値。UUID を推奨）'),
                label: z.string().describe('項目名'),
                order: z.number().optional().describe('並び順'),
                sourceType: z
                  .enum(['FREE', 'ROLE', 'DATA_OBJECT', 'TABLE', 'SYSTEM', 'STATUS'])
                  .optional()
                  .describe('項目の元データの種類（FREE=自由入力）'),
                sourceId: z.string().nullable().optional().describe('元データのID'),
              }),
            ),
          }),
        )
        .describe('軸と項目'),
      cells: z
        .array(
          z.object({
            rowItemId: z.string().describe('行の項目ID'),
            colItemId: z.string().describe('列の項目ID'),
            layerItemId: z.string().nullable().optional().describe('3つ目の軸の項目ID'),
            value: z.string().nullable().optional().describe('値'),
            note: z.string().nullable().optional().describe('補足'),
            isApplicable: z.boolean().optional().describe('false で「対象外」'),
            reason: z.string().nullable().optional().describe('対象外の理由'),
          }),
        )
        .describe('セル'),
    },
    wrap(({ id, ...body }) => call('PUT', `/overview-matrices/${id}`, { body })),
  );
}
