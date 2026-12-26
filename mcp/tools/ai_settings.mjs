/**
 * AI設定（プロンプト・モデル）と AI使用量
 *
 * プロンプトは機能ごとに key を持ち、変更のたびに新しい版として保存される（前の版は履歴に残る）。
 * 会社の標準（organizationId）を変えると、独自に変えていないプロジェクトが次の実行から合わせる。
 */

import { z } from 'zod';
import { wrap } from '../lib/api.mjs';

const projectId = z.string().describe('プロジェクトID');
const key = z.string().describe('プロンプトの key（ai_prompt_get を key 省略で呼ぶと一覧できる。例: flow-from-text）');

const systemPrompt = z.string().min(1).max(20000).optional().describe('プロンプト本文（20,000文字まで）');
const note = z.string().max(200).optional().describe('変えた理由（履歴に残る）');

export function registerTools(server, call) {
  server.tool(
    'ai_prompt_get',
    'AI機能ごとのプロンプトとモデルの設定を取得する。key を省略すると全機能の一覧（いまのモデル・版・使う画面・' +
      '独自に変えたか・直近30日の回数と概算費用・選べるモデル allowedModels）、指定するとその機能の本文・変更履歴・標準を返す。',
    { projectId, key: key.optional() },
    wrap(({ projectId: id, key: promptKey }) =>
      promptKey
        ? call('GET', `/projects/${id}/prompts/${encodeURIComponent(promptKey)}`)
        : call('GET', `/projects/${id}/prompts`, { query: { usage: 1 } }),
    ),
  );

  server.tool(
    'ai_prompt_update',
    'AI機能のモデルと本文のどちらか、または両方を変更する。渡した項目だけが変わり、新しい版として保存される。',
    {
      projectId,
      key,
      model: z.string().optional().describe('モデルID（ai_prompt_get の allowedModels から選ぶ）'),
      systemPrompt,
      note,
    },
    wrap(({ projectId: id, key: promptKey, ...body }) =>
      call('PUT', `/projects/${id}/prompts/${encodeURIComponent(promptKey)}`, { body }),
    ),
  );

  server.tool(
    'ai_prompt_reset',
    'AI機能のモデルと本文を、会社の標準（決めていなければ、はじめの設定）に戻す。それまでの版は履歴に残る。',
    { projectId, key },
    wrap(({ projectId: id, key: promptKey }) =>
      call('POST', `/projects/${id}/prompts/${encodeURIComponent(promptKey)}/reset`),
    ),
  );

  const organizationId = z.string().describe('会社ID（会社の管理者だけが使える）');

  server.tool(
    'ai_standard_get',
    'AI機能ごとのモデルとプロンプトの、会社の標準を取得する。key を省略すると全機能の一覧（使う画面・使用量・' +
      '独自に変えているプロジェクトつき）、指定するとその機能の本文と変更履歴を返す。',
    { organizationId, key: key.optional() },
    wrap(({ organizationId: id, key: promptKey }) =>
      promptKey
        ? call('GET', `/organizations/${id}/prompts/${encodeURIComponent(promptKey)}`)
        : call('GET', `/organizations/${id}/prompts`),
    ),
  );

  server.tool(
    'ai_standard_update',
    '会社の標準のモデルと本文のどちらか、または両方を変更する。独自に変えていないプロジェクトは、次の実行から新しい標準で動く。' +
      '前の版に戻すときは、ai_standard_get の history にあるその版の model と systemPrompt を渡す。',
    {
      organizationId,
      key,
      model: z.string().optional().describe('モデルID（ai_standard_get の allowedModels から選ぶ）'),
      systemPrompt,
      note,
    },
    wrap(({ organizationId: id, key: promptKey, ...body }) =>
      call('PUT', `/organizations/${id}/prompts/${encodeURIComponent(promptKey)}`, { body }),
    ),
  );

  server.tool(
    'ai_standard_reset',
    '会社の標準を、はじめの設定に戻す（新しい版として保存する。それまでの版は履歴に残る）。',
    { organizationId, key },
    wrap(({ organizationId: id, key: promptKey }) =>
      call('POST', `/organizations/${id}/prompts/${encodeURIComponent(promptKey)}/reset`),
    ),
  );

  server.tool(
    'llm_usage_get',
    'プロジェクトのAI使用量を取得する（モデル別・機能別のトークン数と概算コスト）。',
    {
      projectId,
      period: z.enum(['month', 'all']).optional().describe('month=今月（既定） / all=全期間'),
    },
    wrap(({ projectId: id, period }) => call('GET', `/projects/${id}/llm-usage`, { query: { period } })),
  );
}
