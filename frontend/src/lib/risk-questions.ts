// 「質問に答えて見つける」の質問と、答えから作るリスクの候補。AI は使わない。
// どの質問も「はい」が良い状態になる聞き方にする。

import type { RiskCategory, RiskInput } from './risks';

export type RiskAnswer = 'yes' | 'no' | 'unknown';
export const RISK_ANSWERS: { value: RiskAnswer; label: string }[] = [
  { value: 'yes', label: 'はい' },
  { value: 'no', label: 'いいえ' },
  { value: 'unknown', label: 'わからない' },
];

export interface RiskQuestion {
  key: string;
  question: string;
  hint: string;
  categoryName: string;
  risk: Required<Pick<RiskInput, 'event' | 'impactScore' | 'strategy' | 'responsePlan' | 'contingencyPlan' | 'trigger'>>;
}

export const RISK_QUESTIONS: RiskQuestion[] = [
  {
    key: 'goal',
    question: '「何がどうなれば成功か」を、1文で説明できますか？',
    hint: '例：見積にかかる時間が、3日から1日になる',
    categoryName: 'スコープ',
    risk: {
      event: '成功の基準があいまいなため、終わったかどうかで、あとでもめるおそれがある',
      impactScore: 4, strategy: '回避',
      responsePlan: '成功の条件を数値を含む1文で書き、最終決定者の確認を受ける。',
      contingencyPlan: '達成済みの項目を一覧にし、残りを次の段階に分けるか相談する。',
      trigger: '関係者に成功の基準を聞くと、人によって回答が異なる',
    },
  },
  {
    key: 'decider',
    question: '最終決定者は、1人に決まっていますか？',
    hint: '意見が割れたときに「これでいく」と言える人',
    categoryName: 'ステークホルダー',
    risk: {
      event: '最後に決める人がはっきりしないため、意見が割れたときに止まるおそれがある',
      impactScore: 4, strategy: '回避',
      responsePlan: '決定事項の種類ごとに、最終決定者を1人ずつ書き出し、本人に確認する。',
      contingencyPlan: '決定できない事項を一覧にし、依頼元の責任者に決定者の指名を依頼する。',
      trigger: '同じ議題が、2回続けて次の会議に持ち越される',
    },
  },
  {
    key: 'scope',
    question: '「今回の対象外」を書いた資料がありますか？',
    hint: '次の段階で実施すること、対象外の部署や業務など',
    categoryName: 'スコープ',
    risk: {
      event: 'やらないことを決めていないため、要望が増え続け、期限と費用が合わなくなるおそれがある',
      impactScore: 4, strategy: '回避',
      responsePlan: '対象外の事項を5つ書き出し、依頼者と合意する。新しい要望の受付方法も決める。',
      contingencyPlan: '増えた要望に優先順位を付け、今回と次回に分けて合意する。',
      trigger: '予定外の要望が、1週間に3件以上発生する',
    },
  },
  {
    key: 'buffer',
    question: '日程に、遅延に備えた予備日がありますか？',
    hint: '全体の1割くらいが目安。3か月なら10日ほど',
    categoryName: 'スケジュール',
    risk: {
      event: '日程に空きがないため、1つの遅れが全体の遅れになるおそれがある',
      impactScore: 4, strategy: '軽減',
      responsePlan: '遅れると全体が止まる作業を3つ選び、その後ろに予備日を設ける。',
      contingencyPlan: '期限までに必要なものと後日でよいものを分け、後日でよいものを除外する。',
      trigger: '予備日を、日程の半分より前に使い切る',
    },
  },
  {
    key: 'key-person',
    question: '中心メンバーが1週間休んでも、作業は止まりませんか？',
    hint: 'その人しか知らないこと、その人しかできない作業がないか',
    categoryName: '組織（体制・リソース）',
    risk: {
      event: '1人しか知らない作業があるため、その人が休むと止まるおそれがある',
      impactScore: 4, strategy: '軽減',
      responsePlan: '中心メンバーに、本人しか知らないことを書き出してもらい、代理の担当者を決める。',
      contingencyPlan: '停止できない作業だけを選び、代理の担当者が引き継ぐ。',
      trigger: '中心メンバーの作業が、2つ以上続けて遅れる',
    },
  },
  {
    key: 'field',
    question: '実際に使う現場の担当者に、現在のやり方を聞きましたか？',
    hint: '標準の流れだけでなく、例外や、紙・Excelでの作業も',
    categoryName: '品質',
    risk: {
      event: '現場のいまのやり方を聞けていないため、例外の作業で使えないものを作るおそれがある',
      impactScore: 4, strategy: '回避',
      responsePlan: '利用者を2〜3人選び、普段の作業を横で見せてもらう。問題発生時の対応も聞く。',
      contingencyPlan: '対応できなかった例外を一覧にし、手作業で補う方法を先に決める。',
      trigger: '画面を見せたときに「この場合はどうするのか」が3つ以上出る',
    },
  },
  {
    key: 'data',
    question: '現在のデータを、誰が修正・移行するか決まっていますか？',
    hint: 'Excelや紙の台帳も含む。移行対象がなければ「はい」',
    categoryName: '技術',
    risk: {
      event: 'データを直して移す担当がいないため、移す作業が終わらず、使い始めが遅れるおそれがある',
      impactScore: 4, strategy: '軽減',
      responsePlan: '移行するデータを一覧にし、1つずつ修正の担当者と完了日を決める。まず100件で試す。',
      contingencyPlan: 'よく使うデータだけを先に移行し、残りは旧システムで閲覧できるようにしておく。',
      trigger: '試験的に移行したデータの1割以上に、欠落や差異がある',
    },
  },
  {
    key: 'integration',
    question: '連携先システムに詳しい担当者と、話ができていますか？',
    hint: '基幹システムや会計ソフトなど。連携先がなければ「はい」',
    categoryName: '技術',
    risk: {
      event: 'つなぐ相手の仕組みに詳しい人と話せていないため、終わりのほうでつながらないとわかるおそれがある',
      impactScore: 5, strategy: '軽減',
      responsePlan: '連携先システムの担当者か保守会社に連絡し、提供できる項目・形式・時間を確認する。1件だけ試す日を決める。',
      contingencyPlan: '連携できるまでは、ファイルの受け渡しで運用する。',
      trigger: '1件だけ連携を試す日が、2回延期される',
    },
  },
  {
    key: 'test',
    question: '利用開始前に、誰が何をテストするか決まっていますか？',
    hint: 'テストの担当者・内容・合格基準・修正期間',
    categoryName: '品質',
    risk: {
      event: '試す人と内容を決めていないため、使い始めてから問題が見つかるおそれがある',
      impactScore: 4, strategy: '回避',
      responsePlan: 'テストの担当者を2人決め、普段の作業10件をテスト内容として書き出す。修正期間も日程に入れる。',
      contingencyPlan: '大きな問題だけを修正し、残りは手作業で補う方法を伝えて利用を開始する。',
      trigger: '利用開始日の1か月前に、テストの担当者が決まっていない',
    },
  },
  {
    key: 'training',
    question: '利用者への説明の時間と、説明の担当者を決めていますか？',
    hint: '従来のやり方との併用期間、困ったときの問合せ先も',
    categoryName: 'ステークホルダー',
    risk: {
      event: '使い方を教える準備がないため、作っても使われず、前のやり方に戻るおそれがある',
      impactScore: 4, strategy: '軽減',
      responsePlan: '部署ごとに説明の担当者を1人決め、30分の説明会を2回設ける。困ったときの問合せ先も決める。',
      contingencyPlan: '使っていない人に理由を聞き、最も多い理由から改善する。',
      trigger: '利用開始から2週間たっても、利用者が半数に届かない',
    },
  },
  {
    key: 'privacy',
    question: '個人や取引先の情報を、誰が閲覧できるか決まっていますか？',
    hint: '社外のサービスやAIに入力してよい情報の範囲も',
    categoryName: 'セキュリティ',
    risk: {
      event: '見てよい人の範囲を決めていないため、情報が漏れたり、作り直しになったりするおそれがある',
      impactScore: 5, strategy: '回避',
      responsePlan: '扱う情報を一覧にし、部署ごとに閲覧できるものを表にする。情報管理の担当者に確認してもらう。',
      contingencyPlan: '閲覧できる人をいったん最小限にし、必要な人から順に広げる。',
      trigger: '決める前に、実際の情報を入力して試そうとしている',
    },
  },
];

export interface RiskAnswerCandidate {
  key: string;
  input: RiskInput;
}

/** 「いいえ」「わからない」の答えを、リスクの候補にする。登録済みと同じ文は出さない。 */
export function answersToCandidates(
  answers: Partial<Record<string, RiskAnswer>>,
  categories: readonly Pick<RiskCategory, 'id' | 'name'>[],
  existing: readonly string[],
): RiskAnswerCandidate[] {
  const known = new Set(existing.map((event) => event.trim()));
  return RISK_QUESTIONS.flatMap(({ key, question, categoryName, risk }) => {
    const answer = answers[key];
    if ((answer !== 'no' && answer !== 'unknown') || known.has(risk.event!)) return [];
    const label = RISK_ANSWERS.find((a) => a.value === answer)!.label;
    return [{
      key,
      input: {
        ...risk,
        probabilityScore: answer === 'no' ? 4 : 3,
        responsePlan: answer === 'no'
          ? risk.responsePlan
          : `まず、現状を知っている人に確認する。決まっていなければ、${risk.responsePlan}`,
        type: 'リスク',
        riskType: 'THREAT',
        lifecycle: 'IDENTIFIED',
        categoryId: categories.find((c) => c.name === categoryName)?.id ?? null,
        note: `質問「${question}」に「${label}」と回答したため。`,
      },
    }];
  });
}
