import { describe, expect, it } from 'vitest';
import { PASTE_FIELDS, guessColumns, parseDay, parseTable, toInquiryRows } from './inquiry-paste';

const TODAY = '2026-04-10';
const convert = (rows: string[][], existing: { title: string; externalRef: string | null }[] = []) => {
  const { headerRow, columns } = guessColumns(rows);
  return toInquiryRows(rows.slice(headerRow + 1), columns, { kind: 'QUESTION', existing, today: TODAY });
};

describe('表の読み取り', () => {
  it('Excel から貼った表（タブ区切り）。セルの中の改行と引用符を保つ', () => {
    expect(parseTable('題名\t本文\r\n締め時間\t"1行目\n2行目 ""引用"""\r\n')).toEqual([
      ['題名', '本文'],
      ['締め時間', '1行目\n2行目 "引用"'],
    ]);
  });

  it('CSV。タブが無ければカンマで分ける', () => {
    expect(parseTable('題名,部署\n"a,b",営業部')).toEqual([['題名', '部署'], ['a,b', '営業部']]);
  });

  it('1 列だけの箇条書きは、読点で分けない。空の行は捨てる', () => {
    expect(parseTable('締め時間は、いつですか\n\n返品の流れは、どうですか')).toEqual([['締め時間は、いつですか'], ['返品の流れは、どうですか']]);
  });

  it('文の中のカンマでは分けない（列の数がそろわない）', () => {
    expect(parseTable('A, B, C のどれですか\n締め時間は')).toEqual([['A, B, C のどれですか'], ['締め時間は']]);
  });
});

describe('列の見立て', () => {
  it('見出しから項目を決める。題名の行があっても見出しを探す', () => {
    const rows = [['質問一覧', '', ''], ['No.', '質問内容', 'ご担当部署'], ['1', 'a', '営業部']];
    expect(guessColumns(rows)).toEqual({ headerRow: 1, columns: ['ref', 'title', 'department'] });
  });

  it('画面と同じ見出しも、前に書き出した Excel の見出しも読む', () => {
    const fields = ['reason', 'assumption', 'requirementCodes', 'screenCodes', 'confidence', 'sourceTitle', 'sourceDate', 'sourcePlace'];
    const now = ['確認理由', '想定', '要求番号', '画面番号', '確度', '出典', '出典の日付', '出典の箇所'];
    const before = ['聞く理由', 'こちらの想定', '要求の番号', '画面の番号', '確かさ', '出どころ', '出どころの日付', '出どころの箇所'];
    for (const header of [now, before]) expect(guessColumns([['題名', ...header], ['a']]).columns).toEqual(['title', ...fields]);
    expect(fields.map((f) => PASTE_FIELDS[f as keyof typeof PASTE_FIELDS].label)).toEqual(now);
  });

  it('見出しが無ければ、いちばん長い列を題名にする', () => {
    expect(guessColumns([['1', '締め時間はいつですか'], ['2', '返品はどうしますか']])).toEqual({ headerRow: -1, columns: ['', 'title'] });
  });

  it('同じ項目の列が 2 つあれば、先の列だけ使う', () => {
    expect(guessColumns([['題名', '質問', '回答'], ['a', 'b', 'c']]).columns).toEqual(['title', '', 'answer']);
  });

  it('「件名」と「内容」がそろっていれば、内容は本文にする', () => {
    expect(guessColumns([['件名', '内容'], ['a', 'b']]).columns).toEqual(['title', 'body']);
  });
});

describe('行の変換', () => {
  it('日本語の種類・状態・優先度・期限を読む', () => {
    const { rows, notes } = convert([
      ['番号', '種類', '題名', '優先度', '期限', '状態', '要求番号'],
      ['F-1', 'ご意見', '文字を大きく', '高', '4月20日', '対応中', 'REQ-1、REQ-2'],
    ]);
    expect(rows).toEqual([
      { ref: 'F-1', kind: 'FEEDBACK', title: '文字を大きく', priority: 'HIGH', dueDate: '2026-04-20', status: 'IN_PROGRESS', requirementCodes: ['REQ-1', 'REQ-2'] },
    ]);
    expect(notes).toEqual([]);
  });

  it('番号が無い行には、行ごとの id を付ける。種類は選んだものになる', () => {
    const { rows } = convert([['題名'], ['a'], ['b']]);
    expect(rows).toEqual([
      { id: 'row-1', kind: 'QUESTION', title: 'a' },
      { id: 'row-2', kind: 'QUESTION', title: 'b' },
    ]);
  });

  it('回答があって状態が書かれていなければ「回答あり」にする', () => {
    expect(convert([['題名', '回答'], ['a', 'はい'], ['b', '']]).rows).toMatchObject([{ status: 'ANSWERED' }, { title: 'b' }]);
    expect(convert([['題名', '回答'], ['b', '']]).rows[0]).not.toHaveProperty('status');
  });

  it('題名が空の行は飛ばし、読めない値は知らせる', () => {
    const { rows, notes } = convert([['題名', '期限', '状態'], ['', '4/20', ''], ['a', 'なるはや', '？？']]);
    expect(rows).toHaveLength(1);
    expect(rows[0]).not.toHaveProperty('dueDate');
    expect(notes.join('\n')).toMatch(/題名が空.*1 行/);
    expect(notes.join('\n')).toMatch(/なるはや/);
    expect(notes.join('\n')).toMatch(/？？/);
  });

  it('同じ題名がもうあれば飛ばす。番号が同じなら更新として送る', () => {
    const existing = [{ title: 'a', externalRef: null }, { title: 'b', externalRef: 'Q-2' }];
    const res = convert([['番号', '題名'], ['', 'a'], ['Q-2', 'b'], ['', 'c'], ['', 'c']], existing);
    expect(res.rows.map((r) => r.title)).toEqual(['b', 'c']);
    expect(res).toMatchObject({ duplicates: 2, updates: 1 });
  });

  it('種類の以前の書き方「決めてほしいこと」も読める', () => {
    expect(convert([['種類', '題名'], ['決めてほしいこと', 'a'], ['決定依頼', 'b']]).rows.map((r) => r.kind)).toEqual(['DECISION_REQUEST', 'DECISION_REQUEST']);
  });
});

it('日付の書き方いろいろ', () => {
  expect(parseDay('2026/4/5', TODAY)).toBe('2026-04-05');
  expect(parseDay('2026年4月5日(日)', TODAY)).toBe('2026-04-05');
  expect(parseDay('4/20', TODAY)).toBe('2026-04-20');
  expect(parseDay('1/10', '2026-12-20')).toBe('2027-01-10');
  expect(parseDay('令和8年4月5日', TODAY)).toBe('2026-04-05');
  expect(parseDay('2026-02-30', TODAY)).toBeNull();
  expect(parseDay('来週', TODAY)).toBeNull();
});
