/**
 * PM（プロジェクト憲章/KPI/導入状況/変更履歴）
 */

import { z } from 'zod';
import { wrap } from '../lib/api.mjs';

// 「背景・目的」ページの小項目（details）。渡した項目だけ変わり、null か '' でその項目を空に戻す。
const text = (label) => z.string().nullable().optional().describe(label);
const rows = (label, cells) =>
  z
    .array(
      z
        .object({
          id: z.string().optional().describe('行のID。charter_get で得た値を渡すとその行を直す。省略すると新しい行を足す'),
          deleted: z.boolean().optional().describe('true でこの行を削除する（id が必要）。削除した行は charter_get の details.deleted に残り、false を渡すと元に戻る'),
          after: z.string().optional().describe('新しい行を、この ID の行のすぐ下に入れる。省略すると末尾'),
          ...cells,
        })
        .strict(),
    )
    .optional()
    .describe(label);
const states = (label) =>
  z
    .object({
      rows: rows('1行に1つの項目。いま → めざす姿 → 差 を同じ行に並べる', {
        topic: text('項目（例: 体制、在庫のシステム、初期費用）'),
        asis: text('ASIS（いまの状態）'),
        tobe: text('TOBE（めざす状態）'),
        gap: text('GAP（ASIS と TOBE の差）'),
        gapItemIds: z
          .array(z.string())
          .nullable()
          .optional()
          .describe('つながる GAP 一覧の項目（gap の id）。渡すと並びごと入れ替わる。[] か null で外す'),
      }),
    })
    .strict()
    .optional()
    .describe(label);

const listRows = (label, note) =>
  rows(`${label}。1行に1件`, {
    topic: text('区分（backgroundSummary・environment・purposeSummary・successSummary だけで使う）'),
    timing: text('時期（trigger だけで使う）。2026/04 や 2026/04〜2026/06 の形か、文章'),
    item: text('内容'),
    note: text(note ?? '補足（backgroundSummary・trigger・purposeSummary・successSummary では使わない）'),
  });
const charterLists = z
  .object({
    backgroundSummary: listRows('背景のまとめ'),
    trigger: listRows('きっかけ・経緯'),
    environment: listRows('外部環境の変化（市場・法令・取引先）', '影響'),
    problem: listRows('現在の課題と影響', '影響'),
    whyNow: listRows('今取り組む理由', '取り組まない場合の影響'),
    purposeSummary: listRows('目的のまとめ'),
    strategy: listRows('会社の方針・経営目標', 'このプロジェクトとの関連'),
    outcome: listRows('このプロジェクトで実現すること', '効果'),
    successSummary: listRows('成功基準のまとめ'),
  })
  .strict();

const charterDetails = z
  .object({
    background: z
      .object({
        trigger: text('きっかけ・経緯'),
        environment: text('外部環境の変化（市場・法令・取引先）'),
        problem: text('いま困っていることと影響'),
        whyNow: text('なぜ今やるのか（やらないとどうなるか）'),
      })
      .strict()
      .optional()
      .describe('背景の小項目'),
    purpose: z
      .object({
        strategy: text('会社の方針・経営目標とのつながり'),
        outcome: text('このプロジェクトで実現すること'),
        goals: rows('測れる目標の表', {
          goal: text('目標'),
          metric: text('指標'),
          current: text('いまの値'),
          target: text('目指す値'),
          due: text('時期。月なら 2026/04〜2026/06、日なら 2026/04/01〜2026/04/30。1つだけでも、文章でもよい'),
        }),
      })
      .strict()
      .optional()
      .describe('目的の小項目と測れる目標'),
    success: z
      .object({
        criteria: rows('成功基準の表', {
          criterion: text('基準'),
          method: text('確かめ方'),
          judgeIds: z
            .array(z.string())
            .nullable()
            .optional()
            .describe('判定する人（stakeholder_list の id）。渡すと並びごと入れ替わる。[] か null で外す'),
          judge: text('判定する人のうち、ステークホルダーに登録していない相手'),
          timing: text('時期。月なら 2026/04〜2026/06、日なら 2026/04/01〜2026/04/30。1つだけでも、文章でもよい'),
        }),
      })
      .strict()
      .optional()
      .describe('成功基準の表'),
    resources: z
      .object({
        people: states('人（体制・人数・スキル・役割）'),
        assets: states('もの（設備・システム・道具・情報）'),
        money: states('金（費用・売上・投資・予算）'),
      })
      .strict()
      .optional()
      .describe('会社としての 人・もの・金。1つの行に詰め込まず、項目ごとに行を分ける'),
    scope: z
      .object({
        items: rows('スコープの表。1行に1つの項目', {
          kind: z.enum(['IN', 'OUT']).optional().describe('IN=実施すること / OUT=対象外。省略すると IN'),
          item: text('項目（例: 在庫の業務、販売管理）'),
          note: text('内容・理由'),
          requirementIds: z
            .array(z.string())
            .nullable()
            .optional()
            .describe('つながる要求（requirement_list の id）。渡すと並びごと入れ替わる。[] か null で外す'),
          gapItemIds: z
            .array(z.string())
            .nullable()
            .optional()
            .describe('つながる GAP 一覧の項目（gap の id）。渡すと並びごと入れ替わる。[] か null で外す'),
        }),
      })
      .strict()
      .optional()
      .describe('スコープ（実施することと対象外）'),
    lists: charterLists
      .optional()
      .describe('まとめと小項目のリスト。画面ではこちらが基本。前からの文章（background・purpose・successCriteria と、details の background・purpose の文章）を移すときは、リストに足し、元の文章を null にする'),
  })
  .strict();

// 文字列・数値・ID は null で空に戻せる。
const kpiFields = {
  category: z
    .enum(['BUSINESS', 'AI_QUALITY'])
    .optional()
    .describe('KPIカテゴリ（BUSINESS=業務KPI / AI_QUALITY=AI精度KPI）'),
  flowId: z.string().nullable().optional().describe('紐づく業務フローID（業務KPI向け）'),
  asisFlowId: z.string().nullable().optional().describe('比較元の ASIS フローID'),
  tobeFlowId: z.string().nullable().optional().describe('比較先の TOBE フローID'),
  systemId: z.string().nullable().optional().describe('紐づくシステムID（AI精度KPI向け）'),
  description: z.string().nullable().optional().describe('説明'),
  definition: z.string().nullable().optional().describe('KPI定義（計算式など）'),
  unit: z.string().nullable().optional().describe('単位（例: %, 件, 時間）'),
  baselineValue: z.number().nullable().optional().describe('ベースライン値'),
  targetValue: z.number().nullable().optional().describe('目標値'),
  currentValue: z.number().nullable().optional().describe('現在値'),
  direction: z
    .enum(['INCREASE', 'DECREASE', 'MAINTAIN'])
    .optional()
    .describe('改善方向（INCREASE=増やす / DECREASE=減らす / MAINTAIN=維持）'),
  frequency: z
    .enum(['DAILY', 'WEEKLY', 'MONTHLY', 'QUARTERLY'])
    .optional()
    .describe('測定頻度'),
  measurementMethod: z.string().nullable().optional().describe('測定方法'),
  ownerRoleId: z.string().nullable().optional().describe('オーナーロールID'),
  smartSpecific: z.number().min(0).max(5).nullable().optional().describe('SMART採点: 具体的か（0〜5）'),
  smartMeasurable: z.number().min(0).max(5).nullable().optional().describe('SMART採点: 測れるか（0〜5）'),
  smartAchievable: z.number().min(0).max(5).nullable().optional().describe('SMART採点: 達成できるか（0〜5）'),
  smartRelevant: z.number().min(0).max(5).nullable().optional().describe('SMART採点: 目的に合うか（0〜5）'),
  smartTimeBound: z.number().min(0).max(5).nullable().optional().describe('SMART採点: 期限があるか（0〜5）'),
  smartComment: z.string().nullable().optional().describe('SMART採点のコメント'),
  status: z.enum(['DRAFT', 'ACTIVE', 'ARCHIVED']).optional().describe('ステータス'),
  order: z.number().optional().describe('並び順'),
};

export function registerTools(server, call) {
  server.tool(
    'charter_get',
    'プロジェクト憲章を取得する（未作成なら null）。',
    {
      projectId: z.string().describe('プロジェクトID'),
    },
    wrap(({ projectId }) => call('GET', `/projects/${projectId}/charter`)),
  );

  server.tool(
    'charter_upsert',
    'プロジェクト憲章（画面の「背景・目的」）を upsert する。まとめと小項目は details.lists に1件1行で書く（background / purpose / successCriteria は、前からの「まとめ」の文章）。数値目標・成功基準・スコープの表と、人もの金の行も details に入れる。渡した項目だけ変わり、null で空に戻す。',
    {
      projectId: z.string().describe('プロジェクトID'),
      background: z.string().nullable().optional().describe('背景のまとめ'),
      purpose: z.string().nullable().optional().describe('目的のまとめ'),
      successCriteria: z.string().nullable().optional().describe('成功基準のまとめ'),
      scopeIn: z.string().nullable().optional().describe('範囲の文章。1件ずつ書くときは details.scope.items を使う'),
      scopeOut: z.string().nullable().optional().describe('対象外の文章。1件ずつ書くときは details.scope.items を使う'),
      budgetNote: z.string().nullable().optional().describe('予算の補足。金額は、ロードマップのフェーズごとに持つ（record_update の roadmap_phase に budget を渡す）'),
      approverStakeholderId: z.string().nullable().optional().describe('承認者ステークホルダーID'),
      sponsorStakeholderId: z.string().nullable().optional().describe('スポンサーステークホルダーID'),
      details: charterDetails
        .nullable()
        .optional()
        .describe('小項目・表・人もの金の行。渡した項目だけ変わる。null を渡すと details 全部が空になる'),
    },
    wrap(({ projectId, ...body }) => call('PUT', `/projects/${projectId}/charter`, { body })),
  );

  server.tool(
    'charter_suggest',
    '「背景・目的」の表に入れる候補を AI で出す。背景・目的に書いてある内容と、制約・GAP・要求・KPI・ロードマップ・ナレッジ・議事録を読み、根拠つきで返す。保存はしない。' +
      '候補の rowId が null なら新しい行、id があれば、その行の空欄を埋める案。採用するものは charter_upsert で、values を details の同じ表（outcome は lists.outcome、goals は purpose.goals、criteria は success.criteria、people / assets / money は resources の rows）に行として渡す。' +
      '値の末尾の「（案）」は、記録に無く AI が考えた値なので、人に確認してから入れる。Brain Pro に設定された AI の鍵を使い、1〜2分かかることがある。',
    {
      projectId: z.string().describe('プロジェクトID'),
      target: z
        .enum(['outcome', 'goals', 'criteria', 'resources'])
        .describe('outcome=実現すること / goals=数値目標 / criteria=成功基準の表 / resources=人・もの・金（GAP を含む）'),
      focus: z.string().optional().describe('重視してほしいこと'),
    },
    wrap(({ projectId, ...body }) => call('POST', `/projects/${projectId}/charter/suggest`, { body })),
  );

  server.tool(
    'kpi_list',
    'KPI一覧を取得する（category / flowId / systemId でフィルタ可）。業務KPI×AI精度KPIの両方を扱う。',
    {
      projectId: z.string().describe('プロジェクトID'),
      category: z.enum(['BUSINESS', 'AI_QUALITY']).optional().describe('カテゴリフィルタ'),
      flowId: z.string().optional().describe('業務フローIDフィルタ'),
      systemId: z.string().optional().describe('システムIDフィルタ'),
    },
    wrap(({ projectId, ...query }) => call('GET', `/projects/${projectId}/kpis`, { query })),
  );

  server.tool(
    'kpi_create',
    'KPIを作成する（業務KPI / AI精度KPI）。測定対象の情報種別は record_links_set（type=kpi_information_types）で設定。',
    {
      projectId: z.string().describe('プロジェクトID'),
      name: z.string().describe('KPI名'),
      ...kpiFields,
    },
    wrap(({ projectId, ...body }) => call('POST', `/projects/${projectId}/kpis`, { body })),
  );

  server.tool(
    'kpi_update',
    'KPIを部分更新する（渡した項目だけ変わる。null で空に戻す）。',
    {
      id: z.string().describe('KPI ID'),
      name: z.string().optional().describe('KPI名'),
      ...kpiFields,
    },
    wrap(({ id, ...body }) => call('PATCH', `/kpis/${id}`, { body })),
  );

  server.tool(
    'kpi_generate',
    'KPI の案を AI に作らせて、下書き（DRAFT）として保存する。直すのは kpi_update、いらないものは record_delete の type=kpi。' +
      '登録済み・削除済みの KPI と同じものは保存せず、戻り値の known に入る。' +
      'AI の料金がかかる。',
    {
      projectId: z.string().describe('プロジェクトID'),
      category: z.enum(['BUSINESS', 'AI_QUALITY']).describe('BUSINESS=業務の改善を測る / AI_QUALITY=AI の精度や品質を測る'),
      informationTypeIds: z.array(z.string()).describe('測る対象の情報種別ID（information_type_list で調べる）'),
      flowId: z.string().optional().describe('対象の業務フローID'),
      systemId: z.string().optional().describe('対象のシステムID'),
      instructions: z.string().optional().describe('AI への指示'),
      count: z.number().int().min(1).max(20).optional().describe('作る数（既定 5）'),
    },
    wrap(({ projectId, ...body }) => call('POST', `/projects/${projectId}/kpis/generate`, { body })),
  );

  server.tool(
    'adoption_status_list',
    '導入状況（定着度）一覧を取得する（ステークホルダー×システム）。',
    {
      projectId: z.string().describe('プロジェクトID'),
    },
    wrap(({ projectId }) => call('GET', `/projects/${projectId}/adoption-statuses`)),
  );

  server.tool(
    'adoption_status_upsert',
    '導入状況を upsert する（(projectId, stakeholderId, systemId) で一意。定着段階・阻害要因・次アクション）。',
    {
      projectId: z.string().describe('プロジェクトID'),
      stakeholderId: z.string().describe('ステークホルダーID'),
      systemId: z.string().nullable().optional().describe('対象システムID（null/省略 = プロジェクト全体）'),
      stage: z
        .enum(['NOT_STARTED', 'INFORMED', 'TRAINED', 'TRIAL', 'LIVE', 'ESTABLISHED'])
        .optional()
        .describe('定着度（未着手/説明済/トレーニング済/試行中/本番利用/定着）'),
      blockers: z.string().nullable().optional().describe('阻害要因'),
      nextAction: z.string().nullable().optional().describe('次のアクション'),
      note: z.string().nullable().optional().describe('メモ'),
      lastContactAt: z.string().nullable().optional().describe('最終接触日時（ISO 8601）'),
    },
    wrap(({ projectId, ...body }) =>
      call('PUT', `/projects/${projectId}/adoption-statuses/upsert`, { body }),
    ),
  );

  server.tool(
    'change_log_list',
    'プロジェクトの変更履歴（操作履歴・監査ログ。リクエストbody含む）を新しい順で取得する。' +
      '誰が何をいつ変えたかを記録。閲覧は会社管理者（org OWNER/ADMIN）・全体管理者（super-admin）のみ。一般メンバーは 403。',
    {
      projectId: z.string().describe('プロジェクトID'),
      limit: z
        .number()
        .int()
        .optional()
        .describe('取得件数（1〜300、既定 100）'),
    },
    wrap(({ projectId, limit }) =>
      call('GET', `/projects/${projectId}/change-logs`, { query: { limit } }),
    ),
  );
}
