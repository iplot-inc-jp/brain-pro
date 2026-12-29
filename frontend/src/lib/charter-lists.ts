/**
 * 「背景・目的」の、まとめと小項目のリスト。1件を1行で書く。
 * 保存側の同じ定義: backend/src/domain/services/charter-details.ts の CHARTER_LISTS
 */

import { formatPeriod, parsePeriod } from './period';
import { BULLET, sentencesOf } from './split-states';

export type CharterList =
  | 'backgroundSummary' | 'trigger' | 'environment' | 'problem' | 'whyNow'
  | 'purposeSummary' | 'strategy' | 'outcome'
  | 'successSummary';

/** 区分・時期・内容・補足（影響や効果）。リストごとに、使う列が違う */
type ListColumn = 'topic' | 'timing' | 'item' | 'note';
type Cells = Partial<Record<ListColumn, string>>;
export type CharterListRow = { id: string; item: string } & { [K in Exclude<ListColumn, 'item'>]?: string };

export interface CharterListSpec {
  key: CharterList;
  section: 'background' | 'purpose' | 'success';
  label: string;
  /** 左のメニューに出す名前。見出しと同じなら無し */
  short?: string;
  hint?: string;
  fields: readonly { key: ListColumn; label: string; example: string; width: string }[];
  /** 前からの文章が入っている場所。cell が無ければ憲章の列、あれば details の中 */
  former: { column: 'background' | 'purpose' | 'successCriteria'; cell?: string };
  /** この言葉のある見出しの下は、補足の列に入れる */
  noteHeading?: RegExp;
}

const topic = (example: string) => ({ key: 'topic', label: '区分', example, width: '18%' }) as const;
const item = (example: string, label = '内容', width = '82%') => ({ key: 'item', label, example, width }) as const;
const note = (example: string, label: string, width = '42%') => ({ key: 'note', label, example, width }) as const;

export const CHARTER_LISTS: readonly CharterListSpec[] = [
  {
    key: 'backgroundSummary', section: 'background', label: '背景のまとめ', short: 'まとめ', former: { column: 'background' },
    fields: [topic('例：発注の業務'), item('例：手作業のつなぎ合わせで、ミスと手戻りが続いている。')],
  },
  {
    key: 'trigger', section: 'background', label: 'きっかけ・経緯', former: { column: 'background', cell: 'trigger' },
    fields: [{ key: 'timing', label: '時期', example: '例：2026/04', width: '18%' }, item('例：取引先から改善を求められた。')],
  },
  {
    key: 'environment', section: 'background', label: '外部環境の変化', hint: '市場・法令・取引先', former: { column: 'background', cell: 'environment' },
    fields: [topic('例：取引先'), item('例：主な仕入先が、来年度で FAX 注文をやめる。', '変化', '46%'), note('例：注文の方法を変える必要がある。', '影響', '36%')],
    noteHeading: /影響/,
  },
  {
    key: 'problem', section: 'background', label: '現在の課題と影響', former: { column: 'background', cell: 'problem' },
    fields: [item('例：転記ミスが月10件ある。', '課題', '58%'), note('例：直すのに毎月20時間かかる。', '影響')],
    noteHeading: /影響/,
  },
  {
    key: 'whyNow', section: 'background', label: '今取り組む理由', former: { column: 'background', cell: 'whyNow' },
    fields: [item('例：担当者が3月に退職する。', '理由', '58%'), note('例：今の手順を続けられなくなる。', '取り組まない場合の影響')],
    noteHeading: /影響|取り組まない|やらない/,
  },
  {
    key: 'purposeSummary', section: 'purpose', label: '目的のまとめ', short: 'まとめ', former: { column: 'purpose' },
    fields: [topic('例：品質'), item('例：転記と二重入力をなくし、発注ミスを減らす。')],
  },
  {
    key: 'strategy', section: 'purpose', label: '会社の方針・経営目標との関連', former: { column: 'purpose', cell: 'strategy' },
    fields: [item('例：中期計画の「事務作業を3割減らす」', '方針・目標', '50%'), note('例：発注の事務を半分にして貢献する。', '関連', '50%')],
    noteHeading: /関連/,
  },
  {
    key: 'outcome', section: 'purpose', label: 'このプロジェクトで実現すること', short: '実現すること', former: { column: 'purpose', cell: 'outcome' },
    fields: [item('例：注文の受付から在庫の引き当てまで、打ち直しなしで終わる。', '実現すること', '58%'), note('例：入力の時間が半分になる。', '効果')],
    noteHeading: /効果/,
  },
  {
    key: 'successSummary', section: 'success', label: '成功基準のまとめ', short: 'まとめ', former: { column: 'successCriteria' },
    fields: [topic('例：定着'), item('例：担当者が残業なしで回せている。')],
  },
];

// ---------------------------------------------------------------------------
// 前からの文章を、行にする
// ---------------------------------------------------------------------------

interface Block {
  /** 見出し。full は、添えてある言葉（かっこ書き）も入れたもの */
  heading?: { short: string; full: string };
  items: string[];
  /** 印の付いた行か、「短い語: 本文」から始まる。文ごとには分けない */
  marked: boolean;
}

const BRACKET = /^【([^】]+)】\s*(.*)$/;
const HEAD_LINE = /^(.{1,20}?)\s*[:：]$/;
/** 「要確認: …」のような、短い語と本文。時刻や URL は当てはまらない */
const LABELED = /^([^\s\d。、（(「:：][^。、（(「:：]{0,11})[:：](?!\/\/)\s*(\S[\s\S]*)$/;

function blocksOf(text: string): Block[] {
  const blocks: Block[] = [{ items: [], marked: false }];
  let afterBlank = false;
  const open = (short: string, full: string, body = '') => blocks.push({ heading: { short, full }, items: body ? [body] : [], marked: !!body });
  for (const raw of text.split('\n')) {
    const line = raw.trim();
    const now = blocks[blocks.length - 1];
    if (!line) {
      afterBlank = true;
      continue;
    }
    const bracket = BRACKET.exec(line);
    const labeled = LABELED.exec(line);
    const head = HEAD_LINE.exec(line);
    if (BULLET.test(raw)) {
      now.items.push(raw.replace(BULLET, '').trim());
      now.marked = true;
    } else if (bracket) {
      const [, name, rest] = bracket;
      const isNote = /^[（(].*[）)]$/.test(rest);
      open(name, isNote ? `${name}${rest}` : name, isNote ? '' : rest);
    } else if (head) open(head[1], head[1]);
    else if (labeled) open(labeled[1], labeled[1], labeled[2]);
    // 印の付いた行のすぐ下は、その行の続き
    else if (now.marked && now.items.length > 0 && !afterBlank) now.items[now.items.length - 1] += `\n${line}`;
    else now.items.push(line);
    afterBlank = false;
  }
  return blocks
    .filter(({ heading, items }) => heading || items.length > 0)
    .map((block) => (block.items.length === 1 && !block.marked ? { ...block, items: sentencesOf(block.items[0]) } : block));
}

const POINT = '(?:(?:\\d{4}年)?\\d{1,2}月(?:\\d{1,2}日)?末?|\\d{4}[/.-]\\d{1,2}(?:[/.-]\\d{1,2})?(?!\\d))';
const DATE_HEAD = new RegExp(`^${POINT}(?:\\s*[〜～~–-]\\s*${POINT})?(?:から|以降|まで)?`);

/** 行の先頭の日付を読む。年が無ければ、前の行の年を補う（前より前の月は決められないので、書いてあるとおりに残す）。 */
function dated(text: string, last: string): { timing?: string; item: string; last: string } {
  const found = DATE_HEAD.exec(text)?.[0];
  if (!found) return { item: text, last };
  const [year, month] = last.split('/').map(Number);
  const own = /^(\d{1,2})月/.exec(found);
  const period = parsePeriod(own && year && Number(own[1]) >= month ? `${year}年${found}` : found);
  // 区切りがあれば、日付を外しても文が通じる
  const rest = text.slice(found.length);
  const mark = /^(?:に?[、,:：]|\s)\s*/.exec(rest);
  return { timing: period ? formatPeriod(period) : found, item: mark ? rest.slice(mark[0].length) : text, last: period ? period.to || period.from : last };
}

/** 文章を、そのリストの行にする。書いてある言葉は、どこかの列に必ず残す。 */
export function listRowsFromText(list: CharterList, text: string, newId: () => string): ({ id: string } & Cells)[] {
  const { fields, noteHeading } = CHARTER_LISTS.find(({ key }) => key === list)!;
  const has = (column: ListColumn) => fields.some(({ key }) => key === column);
  let last = '';
  const rows = blocksOf(text)
    .flatMap(({ heading, items }): Cells[] => {
      if (heading && has('note') && noteHeading?.test(heading.short)) return (items.length ? items : ['']).map((cell) => ({ note: cell }));
      if (has('topic')) {
        if (heading) return (items.length ? items : ['']).map((cell, i) => ({ topic: i === 0 ? heading.full : heading.short, item: cell }));
        return items.map((cell) => {
          const labeled = LABELED.exec(cell);
          return labeled ? { topic: labeled[1], item: labeled[2] } : { item: cell };
        });
      }
      const written = items.map((cell): Cells => {
        if (!has('timing')) return { item: cell };
        const { timing, item: rest, last: next } = dated(cell, last);
        last = next;
        return { timing, item: rest };
      });
      if (!heading) return written;
      if (written.length === 0) return [{ item: heading.full }];
      return written.map((row, i) => (i === 0 ? { ...row, item: `${heading.full}: ${row.item}` } : row));
    })
    .map((cells): Cells => Object.fromEntries(Object.entries(cells).filter(([, cell]) => cell)))
    .filter((cells) => Object.keys(cells).length > 0);
  // 課題が1つで影響も1つなら、どれの影響かが決まる
  const [first, second] = rows;
  const joined = rows.length === 2 && first.item && !first.note && second.note && Object.keys(second).length === 1 ? [{ ...first, ...second }] : rows;
  return joined.map((cells) => ({ id: newId(), ...cells }));
}
