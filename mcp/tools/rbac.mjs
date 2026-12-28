/**
 * RBAC（プロジェクト単位メンバー権限）
 *
 * - project_member_*  … プロジェクトのメンバー権限（VIEW/EDIT）管理。会社の管理者（APIキーは COMPANY_ADMIN）限定。
 * - project_my_access … 自分の実効アクセスレベル（権限不要）。
 *
 * 操作履歴（監査ログ）は pm.mjs の change_log_list を参照。
 */

import { z } from 'zod';
import { wrap } from '../lib/api.mjs';

export function registerTools(server, call) {
  server.tool(
    'project_member_list',
    'プロジェクトメンバー一覧を取得する（その組織の全ユーザー＋実効権限）。' +
      '各行に userId / email / name / orgRole / explicitLevel（明示権限）/ effectiveLevel（実効権限）を含む。' +
      'project_member_set / project_member_remove で使う userId はここから取得する。' +
      '会社の管理者だけが使える（APIキーなら COMPANY_ADMIN ロールのキー。それ以外は 403）。',
    {
      projectId: z.string().describe('プロジェクトID'),
    },
    wrap(({ projectId }) => call('GET', `/projects/${projectId}/members`)),
  );

  server.tool(
    'project_member_set',
    'プロジェクトメンバーの明示アクセスレベルを設定する（upsert）。会社の管理者でない人は、ここで設定したプロジェクトだけを見られる。' +
      'userId は project_member_list の userId。対象は同一組織のメンバーである必要がある。' +
      '会社の管理者だけが使える（APIキーなら COMPANY_ADMIN ロールのキー。それ以外は 403）。',
    {
      projectId: z.string().describe('プロジェクトID'),
      userId: z.string().describe('対象ユーザーID（project_member_list の userId）'),
      accessLevel: z
        .enum(['VIEW', 'EDIT'])
        .describe('アクセスレベル（VIEW=閲覧 / EDIT=編集）'),
    },
    wrap(({ projectId, userId, accessLevel }) =>
      call('PUT', `/projects/${projectId}/members/${userId}`, { body: { accessLevel } }),
    ),
  );

  server.tool(
    'project_member_remove',
    'プロジェクトメンバーの明示権限を削除する。会社の管理者でない人は、このプロジェクトを見られなくなる。' +
      '会社の管理者だけが使える（APIキーなら COMPANY_ADMIN ロールのキー。それ以外は 403）。',
    {
      projectId: z.string().describe('プロジェクトID'),
      userId: z.string().describe('対象ユーザーID（project_member_list の userId）'),
    },
    wrap(({ projectId, userId }) =>
      call('DELETE', `/projects/${projectId}/members/${userId}`),
    ),
  );

  server.tool(
    'project_my_access',
    '呼出ユーザー自身の実効アクセスレベル（EDIT / VIEW / null）を取得する。権限不要のスモークテストにも使える。',
    {
      projectId: z.string().describe('プロジェクトID'),
    },
    wrap(({ projectId }) => call('GET', `/projects/${projectId}/my-access`)),
  );
}
