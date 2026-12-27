// リスク画面の見せ方（期限の読み取り・「いま見るもの」・ふだんの言葉での説明）。純粋関数だけを置く。

import {
  riskLifecycle,
  riskScore,
  scoreBand,
  type Risk,
  type RiskInput,
  type RiskSign,
  type RiskSuggestion,
  type ScoreBand,
} from './risks';

/** 大きさ（起きやすさ × 影響）の呼び方。 */
export const SIZE_LABELS: Record<ScoreBand, string> = { high: '大', mid: '中', low: '小' };

export const PROBABILITY_OPTIONS = [
  { value: '1', label: '1 ほとんど起きない' },
  { value: '2', label: '2 あまり起きない' },
  { value: '3', label: '3 半々' },
  { value: '4', label: '4 起きやすい' },
  { value: '5', label: '5 ほぼ起きる' },
];

export const IMPACT_OPTIONS = [
  { value: '1', label: '1 ほぼ影響なし' },
  { value: '2', label: '2 少しの手直し' },
  { value: '3', label: '3 一部が遅れる' },
  { value: '4', label: '4 計画の見直しが必要' },
  { value: '5', label: '5 プロジェクトが止まる' },
];

/** 対応のしかた（PMBOK の対応戦略）を、ふだんの言葉で説明する。 */
export const STRATEGY_HINTS: Record<string, string> = {
  回避: '原因をなくす・やり方を変える',
  転嫁: '契約や保険で、ほかに引き受けてもらう',
  軽減: '起きにくくする・影響を小さくする',
  受容: '備えだけして、受け入れる',
  活用: '確実に起こす',
  共有: '協力先と分け合う',
  強化: '起きやすくする・効果を大きくする',
};

/**
 * 期限（自由記入）を日付として解釈する。対応形式:
 * YYYY/M/D・YYYY-M-D・YYYY.M.D・YYYY年M月D日・M/D（年なしは今年と解釈）。
 * 解釈できなければ null（プレーン表示にフォールバック）。
 */
function parseDeadline(raw: string | null | undefined): Date | null {
  const s = (raw ?? '').trim();
  if (!s) return null;
  const ymd = s.match(/^(\d{4})[/\-.年](\d{1,2})[/\-.月](\d{1,2})日?/);
  if (ymd) {
    return buildLocalDate(Number(ymd[1]), Number(ymd[2]), Number(ymd[3]));
  }
  // 年なし M/D。「6/15まで」のような後続テキストも許容（YYYY形式と同じ寛容さ）。
  const md = s.match(/^(\d{1,2})[/\-.月](\d{1,2})日?(?=\D|$)/);
  if (md) {
    const year = new Date().getFullYear();
    const date = buildLocalDate(year, Number(md[1]), Number(md[2]));
    if (!date) return null;
    // 年境界の救済: 半年以上過去なら来年の日付と解釈する
    // （例: 12月に「1/15」と書いたものを今年扱いにして誤超過にしない）。
    const today = new Date();
    const diffDays = (date.getTime() - today.getTime()) / 86_400_000;
    if (diffDays < -183) {
      return buildLocalDate(year + 1, Number(md[1]), Number(md[2]));
    }
    return date;
  }
  return null;
}

function buildLocalDate(y: number, m: number, d: number): Date | null {
  if (m < 1 || m > 12 || d < 1 || d > 31) return null;
  const date = new Date(y, m - 1, d);
  if (Number.isNaN(date.getTime())) return null;
  // 2/31 のような存在しない日付が Date のロールオーバーで別日に化けるのを弾く
  if (
    date.getFullYear() !== y ||
    date.getMonth() !== m - 1 ||
    date.getDate() !== d
  ) {
    return null;
  }
  return date;
}

export type DeadlineUrgency = 'overdue' | 'soon' | 'normal';

/** 期限の緊急度: 超過=overdue / 7日以内=soon / それ以外=normal。読めなければ null。 */
export function deadlineUrgency(
  raw: string | null | undefined,
  now: Date = new Date(),
): DeadlineUrgency | null {
  const d = parseDeadline(raw);
  if (!d) return null;
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const diffDays = Math.round((d.getTime() - today.getTime()) / 86_400_000);
  if (diffDays < 0) return 'overdue';
  if (diffDays <= 7) return 'soon';
  return 'normal';
}

/**
 * 期限（自由記入）のソート用文字列。日付として解釈できれば YYYY-MM-DD
 * （ゼロ埋めで文字列比較＝日付順になる）、できなければ生テキストのまま。
 * 全値を文字列に揃えることで比較順序の一貫性を保つ。
 */
export function deadlineSortValue(raw: string | null | undefined): string {
  const s = (raw ?? '').trim();
  if (!s) return '';
  const d = parseDeadline(s);
  if (!d) return s;
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${d.getFullYear()}-${mm}-${dd}`;
}

/** 対応策。対応計画を優先し、なければ昔の「対応策」の欄を使う。 */
export const riskPlan = (risk: Pick<Risk, 'responsePlan' | 'countermeasure'>): string =>
  risk.responsePlan?.trim() || risk.countermeasure?.trim() || '';

export interface RiskAttention {
  key: 'occurred' | 'overdue' | 'noPlan' | 'noOwner' | 'unscored';
  label: string;
  ids: string[];
}

/** 「いま見るもの」。終わっていないリスクから、手を打つ必要があるものを理由ごとに集める（0件の理由は出さない）。 */
export function riskAttention(risks: readonly Risk[], now: Date = new Date()): RiskAttention[] {
  const open = risks.filter((r) => riskLifecycle(r) !== 'CLOSED');
  const score = (r: Risk) => riskScore(r.probabilityScore, r.impactScore);
  const rules: Array<[RiskAttention['key'], string, (r: Risk) => boolean]> = [
    ['occurred', 'もう起きている', (r) => riskLifecycle(r) === 'OCCURRED'],
    ['overdue', '期限を過ぎている', (r) => deadlineUrgency(r.deadline, now) === 'overdue'],
    [
      'noPlan',
      '大きいのに、対応策がない',
      (r) => {
        const s = score(r);
        return s !== null && scoreBand(s) === 'high' && !riskPlan(r);
      },
    ],
    ['noOwner', '担当が決まっていない', (r) => !r.ownerStakeholderId && !r.owner?.trim()],
    ['unscored', '大きさをまだ見積もっていない', (r) => score(r) === null],
  ];
  return rules
    .map(([key, label, match]) => ({ key, label, ids: open.filter(match).map((r) => r.id) }))
    .filter((item) => item.ids.length > 0);
}

const REVIEW_DAYS = 7;

/** 週1回の見直しがまだのもの。登録したばかりのものは、7日たってから数える。 */
export function needsReview(risk: Risk, now: Date = new Date()): boolean {
  const seen = risk.reviewedAt ?? risk.createdAt;
  return (
    riskLifecycle(risk) !== 'CLOSED' &&
    !!seen &&
    now.getTime() - new Date(seen).getTime() >= REVIEW_DAYS * 86_400_000
  );
}

/** 大きさ・対応のしかた・対応策のどれかが空いているもの（API の空欄の判定と同じ）。 */
export const hasBlank = (risk: Risk): boolean =>
  riskLifecycle(risk) !== 'CLOSED' &&
  !!risk.event?.trim() &&
  (riskScore(risk.probabilityScore, risk.impactScore) === null || !risk.strategy?.trim() || !riskPlan(risk));

/** 自動の点検で見つけた兆しを、登録する内容にする。 */
export function signToInput({ key, title, count, items, risk }: RiskSign, order: number): RiskInput {
  return {
    ...risk,
    type: 'リスク',
    riskType: 'THREAT',
    lifecycle: 'IDENTIFIED',
    order,
    signKey: key,
    note: [
      `自動の点検：${title}${count ? `（${count}件）` : ''}`,
      ...items.map((item) => `・${item.text}`),
      ...(count > items.length ? [`ほか${count - items.length}件`] : []),
    ].join('\n'),
  };
}

/** AI の候補を、登録する内容にする。根拠は備考に残す（あとから確かめられるように）。 */
/** 候補の画面で、自分で書いて足したもの。大きさや対応策は、登録したあとに決める。 */
export const ownSuggestion = (event: string): RiskSuggestion => ({
  event,
  reason: null,
  evidence: [],
  riskType: 'THREAT',
  categoryId: null,
  probabilityScore: null,
  impactScore: null,
  strategy: null,
  responsePlan: null,
  contingencyPlan: null,
  trigger: null,
  ownerStakeholderId: null,
});

export function suggestionToInput(
  { reason, evidence, ...risk }: RiskSuggestion,
  order?: number,
  /** 会議の記録から拾ったときの、会議の名前と日付 */
  meeting?: string,
): RiskInput {
  return {
    ...risk,
    type: 'リスク',
    lifecycle: 'IDENTIFIED',
    order,
    // 自分で足したもの（根拠も理由もない）には、備考を付けない
    note:
      evidence.length || reason
        ? [
            ...(meeting ? [`会議：${meeting}`] : []),
            ...(reason ? [`理由：${reason}`] : []),
            '根拠：',
            ...evidence.map((e) => `・${e.label}「${e.text}」`),
          ].join('\n')
        : null,
  };
}
