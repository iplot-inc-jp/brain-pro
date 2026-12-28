/**
 * TOBE（ビジョン/ロードマップ）・要求
 */

import { z } from 'zod';
import { wrap } from '../lib/api.mjs';

export function registerTools(server, call) {
  server.tool(
    'tobe_vision_list',
    'TOBEビジョン一覧を取得する。',
    {
      projectId: z.string().describe('プロジェクトID'),
    },
    wrap(({ projectId }) => call('GET', `/projects/${projectId}/tobe-visions`)),
  );

  server.tool(
    'tobe_vision_create',
    'TOBEビジョンを作成する（領域・施策・効果・ASISフロー紐付け）。更新・削除は record_update / record_delete（type=tobe_vision）。',
    {
      projectId: z.string().describe('プロジェクトID'),
      area: z.string().optional().describe('領域'),
      vision: z.string().optional().describe('ビジョン・あるべき姿'),
      countermeasure: z.string().optional().describe('施策・対応'),
      effect: z.string().optional().describe('効果'),
      order: z.number().optional().describe('並び順'),
      subProjectId: z.string().optional().describe('領域（サブプロジェクト）ID'),
      asisFlowId: z.string().optional().describe('紐づくASIS業務フローID'),
    },
    wrap(({ projectId, ...body }) => call('POST', `/projects/${projectId}/tobe-visions`, { body })),
  );

  server.tool(
    'tobe_roadmap_list',
    'TOBEロードマップ一覧を取得する。',
    {
      projectId: z.string().describe('プロジェクトID'),
    },
    wrap(({ projectId }) => call('GET', `/projects/${projectId}/tobe-roadmaps`)),
  );

  server.tool(
    'tobe_roadmap_create',
    'TOBEロードマップ行を作成する（フェーズ・施策・ROI・コスト・回収期間）。更新・削除は record_update / record_delete（type=tobe_roadmap）。',
    {
      projectId: z.string().describe('プロジェクトID'),
      phase: z.string().optional().describe('フェーズ（例: 第1期）'),
      measure: z.string().optional().describe('施策'),
      roi: z.string().optional().describe('ROI'),
      cost: z.string().optional().describe('コスト'),
      payback: z.string().optional().describe('回収期間'),
      scope: z.string().optional().describe('範囲'),
      order: z.number().optional().describe('並び順'),
      subProjectId: z.string().optional().describe('領域（サブプロジェクト）ID'),
      tobeVisionId: z.string().optional().describe('元になったTOBEビジョンID'),
    },
    wrap(({ projectId, ...body }) => call('POST', `/projects/${projectId}/tobe-roadmaps`, { body })),
  );

  server.tool(
    'requirement_list',
    'プロジェクトの要求一覧を取得する（最上位の要求に、children が深さの制限なく入れ子で付く）。',
    {
      projectId: z.string().describe('プロジェクトID'),
    },
    wrap(({ projectId }) => call('GET', `/requirements/project/${projectId}`)),
  );

  server.tool(
    'requirement_create',
    '要求を1件作成する。文章からまとめて作るなら requirement_parse。',
    {
      projectId: z.string().describe('プロジェクトID'),
      title: z.string().describe('要求タイトル'),
      description: z.string().optional().describe('説明'),
      parentId: z.string().optional().describe('親要求ID（階層化する場合）'),
      originalText: z.string().optional().describe('元の発言・原文'),
      type: z.enum(['FUNCTIONAL', 'NON_FUNCTIONAL', 'BUSINESS_RULE', 'CONSTRAINT', 'INTERFACE', 'DATA']).optional().describe('要求種別（FUNCTIONAL=機能 / NON_FUNCTIONAL=非機能 / BUSINESS_RULE=ビジネスルール / CONSTRAINT=制約 / INTERFACE=外部連携 / DATA=データ）'),
      priority: z.enum(['HIGH', 'MEDIUM', 'LOW']).optional().describe('優先度'),
      status: z.enum(['DRAFT', 'REVIEW', 'APPROVED', 'IMPLEMENTED', 'VERIFIED']).optional().describe('ステータス（DRAFT=下書き / REVIEW=確認中 / APPROVED=承認済み / IMPLEMENTED=実装済み / VERIFIED=検証済み）'),
    },
    wrap((body) => call('POST', '/requirements', { body })),
  );

  server.tool(
    'requirement_update',
    '要求を更新する。',
    {
      id: z.string().describe('要求ID'),
      title: z.string().optional().describe('要求タイトル'),
      description: z.string().optional().describe('説明'),
      type: z.enum(['FUNCTIONAL', 'NON_FUNCTIONAL', 'BUSINESS_RULE', 'CONSTRAINT', 'INTERFACE', 'DATA']).optional().describe('要求種別（FUNCTIONAL=機能 / NON_FUNCTIONAL=非機能 / BUSINESS_RULE=ビジネスルール / CONSTRAINT=制約 / INTERFACE=外部連携 / DATA=データ）'),
      priority: z.enum(['HIGH', 'MEDIUM', 'LOW']).optional().describe('優先度'),
      status: z.enum(['DRAFT', 'REVIEW', 'APPROVED', 'IMPLEMENTED', 'VERIFIED']).optional().describe('ステータス（DRAFT=下書き / REVIEW=確認中 / APPROVED=承認済み / IMPLEMENTED=実装済み / VERIFIED=検証済み）'),
      order: z.number().optional().describe('並び順'),
    },
    wrap(({ id, ...body }) => call('PUT', `/requirements/${id}`, { body })),
  );

  server.tool(
    'requirement_link_flow',
    '要求を業務フロー（任意でフローノード）に紐付ける。要件↔TOBEフローのトレーサビリティを作る。' +
      '解除は requirement_unlink。',
    {
      id: z.string().describe('要求ID'),
      flowId: z.string().describe('紐付ける業務フローID'),
      flowNodeId: z.string().optional().describe('紐付けるフローノードID（任意）'),
      description: z.string().optional().describe('紐付けの説明'),
    },
    wrap(({ id, ...body }) => call('POST', `/requirements/${id}/link-flow`, { body })),
  );

  server.tool(
    'requirement_get',
    '要求を1件取得する（紐付いた業務フローと CRUD の登録を含む。requirement_unlink の mappingId はここで分かる）。',
    {
      id: z.string().describe('要求ID'),
    },
    wrap(({ id }) => call('GET', `/requirements/${id}`)),
  );

  server.tool(
    'requirement_parse',
    '文章（議事録やメモなど）をAIで読み取り、要求にして保存する。Anthropic APIキーの設定が必要。' +
      '登録済み・削除済みの要求と同じものは保存せず、戻り値の known に入る（state は ACTIVE / DONE / DELETED）。',
    {
      projectId: z.string().describe('プロジェクトID'),
      text: z.string().describe('元の文章'),
      parentId: z.string().optional().describe('この要求の下に作る場合の親要求ID'),
    },
    wrap((body) => call('POST', '/requirements/parse', { body })),
  );

  server.tool(
    'requirement_refine',
    '要求をAIで詳しく書き直す（説明を上書きし、受け入れ条件を追加する）。Anthropic APIキーの設定が必要。',
    {
      id: z.string().describe('要求ID'),
      context: z.string().optional().describe('考慮してほしい背景'),
    },
    wrap(({ id, ...body }) => call('POST', `/requirements/${id}/refine`, { body })),
  );

  server.tool(
    'requirement_link_crud',
    '要求を CRUD の登録（どのロールがどのカラムを操作するか）に紐付ける。' +
      'crudMappingId は table_list（includeColumns=true）で取得する。解除は requirement_unlink。',
    {
      id: z.string().describe('要求ID'),
      crudMappingId: z.string().describe('CRUDの登録ID'),
      description: z.string().optional().describe('紐付けの説明'),
    },
    wrap(({ id, ...body }) => call('POST', `/requirements/${id}/link-crud`, { body })),
  );

  server.tool(
    'requirement_unlink',
    '要求と業務フロー、または要求と CRUD の登録の紐付けを外す（要求そのものは残る）。',
    {
      id: z.string().describe('要求ID'),
      kind: z.enum(['FLOW', 'CRUD']).describe('FLOW=業務フロー / CRUD=CRUDの登録'),
      mappingId: z.string().describe('紐付けのID（requirement_get で取得。フローIDや CRUD の登録IDではない）'),
    },
    wrap(({ id, kind, mappingId }) =>
      kind === 'FLOW'
        ? call('DELETE', `/requirements/${id}/link-flow/${mappingId}`)
        : call('DELETE', `/requirements/${id}/link-crud/${mappingId}`),
    ),
  );
}
