/**
 * リスク（RBS）・ステークホルダー（RACI）
 */

import { z } from 'zod';
import { wrap } from '../lib/api.mjs';

// どの項目も null で空に戻せる（order を除く）。
const riskFields = {
  code: z.string().nullable().optional().describe('リスクID（表示用コード）'),
  type: z.string().nullable().optional().describe('種別（リスク/ボトルネック）'),
  event: z.string().nullable().optional().describe('事象内容'),
  causeCategory: z.string().nullable().optional().describe('原因区分（人/情報/決裁/技術/外部）'),
  probability: z.string().nullable().optional().describe('発生確率（高/中/低）'),
  impact: z.string().nullable().optional().describe('影響度（高/中/低）'),
  probabilityScore: z.number().nullable().optional().describe('発生確率スコア（1-5）'),
  impactScore: z.number().nullable().optional().describe('影響度スコア（1-5）'),
  priority: z.string().nullable().optional().describe('優先度'),
  riskType: z.string().nullable().optional().describe('リスク種別（THREAT / OPPORTUNITY）'),
  strategy: z.string().nullable().optional().describe('対応戦略（回避/転嫁/軽減/受容/活用/共有/強化）'),
  countermeasure: z.string().nullable().optional().describe('対応策（予防・軽減）'),
  responsePlan: z.string().nullable().optional().describe('対応計画'),
  contingencyPlan: z.string().nullable().optional().describe('コンティンジェンシー計画'),
  trigger: z.string().nullable().optional().describe('トリガー条件'),
  lifecycle: z.string().nullable().optional().describe('ライフサイクル（IDENTIFIED / ANALYZED / RESPONDING / MONITORING / OCCURRED / CLOSED）'),
  needsMtg: z.string().nullable().optional().describe('会議での検討が必要か（要/不要）'),
  mtgDate: z.string().nullable().optional().describe('検討する会議の日'),
  reviewMeetingId: z.string().nullable().optional().describe('このリスクを見直す会議ID（meeting_list で取得）'),
  deadline: z.string().nullable().optional().describe('期限'),
  owner: z.string().nullable().optional().describe('担当'),
  ownerStakeholderId: z.string().nullable().optional().describe('リスクオーナー（ステークホルダー）ID'),
  status: z.string().nullable().optional().describe('ステータス'),
  note: z.string().nullable().optional().describe('備考'),
  order: z.number().optional().describe('並び順'),
  categoryId: z.string().nullable().optional().describe('RBSカテゴリID（risk_category_list で取得。null で未分類）'),
  subProjectId: z.string().nullable().optional().describe('対象領域（サブプロジェクト）ID'),
};

// 並び順のほかは null で空に戻せる。
const stakeholderFields = {
  affiliation: z.string().nullable().optional().describe('所属'),
  role: z.string().nullable().optional().describe('役割'),
  interest: z.string().nullable().optional().describe('関心事'),
  concern: z.string().nullable().optional().describe('懸念'),
  influence: z.string().nullable().optional().describe('影響度'),
  support: z.string().nullable().optional().describe('支持度'),
  engagement: z.string().nullable().optional().describe('エンゲージメント方針'),
  reportFrequency: z.string().nullable().optional().describe('報告頻度'),
  contactMethod: z.string().nullable().optional().describe('連絡手段'),
  owner: z.string().nullable().optional().describe('自分たちの側の担当'),
  reportLine: z.string().nullable().optional().describe('レポートライン'),
  asisHearing: z.string().nullable().optional().describe('ASISヒアリングの予定・状況'),
  tobeSparring: z.string().nullable().optional().describe('TOBEの壁打ちの予定・状況'),
  side: z.enum(['INTERNAL', 'EXTERNAL']).nullable().optional().describe('内部/外部区分'),
  note: z.string().nullable().optional().describe('備考'),
  order: z.number().optional().describe('並び順'),
};

export function registerTools(server, call) {
  server.tool(
    'risk_list',
    'リスク・ボトルネック一覧を取得する。',
    {
      projectId: z.string().describe('プロジェクトID'),
    },
    wrap(({ projectId }) => call('GET', `/projects/${projectId}/risks`)),
  );

  server.tool(
    'risk_create',
    'リスクを作成する（事象・発生確率/影響スコア・対応戦略・コンティンジェンシー等）。全フィールド任意。',
    {
      projectId: z.string().describe('プロジェクトID'),
      signKey: z.string().optional().describe('risk_signs の兆しから登録するときの key。点検の画面に「登録済み」と出る'),
      ...riskFields,
    },
    wrap(({ projectId, ...body }) => call('POST', `/projects/${projectId}/risks`, { body })),
  );

  server.tool(
    'risk_suggest',
    'プロジェクトの記録（背景・目的、制約、GAP、要求、未回答の確認事項、決定、タスク、関係者の懸念、ナレッジの文書）を AI に読ませ、' +
      'まだ登録されていないリスクの候補を根拠つきで返す。登録はしない。採用するものだけ risk_create で登録する。' +
      '戻り値の known は、登録済み（ACTIVE=進行中 / DONE=終わった）か、前に削除された（DELETED）ため、新しい候補に入れなかったもの。' +
      'Brain Pro に設定された AI の鍵を使い、1〜2分かかることがある。',
    {
      projectId: z.string().describe('プロジェクトID'),
      focus: z.string().optional().describe('特に見てほしいこと'),
      count: z.number().int().min(1).max(15).optional().describe('候補の上限（既定 8）'),
      meetingOccurrenceId: z.string().optional()
        .describe('実会議の id（meeting_occurrence_list で取得）。指定すると、その会議の議事録・決定・宿題だけを読む'),
      meetingText: z.string().optional().describe('貼り付ける議事録や文字起こし。登録していない会議のときに使う'),
    },
    wrap(({ projectId, ...body }) => call('POST', `/projects/${projectId}/risks/suggest`, { body })),
  );

  server.tool(
    'risk_signs',
    '自動の点検。期限切れの確認事項、担当のいないタスク、1人への集中、仮のままの決定、決まっていない画面などを、決まった規則で見つける。' +
      'AI は使わず、料金もかからない。兆しごとに最初の一歩（firstStep）と、登録するときの中身（risk）が付く。' +
      '登録するときは risk の項目に signKey（兆しの key）を足して risk_create に渡す。',
    { projectId: z.string().describe('プロジェクトID') },
    wrap(({ projectId }) => call('GET', `/projects/${projectId}/risks/signs`)),
  );

  server.tool(
    'risk_fill',
    '登録済みのリスクの空欄（大きさ・対応のしかた・対応策・担当など）に AI が案を出す。保存はしない。' +
      '採用するものだけ、patch を risk_update に渡す。1回20件まで。Brain Pro に設定された AI の鍵を使い、1〜2分かかることがある。',
    { projectId: z.string().describe('プロジェクトID') },
    wrap(({ projectId }) => call('POST', `/projects/${projectId}/risks/fill`)),
  );

  server.tool(
    'risk_review',
    'リスクの見直しを残す。SAME=変わらない、GREW=大きくなった（大きさを1つ上げる）、CLOSED=終わった。見直した日時は自動で入る。',
    {
      id: z.string().describe('リスクID'),
      result: z.enum(['SAME', 'GREW', 'CLOSED']).describe('見直しの結果'),
    },
    wrap(({ id, result }) => call('POST', `/risks/${id}/review`, { body: { result } })),
  );

  server.tool(
    'risk_update',
    'リスクを部分更新する（PATCH。渡したフィールドだけ更新。null で空に戻す）。',
    {
      id: z.string().describe('リスクID'),
      ...riskFields,
    },
    wrap(({ id, ...body }) => call('PATCH', `/risks/${id}`, { body })),
  );

  server.tool(
    'risk_delete',
    'リスクを削除する。',
    {
      id: z.string().describe('リスクID'),
    },
    wrap(({ id }) => call('DELETE', `/risks/${id}`)),
  );

  server.tool(
    'risk_category_list',
    'リスクカテゴリ（RBS）一覧を取得する。0件の場合は PMBOK 初期カテゴリが自動シードされる。',
    {
      projectId: z.string().describe('プロジェクトID'),
    },
    wrap(({ projectId }) => call('GET', `/projects/${projectId}/risk-categories`)),
  );

  server.tool(
    'stakeholder_list',
    'ステークホルダー一覧を取得する。',
    {
      projectId: z.string().describe('プロジェクトID'),
    },
    wrap(({ projectId }) => call('GET', `/projects/${projectId}/stakeholders`)),
  );

  server.tool(
    'stakeholder_create',
    'ステークホルダーを作成する（所属・関心・影響度・エンゲージメント方針など）。',
    {
      projectId: z.string().describe('プロジェクトID'),
      name: z.string().describe('ステークホルダー名'),
      ...stakeholderFields,
    },
    wrap(({ projectId, ...body }) => call('POST', `/projects/${projectId}/stakeholders`, { body })),
  );

  server.tool(
    'stakeholder_update',
    'ステークホルダーを部分更新する（渡した項目だけ変わる。null で空に戻す）。',
    {
      id: z.string().describe('ステークホルダーID'),
      name: z.string().optional().describe('ステークホルダー名'),
      ...stakeholderFields,
    },
    wrap(({ id, ...body }) => call('PATCH', `/stakeholders/${id}`, { body })),
  );

  server.tool(
    'stakeholder_domain_assign',
    'ステークホルダーの担当領域（サブプロジェクト×RACI）をまるごと置き換える。' +
      'プロジェクト全体の割当一覧は record_list（type=stakeholder_assignment）。',
    {
      id: z.string().describe('ステークホルダーID'),
      items: z
        .array(
          z.object({
            subProjectId: z.string().describe('サブプロジェクト（領域）ID'),
            raci: z.enum(['R', 'A', 'C', 'I']).describe('RACI（R=実行 / A=説明責任 / C=協議 / I=報告）'),
          }),
        )
        .describe('割当一覧（既存はまるごと置き換え）'),
    },
    wrap(({ id, items }) => call('PUT', `/stakeholders/${id}/domain-assignments`, { body: { items } })),
  );
}
