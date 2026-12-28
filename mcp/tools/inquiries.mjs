/**
 * 確認事項・ご意見と、決定の記録。
 *
 * 1件ずつの取得・作成・更新・削除は record_*（type=inquiry / decision）。
 * まとめて入れるとき・元の資料の番号（ref）で更新するときは feature_import（key=inquiries / decisions）。
 */

import { z } from 'zod';
import { wrap } from '../lib/api.mjs';

const KINDS = ['QUESTION', 'DOCUMENT_REQUEST', 'DECISION_REQUEST', 'FEEDBACK'];
const STATUSES = ['DRAFT', 'WAITING', 'ANSWERED', 'IN_PROGRESS', 'PARTIAL', 'DONE', 'DECLINED', 'NOT_NEEDED'];
const DECISION_STATUSES = ['ACTIVE', 'SUPERSEDED', 'TENTATIVE'];

const join = (values) => (values?.length ? values.join(',') : undefined);
const projectId = z.string().describe('プロジェクトID');

export function registerTools(server, call) {
  server.tool(
    'inquiry_list',
    '確認事項（質問・資料の依頼・決定依頼）と、もらったご意見・要望の一覧。条件を付けて絞れる。' +
      '回答や状態を書くときは record_update の type=inquiry を使う（回答を書くと「回答あり」になる）。',
    {
      projectId,
      kind: z
        .array(z.enum(KINDS))
        .optional()
        .describe('種類。QUESTION=質問 / DOCUMENT_REQUEST=資料の依頼 / DECISION_REQUEST=決定依頼 / FEEDBACK=ご意見・要望'),
      status: z
        .array(z.enum(STATUSES))
        .optional()
        .describe(
          '状態。DRAFT=未送付（ご意見は未対応） / WAITING=回答待ち / ANSWERED=回答あり / IN_PROGRESS=対応中 / PARTIAL=一部対応 / DONE=対応済 / DECLINED=見送り / NOT_NEEDED=不要',
        ),
      priority: z.array(z.enum(['HIGH', 'MEDIUM', 'LOW'])).optional().describe('優先度'),
      department: z.string().optional().describe('相手の部署（完全一致）'),
      person: z.string().optional().describe('相手の人（完全一致）'),
      overdue: z.boolean().optional().describe('true なら、期限を過ぎてまだ終わっていないものだけ'),
      q: z.string().optional().describe('キーワード（題名・本文・回答・対応・番号などを横断）'),
    },
    wrap(({ projectId, kind, status, priority, overdue, ...query }) =>
      call('GET', `/projects/${projectId}/inquiries`, {
        query: {
          ...query,
          kind: join(kind),
          status: join(status),
          priority: join(priority),
          overdue: overdue || undefined,
        },
      }),
    ),
  );

  server.tool(
    'decision_list',
    '決定の記録の一覧（新しく決まった順）。理由・やめた案・前の決定・次の決定が付く。' +
      '決め直したときは record_create の type=decision に supersedesId（前の決定のID）を付けると、前の決定が自動で「置き換え済み」になる。',
    {
      projectId,
      status: z
        .array(z.enum(DECISION_STATUSES))
        .optional()
        .describe('状態。ACTIVE=有効 / SUPERSEDED=置き換え済み / TENTATIVE=仮'),
      q: z.string().optional().describe('キーワード（決めたこと・内容・理由・やめた案・決めた人を横断）'),
    },
    wrap(({ projectId, status, q }) =>
      call('GET', `/projects/${projectId}/decisions`, { query: { status: join(status), q } }),
    ),
  );

  server.tool(
    'decision_create_from_inquiry',
    '確認事項の回答から決定の記録を作る。省略した項目は回答から埋まる（内容=回答、決めた人=相手、決めた日=回答日）。同じ確認事項からは1回だけ。',
    {
      projectId,
      inquiryId: z.string().describe('確認事項のID（inquiry_list で取得）'),
      title: z.string().optional().describe('決めたこと（省略すると確認事項の題名）'),
      reason: z.string().optional().describe('理由'),
      rejected: z.string().optional().describe('やめた案と理由'),
    },
    wrap(({ projectId, ...body }) => call('POST', `/projects/${projectId}/decisions`, { body })),
  );

  server.tool(
    'decision_create_bulk',
    '決定の記録をまとめて作る（議事録の決定事項を1行ずつ残すときなど）。1件でもだめなら1件も作らない。',
    {
      projectId,
      items: z
        .array(
          z.object({
            title: z.string().describe('決めたこと'),
            detail: z.string().optional().describe('内容'),
            reason: z.string().optional().describe('理由'),
            rejected: z.string().optional().describe('やめた案と理由'),
            decidedBy: z.string().optional().describe('決めた人'),
            decidedAt: z.string().optional().describe('決めた日（YYYY-MM-DD）'),
            meetingOccurrenceId: z.string().optional().describe('実会議（議事録）のID'),
            supersedesId: z.string().optional().describe('前の決定のID'),
            status: z.enum(DECISION_STATUSES).optional(),
          }),
        )
        .min(1)
        .max(200),
    },
    wrap(({ projectId, items }) => call('POST', `/projects/${projectId}/decisions/bulk`, { body: { items } })),
  );
}
