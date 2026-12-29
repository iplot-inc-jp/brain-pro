import { describe, expect, it } from 'vitest';
import { CHARTER_LISTS, listRowsFromText, type CharterList } from './charter-lists';

/** id を除いた、書いてある列だけ */
const rows = (list: CharterList, text: string) => {
  let n = 0;
  return listRowsFromText(list, text, () => `n${++n}`).map(({ id: _id, ...cells }) => cells);
};

describe('文章をリストの行にする', () => {
  it('【見出し】は区分にし、その下の箇条書きを1件ずつの行にする。見出しに添えた言葉も残す', () => {
    expect(rows('backgroundSummary', '【背景】(要件書 1.1)\n・注文を手で写している。\n・在庫の表が拠点ごとに違う。\n  月末だけ合わせる。\n\n【経緯】\n・4月 調査')).toEqual([
      { topic: '背景(要件書 1.1)', item: '注文を手で写している。' },
      { topic: '背景', item: '在庫の表が拠点ごとに違う。\n月末だけ合わせる。' },
      { topic: '経緯', item: '4月 調査' },
    ]);
  });

  it('「分かること:」のような行も見出しにし、箇条書きのあとの「要確認: …」は別の行にする', () => {
    expect(rows('environment', '資料で分かること:\n・紙の値段が年に2回変わる。\n・仕入先が FAX をやめる\n要確認: 競合の動きは、まだ調べていない。')).toEqual([
      { topic: '資料で分かること', item: '紙の値段が年に2回変わる。' },
      { topic: '資料で分かること', item: '仕入先が FAX をやめる' },
      { topic: '要確認', item: '競合の動きは、まだ調べていない。' },
    ]);
  });

  it('課題が1つで影響も1つなら、同じ行に並べる', () => {
    expect(rows('problem', '・確認に15分かかる。\n影響: 回答が翌日になる。')).toEqual([{ item: '確認に15分かかる。', note: '回答が翌日になる。' }]);
  });

  it('区分の列が無いリストでは、「影響:」の下を影響の列に入れ、ほかの見出しは文に残す', () => {
    expect(rows('problem', '1. 記録が残らない: 担当の記憶に頼る。\n2. 進め方がばらばら\n影響:\n・聞き直しが多い。\n・直すのに月20時間')).toEqual([
      { item: '記録が残らない: 担当の記憶に頼る。' },
      { item: '進め方がばらばら' },
      { note: '聞き直しが多い。' },
      { note: '直すのに月20時間' },
    ]);
    expect(rows('whyNow', '【理由】\n・担当が3月に退職\n取り組まない場合: 続けられない\n補足: 予算は来期')).toEqual([
      { item: '理由: 担当が3月に退職' },
      { note: '続けられない' },
      { item: '補足: 予算は来期' },
    ]);
  });

  it('経緯は、行の先頭の日付を時期に入れる。年が無ければ、前の行の年を補う', () => {
    expect(rows('trigger', '2026年2月〜7月に、店と倉庫で調査した。\n7月29日の報告のあと、2つのテーマをまとめた(9月18日 提案)。\n9月29日から設計を進めている。\n3つのテーマのうちの1つ。')).toEqual([
      { timing: '2026/02〜2026/07', item: '店と倉庫で調査した。' },
      { timing: '2026/07/29', item: '7月29日の報告のあと、2つのテーマをまとめた(9月18日 提案)。' },
      { timing: '2026/09/29〜', item: '9月29日から設計を進めている。' },
      { item: '3つのテーマのうちの1つ。' },
    ]);
    expect(rows('trigger', '・2026/04/01 開始\n・5月：試算')).toEqual([{ timing: '2026/04/01', item: '開始' }, { timing: '2026/05', item: '試算' }]);
  });

  it('年を決められない日付は、書いてあるとおりに残す', () => {
    // 前の行より前の月は、翌年か、さかのぼった話か決められない
    expect(rows('trigger', '2026年10月 発足\n3月 予算の承認\n去年の秋に見直した')).toEqual([
      { timing: '2026/10', item: '発足' }, { timing: '3月', item: '予算の承認' }, { item: '去年の秋に見直した' },
    ]);
  });

  it('印も改行も無い文章は、1文ずつに分ける。かっこの中では切らない', () => {
    expect(rows('outcome', '打ち直しなしで終わる。在庫がすぐ分かる（画面で見る。毎日）。')).toEqual([
      { item: '打ち直しなしで終わる。' }, { item: '在庫がすぐ分かる（画面で見る。毎日）。' },
    ]);
    expect(rows('purposeSummary', '業務: 写す手間をなくす\n品質: ミスを減らす')).toEqual([{ topic: '業務', item: '写す手間をなくす' }, { topic: '品質', item: 'ミスを減らす' }]);
    expect(rows('outcome', ' \n ')).toEqual([]);
  });

  it('時刻や URL の「:」では分けない。下に何も無い見出しも消さない', () => {
    expect(rows('purposeSummary', '・10:30 に締める\n・https://example.com を見る\n残りの話:')).toEqual([
      { item: '10:30 に締める' }, { item: 'https://example.com を見る' }, { topic: '残りの話' },
    ]);
  });

  it('どのリストでも、書いてあった言葉を1つも失わない', () => {
    const text = '【見出し】(補足)\nはじめの文。つづき。\n・1つ目: 内容\n続きの行\n影響:\n・困る\n\n2026年4月に、始めた\n残り:\n1) 番号つき';
    // 記号と日付の書き方は変わるので、それ以外の言葉を比べる
    const words = ['見出し', '補足', 'はじめの文。つづき。', '1つ目', '内容', '続きの行', '影響', '困る', '始めた', '残り', '番号つき'];
    for (const { key } of CHARTER_LISTS) {
      const all = JSON.stringify(rows(key, text));
      const noteOnly = CHARTER_LISTS.find((list) => list.key === key)!.fields.some((f) => f.key === 'note' && f.label.includes('影響'));
      for (const word of words) if (!(word === '影響' && noteOnly)) expect(all, `${key}: ${word}`).toContain(word);
    }
  });
});
