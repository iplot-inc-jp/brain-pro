/** 「背景・目的」の表に入れる候補。AI の提案と、固定の記入例。 */

import { api } from './api';
import { CRITERION_FIELDS, GOAL_FIELDS, RESOURCE_FIELDS, RESOURCE_STATES, type CharterDetails, type CharterTable } from './charter-details';
import { CHARTER_LISTS } from './charter-lists';
import type { KnownItem } from './known-items';

/** resources は、人・もの・金の3つをまとめて */
export type CharterSuggestTarget = 'outcome' | 'goals' | 'criteria' | 'resources';

export interface CharterCandidate {
  table: CharterTable;
  /** 登録済みの行の空欄を埋めるなら、その行の id */
  rowId: string | null;
  values: Record<string, string | string[]>;
  reason?: string | null;
  evidence?: { label: string; text: string }[];
}

export interface CharterSuggestResult {
  suggestions: CharterCandidate[];
  /** 記録から見つかったが、前に削除した行 */
  known: KnownItem[];
  sources: { label: string; count: number }[];
}

/** AI で候補を出す（保存はしない）。 */
export const suggestCharterRows = (projectId: string, target: CharterSuggestTarget, focus: string, signal?: AbortSignal) =>
  api<CharterSuggestResult>(`/projects/${projectId}/charter/suggest`, {
    method: 'POST',
    body: JSON.stringify({ target, ...(focus.trim() && { focus: focus.trim() }) }),
    signal,
  });

type Column = { key: string; label: string };
const OUTCOME = CHARTER_LISTS.find(({ key }) => key === 'outcome')!;

/** 候補を出す表ごとの、名前・列・分け方。1つ目の列が、候補の名前になる */
export const SUGGEST_TARGETS: Record<CharterSuggestTarget, { label: string; columns: readonly Column[]; groups: readonly { table: CharterTable; label: string }[] }> = {
  outcome: { label: OUTCOME.label, columns: OUTCOME.fields, groups: [{ table: 'outcome', label: '' }] },
  goals: { label: '数値目標', columns: GOAL_FIELDS, groups: [{ table: 'goals', label: '' }] },
  criteria: { label: '成功基準', columns: CRITERION_FIELDS, groups: [{ table: 'criteria', label: '' }] },
  resources: {
    label: '人・もの・金のGAP',
    columns: [{ key: 'topic', label: '項目' }, ...RESOURCE_STATES],
    groups: RESOURCE_FIELDS.map(({ key, label }) => ({ table: key, label })),
  },
};

export const rowsOfTable = (details: CharterDetails, table: CharterTable): ({ id: string } & Record<string, unknown>)[] =>
  table === 'goals'
    ? details.purpose.goals
    : table === 'criteria'
      ? details.success.criteria
      : table === 'scope'
        ? details.scope
        : table === 'people' || table === 'assets' || table === 'money'
          ? details.resources[table]
          : details.lists[table];

/** よくあるテーマの記入例。現在値・目標値・期限は、案件ごとに違うので空けておく。 */
export const CHARTER_EXAMPLES: Partial<Record<CharterSuggestTarget, readonly { theme: string; values: Record<string, string> }[]>> = {
  outcome: [
    { theme: '転記', values: { item: '一度入力した内容が、次の業務の画面にそのまま表示される', note: '打ち直しがなくなる' } },
    { theme: 'ミス', values: { item: '入力した時点で誤りが分かり、その場で修正できる', note: '差し戻しと修正の時間が減る' } },
    { theme: '時間', values: { item: '依頼を受けた日のうちに、回答まで終えられる', note: '相手を待たせずに済む' } },
    { theme: '納期', values: { item: '遅れそうな案件が、納期の前に分かる', note: '早めに手を打てる' } },
    { theme: '在庫', values: { item: '在庫の数が、どの拠点からもすぐに分かる', note: '余分な発注と欠品が減る' } },
    { theme: '問合せ', values: { item: '進み具合を、担当者に聞かずに確認できる', note: '問合せの対応時間が減る' } },
    { theme: '属人化', values: { item: '担当者が不在でも、他の人が同じ手順で進められる', note: '特定の人に業務が集中しない' } },
    { theme: '費用', values: { item: '費用の内訳を、案件ごとに確認できる', note: '見直す費用を選べる' } },
  ],
  goals: [
    { theme: '転記', values: { goal: '入力にかかる時間を減らす', metric: '1件あたりの入力時間（分）' } },
    { theme: 'ミス', values: { goal: 'ミスを減らす', metric: '月のミスの件数' } },
    { theme: '時間', values: { goal: '依頼から回答までを短くする', metric: '受付から回答までの平均日数' } },
    { theme: '納期', values: { goal: '納期の遅れを減らす', metric: '月の遅延件数' } },
    { theme: '在庫', values: { goal: '在庫を減らす', metric: '月末の在庫金額' } },
    { theme: '問合せ', values: { goal: '社内の問合せを減らす', metric: '週の問合せ件数' } },
    { theme: '属人化', values: { goal: '対応できる人を増やす', metric: '1人で最後まで対応できる人数' } },
    { theme: '定着', values: { goal: '利用を定着させる', metric: '週に1回以上使用した人の割合' } },
    { theme: '費用', values: { goal: '費用を減らす', metric: '年間の費用' } },
  ],
  criteria: [
    { theme: '転記', values: { criterion: '同じ内容を2回以上入力する作業がない', method: '業務フローに沿って、担当者と確認する' } },
    { theme: 'ミス', values: { criterion: 'ミスの件数が目標値以下の月が、3か月続いている', method: '毎月の集計表で確認する' } },
    { theme: '時間', values: { criterion: '依頼から回答までの日数が、目標値以下になっている', method: '受付日と回答日の記録で確認する' } },
    { theme: '納期', values: { criterion: '納期遅れの件数が、目標値以下になっている', method: '納期と実際の完了日を比べる' } },
    { theme: '在庫', values: { criterion: '画面の在庫数と、実際の数が一致している', method: '棚卸しの結果と比べる' } },
    { theme: '属人化', values: { criterion: '2人以上が、手順書だけを見て業務を終えられる', method: '担当以外の人に実際に行ってもらう' } },
    { theme: '定着', values: { criterion: '対象の全員が、週に1回以上使用している', method: '利用の記録で確認する' } },
    { theme: '継続', values: { criterion: '稼働後の1か月間、業務が止まっていない', method: '障害の記録で確認する' } },
    { theme: '費用', values: { criterion: '年間の費用が、目標値以下になっている', method: '会計の集計で確認する' } },
  ],
};
