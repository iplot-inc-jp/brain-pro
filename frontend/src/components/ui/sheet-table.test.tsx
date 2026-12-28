import { useState } from 'react';
import { act, cleanup, createEvent, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ReadOnlyProvider } from '@/components/read-only-context';
import { frozenCount } from './sheet-columns';
import { SheetTable, startNewRow, type SheetChange, type SheetColumn } from './sheet-table';

const COLUMNS: SheetColumn[] = [
  { key: 'goal', label: '目標', example: '例：ミスを減らす', width: '60%' },
  { key: 'due', label: '期限', example: '例：3月末', width: '40%' },
];
type Row = { id: string; goal: string; due: string };
const A = { id: 'a', goal: 'A', due: '1月' };
const B = { id: 'b', goal: 'B', due: '2月' };

/** 保存された行が画面に戻ってくるところまでを、本物の画面と同じにする。 */
function setup(initial: Row[] = [], { canEdit = true, columns = COLUMNS } = {}) {
  const onChange = vi.fn();
  const onDelete = vi.fn();
  function Host() {
    const [rows, setRows] = useState<Row[]>(initial);
    const apply = (changes: SheetChange[]) => {
      onChange(changes);
      setRows((now) =>
        changes.reduce<Row[]>((list, c) => {
          const found = list.some((r) => r.id === c.id);
          return found
            ? list.map((r) => (r.id === c.id ? ({ ...r, ...c } as Row) : r))
            : [...list, { goal: '', due: '', ...c } as Row];
        }, now),
      );
    };
    return (
      <SheetTable
        title="測れる目標"
        columns={columns}
        rows={rows}
        onChange={apply}
        onDelete={(ids) => {
          onDelete(ids);
          setRows((now) => now.filter((r) => !ids.includes(r.id)));
        }}
      />
    );
  }
  const user = userEvent.setup();
  render(
    <ReadOnlyProvider value={{ canEdit, level: canEdit ? 'EDIT' : 'VIEW', loading: false }}>
      <Host />
    </ReadOnlyProvider>,
  );
  return { user, onChange, onDelete };
}

const grid = () => screen.getByRole('grid', { name: '測れる目標' });
const cell = (row: number, col: number) =>
  within(within(grid()).getAllByRole('row')[row]).getAllByRole('gridcell')[col - 1];
const table = () =>
  within(grid())
    .getAllByRole('row')
    .slice(1)
    .map((r) => within(r).getAllByRole('gridcell').slice(0, 2).map((c) => c.textContent))
    .filter((r) => r.some(Boolean));
const input = () => document.activeElement as HTMLTextAreaElement;
const paste = (text: string) => fireEvent.paste(input(), { clipboardData: { getData: () => text } });
const copy = (kind: 'copy' | 'cut' = 'copy') => {
  let text = '';
  const event = createEvent[kind](input());
  Object.defineProperty(event, 'clipboardData', { value: { setData: (_: string, v: string) => { text = v; } } });
  fireEvent(input(), event);
  return text;
};

afterEach(() => vi.restoreAllMocks());

describe('SheetTable（Excel 風の表）', () => {
  it('見出しと行番号があり、空いている行がいつも下にある', async () => {
    const { user, onChange } = setup([A]);
    expect(within(grid()).getAllByRole('columnheader').map((h) => h.textContent)).toEqual(
      expect.arrayContaining(['目標', '期限']),
    );
    const before = within(grid()).getAllByRole('row').length;
    expect(before).toBe(1 + 5);
    await user.click(cell(before - 1, 1));
    await user.keyboard('最後の行{Enter}');
    expect(within(grid()).getAllByRole('row').length).toBeGreaterThan(before);
    expect(onChange).toHaveBeenCalledTimes(1);
  });

  it('セルを選んで打つと、中身が入れ替わる。Enter で決めて下へ、Tab で右へ動く', async () => {
    const { user, onChange } = setup([A, B]);
    await user.click(cell(1, 1));
    expect(input()).toHaveAccessibleName('1行目の目標');
    await user.keyboard('新しい{Enter}');
    expect(onChange).toHaveBeenLastCalledWith([{ id: 'a', goal: '新しい' }]);
    expect(input()).toHaveAccessibleName('2行目の目標');
    await user.keyboard('{Tab}3月{Tab}');
    expect(onChange).toHaveBeenLastCalledWith([{ id: 'b', due: '3月' }]);
    expect(input()).toHaveAccessibleName('3行目の目標');
    expect(table()).toEqual([['新しい', '1月'], ['B', '3月']]);
  });

  it('いちばん下の行に書いても、Enter と Tab で新しい行へ続けて書ける', async () => {
    const { user } = setup([]);
    await user.click(cell(5, 1));
    await user.keyboard('五{Enter}六{Tab}{Tab}');
    expect(input()).toHaveAccessibleName('7行目の目標');
    await user.click(cell(within(grid()).getAllByRole('row').length - 1, 2));
    const last = within(grid()).getAllByRole('row').length - 1;
    await user.keyboard('月{Tab}');
    expect(input()).toHaveAccessibleName(`${last + 1}行目の目標`);
    expect(table()).toEqual([['五', ''], ['六', ''], ['', '月']]);
  });

  it('日本語の変換を決める Enter では、セルから出ない', async () => {
    const { user, onChange } = setup([A]);
    await user.click(cell(1, 1));
    fireEvent.compositionStart(input());
    fireEvent.change(input(), { target: { value: 'みす' } });
    fireEvent.keyDown(input(), { key: 'Enter', keyCode: 229 });
    expect(onChange).not.toHaveBeenCalled();
    fireEvent.change(input(), { target: { value: 'ミス' } });
    fireEvent.compositionEnd(input());
    await user.keyboard('{Enter}');
    expect(onChange).toHaveBeenCalledWith([{ id: 'a', goal: 'ミス' }]);
  });

  it('ダブルクリックか F2 で、いまの文章を直せる。Esc でやめられる', async () => {
    const { user, onChange } = setup([A]);
    await user.dblClick(cell(1, 1));
    expect(input()).toHaveValue('A');
    await user.keyboard('の続き{Escape}');
    expect(onChange).not.toHaveBeenCalled();
    expect(table()).toEqual([['A', '1月']]);
    await user.keyboard('{F2}{Shift>}{Enter}{/Shift}2行目{Enter}');
    expect(onChange).toHaveBeenCalledWith([{ id: 'a', goal: 'A\n2行目' }]);
  });

  it('見ただけ・同じ内容なら保存しない。欄の外を押すと、書きかけを保存する', async () => {
    const { user, onChange } = setup([A]);
    await user.dblClick(cell(1, 1));
    await user.click(document.body);
    expect(onChange).not.toHaveBeenCalled();
    await user.dblClick(cell(1, 2));
    await user.keyboard('末');
    await user.click(document.body);
    expect(onChange).toHaveBeenCalledWith([{ id: 'a', due: '1月末' }]);
  });

  it('矢印キーで動き、Shift を足すと範囲を選べる。Delete で範囲を空にする', async () => {
    const { user, onChange } = setup([A, B]);
    await user.click(cell(1, 1));
    await user.keyboard('{ArrowDown}{ArrowRight}{ArrowUp}{ArrowLeft}{Shift>}{ArrowDown}{ArrowRight}{/Shift}');
    expect(within(grid()).getAllByRole('gridcell', { selected: true })).toHaveLength(4);
    await user.keyboard('{Delete}');
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledWith([{ id: 'a', goal: '', due: '' }, { id: 'b', goal: '', due: '' }]);
  });

  it('Excel から複数のセルを貼ると、行を足しながら1回で保存する。見出しの行は入れない', async () => {
    const { user, onChange } = setup([A]);
    await user.click(cell(1, 1));
    paste(`目標\t期限\n${Array.from({ length: 7 }, (_, i) => `目標${i + 1}\t${i + 4}月`).join('\n')}\n`);
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange.mock.calls[0][0]).toHaveLength(7);
    expect(onChange.mock.calls[0][0][0]).toEqual({ id: 'a', goal: '目標1', due: '4月' });
    expect(table()).toEqual(Array.from({ length: 7 }, (_, i) => [`目標${i + 1}`, `${i + 4}月`]));
  });

  it('1つの値を貼ると、選んでいる範囲すべてに入る。右にはみ出した列は捨てる', async () => {
    const { user } = setup([A, B]);
    await user.click(cell(1, 2));
    await user.keyboard('{Shift>}{ArrowDown}{/Shift}');
    paste('3月');
    expect(table()).toEqual([['A', '3月'], ['B', '3月']]);
    await user.click(cell(1, 2));
    paste('4月\tはみ出し');
    expect(table()).toEqual([['A', '4月'], ['B', '3月']]);
  });

  it('範囲を Excel に貼れる形でコピーし、切り取りでは元を空にする', async () => {
    const { user } = setup([A, B]);
    await user.click(cell(1, 1));
    await user.keyboard('{Control>}a{/Control}');
    expect(copy()).toContain('A\t1月\nB\t2月');
    await user.click(cell(2, 1));
    expect(copy('cut')).toBe('B');
    expect(table()).toEqual([['A', '1月'], ['', '2月']]);
  });

  it('セルを選んでいるだけの Ctrl+Z は、画面の「戻す」に任せる。打っている途中は、文字を戻す', async () => {
    const { user } = setup([A, B]);
    const pressed = vi.fn((e: KeyboardEvent) => [e.defaultPrevented, (e.target as Element).hasAttribute('data-page-undo')]);
    window.addEventListener('keydown', pressed);
    await user.click(cell(1, 1));
    fireEvent.keyDown(document.activeElement!, { key: 'z', ctrlKey: true });
    expect(pressed).toHaveLastReturnedWith([false, true]);
    await user.keyboard('あ');
    fireEvent.keyDown(document.activeElement!, { key: 'z', ctrlKey: true });
    expect(pressed).toHaveLastReturnedWith([false, false]);
    window.removeEventListener('keydown', pressed);
  });

  it('書いてある行は、確かめてから消す', async () => {
    const { user, onDelete } = setup([A, B]);
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    await user.click(screen.getByRole('button', { name: '1行目を削除' }));
    expect(onDelete).not.toHaveBeenCalled();
    confirm.mockReturnValue(true);
    await user.click(screen.getByRole('button', { name: '1行目を削除' }));
    expect(onDelete).toHaveBeenCalledWith(['a']);
    expect(table()).toEqual([['B', '2月']]);
  });

  it('下の空いている行から書いても、行の順番は変わらない', async () => {
    const { user } = setup([]);
    await user.click(cell(2, 1));
    await user.keyboard('2行目{Enter}');
    await user.click(cell(1, 1));
    await user.keyboard('1行目{Enter}');
    expect(table()).toEqual([['1行目', ''], ['2行目', '']]);
  });

  it('あとから間に入った行は、その場所に出る', () => {
    const { rerender } = render(<SheetTable title="測れる目標" columns={COLUMNS} rows={[A, B]} onChange={() => {}} />);
    rerender(<SheetTable title="測れる目標" columns={COLUMNS} rows={[A, { id: 'x', goal: '間' }, { id: 'y', goal: '続き' }, B]} onChange={() => {}} />);
    expect(table().slice(0, 4).map(([goal]) => goal)).toEqual([A.goal, '間', '続き', B.goal]);
  });

  it('文字でない列は、専用の画面を開いて選ぶ', async () => {
    const columns: SheetColumn[] = [
      COLUMNS[0],
      {
        ...COLUMNS[1],
        custom: {
          text: (row) => `[${row.due ?? ''}]`,
          fromText: (text) => ({ due: text.replace(/[[\]]/g, '') }),
          render: (row) => <b>{String(row.due ?? '')}</b>,
          editor: ({ label, onSave, onClose }) => (
            <div role="dialog" aria-label={label}>
              <button onClick={() => { onSave({ due: '選んだ月' }); onClose(); }}>確定</button>
            </div>
          ),
        },
      },
    ];
    const { user, onChange } = setup([A], { columns });
    await user.click(cell(1, 2));
    await user.click(screen.getByRole('button', { name: '1行目の期限を選択' }));
    await user.click(within(screen.getByRole('dialog', { name: '1行目の期限' })).getByRole('button'));
    expect(onChange).toHaveBeenCalledWith([{ id: 'a', due: '選んだ月' }]);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(input()).toHaveAccessibleName('1行目の期限');
    expect(copy()).toBe('[選んだ月]');
  });

  it('右側のパネルで選ぶ列は、開いたまま、別の行のセルへ移れる。ほかの列を押すと閉じる', async () => {
    const columns: SheetColumn[] = [
      COLUMNS[0],
      {
        ...COLUMNS[1],
        custom: {
          panel: true,
          text: (row) => String(row.due ?? ''),
          fromText: (text) => ({ due: text }),
          render: (row) => String(row.due ?? ''),
          editor: ({ label, typed, onSave }) => (
            <div role="dialog" data-side-panel aria-label={label}>
              <span>打った文字：{typed}</span>
              <button onClick={() => onSave({ due: '4月' })}>4月</button>
            </div>
          ),
        },
      },
    ];
    const { user, onChange } = setup([A, B], { columns });
    await user.click(cell(1, 2));
    await user.keyboard('5');
    expect(screen.getByRole('dialog', { name: '1行目の期限' })).toHaveTextContent('打った文字：5');
    await user.click(cell(2, 2));
    await user.click(within(screen.getByRole('dialog', { name: '2行目の期限' })).getByRole('button'));
    expect(onChange).toHaveBeenLastCalledWith([{ id: 'b', due: '4月' }]);
    await user.click(cell(1, 1));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('閲覧だけの権限では、書かれた行だけを見せ、入力も削除もできない', () => {
    setup([A], { canEdit: false });
    expect(within(grid()).getAllByRole('row')).toHaveLength(2);
    expect(within(grid()).queryByRole('textbox')).toBeNull();
    expect(within(grid()).queryByRole('button')).toBeNull();
  });

  it('書きかけのまま表の他のボタンを押しても、書いた内容を保存する', async () => {
    const { user, onChange } = setup([A, B]);
    vi.spyOn(window, 'confirm').mockReturnValue(false);
    await user.click(cell(1, 1));
    await user.keyboard('書きかけ');
    await user.click(screen.getByRole('button', { name: '2行目を削除' }));
    expect(onChange).toHaveBeenCalledWith([{ id: 'a', goal: '書きかけ' }]);
  });
});

describe('選ぶ列', () => {
  const PEOPLE = [
    { value: 'p1', label: '佐藤', full: '営業部 / 佐藤' },
    { value: 'p2', label: '佐藤', full: '総務部 / 佐藤' },
    { value: 'p3', label: '鈴木' },
  ];
  const RANK = [{ value: 'HIGH', label: '高' }, { value: 'LOW', label: '低' }];
  const columns: SheetColumn[] = [
    { key: 'goal', label: '目標', width: '40%', required: true },
    { key: 'rank', label: '優先度', width: '20%', required: true, choice: { options: RANK, aliases: { 重要: 'HIGH' } } },
    { key: 'person', label: '担当', width: '20%', choice: { options: PEOPLE } },
    { key: 'place', label: '場所', width: '20%', choice: { options: async () => [{ value: '本社', label: '本社' }], allowNew: true } },
  ];
  const row = { id: 'a', goal: 'A', rank: 'HIGH', person: 'p3', place: '本社' };
  const other = { ...row, id: 'b', goal: 'B' };
  const texts = (at: number) => within(within(grid()).getAllByRole('row')[at]).getAllByRole('gridcell').slice(0, 4).map((c) => c.textContent);
  const start = (rows: Record<string, unknown>[] = [row, other]) => setup(rows as never, { columns });

  it('選んだものの名前を見せ、探せる画面から選び直す。空にもできる', async () => {
    const { user, onChange } = start();
    expect(texts(1)).toEqual(['A', '高', '鈴木', '本社']);
    await user.dblClick(cell(1, 3));
    const dialog = screen.getByRole('dialog', { name: '1行目の担当を選択' });
    await user.type(within(dialog).getByRole('combobox'), '佐藤');
    await user.click(within(dialog).getAllByRole('option')[1]);
    expect(onChange).toHaveBeenLastCalledWith([{ id: 'a', person: 'p2' }]);
    expect(texts(1)[2]).toBe('総務部 / 佐藤');
    expect(screen.queryByRole('dialog')).toBeNull();
    await user.dblClick(cell(1, 3));
    await user.click(screen.getByRole('option', { name: '（未設定）' }));
    expect(onChange).toHaveBeenLastCalledWith([{ id: 'a', person: '' }]);
  });

  it('打ち始めた文字で、候補を探し始める', async () => {
    const { user, onChange } = start();
    await user.click(cell(1, 2));
    fireEvent.change(input(), { target: { value: '低' } });
    expect(screen.getByRole('combobox')).toHaveValue('低');
    await user.keyboard('{Enter}');
    expect(onChange).toHaveBeenLastCalledWith([{ id: 'a', rank: 'LOW' }]);
  });

  it('一覧にない名前も入れられる列では、書いた名前をそのまま入れる', async () => {
    const { user, onChange } = start();
    await user.dblClick(cell(1, 4));
    await user.type(await screen.findByRole('combobox'), '倉庫');
    await user.click(await screen.findByRole('option', { name: /「倉庫」/ }));
    expect(onChange).toHaveBeenLastCalledWith([{ id: 'a', place: '倉庫' }]);
    paste('支店');
    expect(onChange).toHaveBeenLastCalledWith([{ id: 'a', place: '支店' }]);
  });

  it('名前を貼ると、同じ名前のものが選ばれる（親の名前つき・全角・値でもよい）', async () => {
    const { user, onChange } = start();
    await user.click(cell(1, 1));
    paste('A1\t低\t営業部 / 佐藤\nB1\thigh\t鈴木\nC1\tＬＯＷ\t\nD1\t重要');
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange.mock.calls[0][0]).toEqual([
      { id: 'a', goal: 'A1', rank: 'LOW', person: 'p1' },
      { id: 'b', goal: 'B1' },
      expect.objectContaining({ goal: 'C1', rank: 'LOW' }),
      expect.objectContaining({ goal: 'D1', rank: 'HIGH' }),
    ]);
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('一覧にない名前・決められない名前は入れず、どのセルかを知らせる。他のセルは入る', async () => {
    const { user, onChange } = start();
    await user.click(cell(1, 1));
    paste('A1\t至急\t佐藤\nB1\t低\t田中');
    expect(onChange.mock.calls[0][0]).toEqual([{ id: 'a', goal: 'A1' }, { id: 'b', goal: 'B1', rank: 'LOW' }]);
    const alert = screen.getByRole('alert');
    expect(alert).toHaveTextContent('1行目の優先度：「至急」は選択できません（高・低から選択します）');
    expect(alert).toHaveTextContent('1行目の担当：「佐藤」が2つあり');
    expect(alert).toHaveTextContent('2行目の担当：「田中」は一覧にありません');
    expect(texts(1)).toEqual(['A1', '高', '鈴木', '本社']);
    await user.click(within(alert).getByRole('button', { name: '閉じる' }));
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('空にできない列は、消そうとしても残し、そのことを知らせる', async () => {
    const { user, onChange } = start();
    await user.click(cell(1, 1));
    await user.keyboard('{Shift>}{ArrowRight}{ArrowRight}{/Shift}{Delete}');
    expect(onChange).toHaveBeenCalledWith([{ id: 'a', person: '' }]);
    expect(screen.getByRole('alert')).toHaveTextContent('1行目の目標：空にはできません');
    expect(screen.getByRole('alert')).toHaveTextContent('1行目の優先度：空にはできません');
    await user.click(cell(4, 1));
    await user.keyboard('{Delete}');
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('必ず入れる欄が空の行には、入れると保存することを書いておく', async () => {
    start([{ ...row, goal: '' }]);
    expect(cell(1, 1)).toHaveTextContent('入力すると保存されます');
    expect(cell(2, 1).textContent).toBe('');
  });
});

describe('一覧の表としての使い方', () => {
  type Item = { id: string; goal: string; due: string };
  const pressed = vi.fn();
  const columns: SheetColumn[] = [
    { ...COLUMNS[0], sortable: true, help: '目標の説明' },
    { ...COLUMNS[1], sortable: true },
    {
      key: 'tree', label: 'ツリー', width: '20%', readOnly: true,
      text: (row) => (row.goal ? 'あり' : ''),
      render: (row) => (row.goal ? <button onClick={() => pressed(row.id)}>開く</button> : null),
    },
  ];
  const onChange = vi.fn();
  const props = { title: '測れる目標', columns, onChange, onDelete: vi.fn() };
  const show = (extra: Partial<Parameters<typeof SheetTable>[0]> = {}, canEdit = true) => {
    const ui = (more: Partial<Parameters<typeof SheetTable>[0]>) => (
      <ReadOnlyProvider value={{ canEdit, level: canEdit ? 'EDIT' : 'VIEW', loading: false }}>
        <SheetTable {...props} rows={[A, B]} {...extra} {...more} />
      </ReadOnlyProvider>
    );
    const { rerender } = render(ui({}));
    return { user: userEvent.setup(), update: (more: Partial<Parameters<typeof SheetTable>[0]>) => rerender(ui(more)) };
  };
  const names = () => table().map(([goal]) => goal);
  afterEach(() => vi.clearAllMocks());

  it('見出しを押して並べ替える。押せない表と閲覧だけの人にも、見出しの名前は同じに出る', async () => {
    const onToggle = vi.fn();
    const { user } = show({ sort: { current: 'goal', dir: 'asc', onToggle } }, false);
    expect(screen.getByRole('columnheader', { name: /目標/ })).toHaveAttribute('aria-sort', 'ascending');
    await user.click(screen.getByRole('button', { name: '期限' }));
    expect(onToggle).toHaveBeenCalledWith('due');
  });

  it('並べ替えたときだけ並び直し、書いている途中では行を動かさない', () => {
    const { update } = show({ orderKey: 'goal:asc' });
    update({ rows: [{ ...B, goal: '0' }, A], orderKey: 'goal:asc' });
    expect(names()).toEqual(['A', '0']);
    update({ rows: [{ ...B, goal: '0' }, A], orderKey: 'goal:desc' });
    expect(names()).toEqual(['0', 'A']);
  });

  it('他の方法で足された行は、空いている行の上に入る', () => {
    const { update } = show();
    const added: Item = { id: 'c', goal: 'C', due: '' };
    update({ rows: [A, B, added] });
    expect(names()).toEqual(['A', 'B', 'C']);
    expect(cell(3, 1)).toHaveTextContent('C');
  });

  it('直せない列は、打っても貼っても変わらず、貼れなかったことを知らせる。中のボタンは押せる', async () => {
    const { user } = show();
    await user.click(cell(1, 3));
    await user.keyboard('字{F2}{Delete}');
    expect(onChange).not.toHaveBeenCalled();
    await user.click(cell(2, 1));
    paste('B1\t3月\tほか');
    expect(onChange).toHaveBeenCalledWith([{ id: 'b', goal: 'B1', due: '3月' }]);
    expect(screen.getByRole('alert')).toHaveTextContent('「ツリー」の列には貼り付けできません');
    await user.click(within(cell(1, 3)).getByRole('button', { name: '開く' }));
    expect(pressed).toHaveBeenCalledWith('a');
  });

  it('行ごとの操作・行の見た目・行の下の詳しい内容・消すときの文を、画面ごとに決められる', async () => {
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true);
    const { user } = show({
      tableId: 'my-table',
      rowClass: (row) => (row.id === 'a' ? 'mark' : undefined),
      rowActions: (row) => <button onClick={() => pressed(`解決 ${row.id}`)}>解決</button>,
      rowDetail: (row) => (row.id === 'b' ? <p>Bの詳しい内容</p> : null),
      confirmDelete: (row) => `「${row.goal}」を消しますか？`,
    });
    const rows = within(grid()).getAllByRole('row');
    expect(rows[1]).toHaveClass('mark');
    expect(rows[2]).not.toHaveClass('mark');
    expect(rows[3]).toHaveTextContent('Bの詳しい内容');
    expect(screen.getAllByRole('button', { name: '解決' })).toHaveLength(2);
    await user.click(screen.getAllByRole('button', { name: '解決' })[1]);
    expect(pressed).toHaveBeenCalledWith('解決 b');
    await user.click(screen.getByRole('button', { name: '1行目を削除' }));
    expect(confirm).toHaveBeenCalledWith('「A」を消しますか？');
    expect(props.onDelete).toHaveBeenCalledWith(['a']);
  });

  it('行の数が決まっている表には、空いている行も削除も出さず、はみ出した行は知らせる', async () => {
    const { user } = show({ fixedRows: true });
    expect(within(grid()).getAllByRole('row')).toHaveLength(3);
    expect(screen.queryByRole('button', { name: '1行目を削除' })).toBeNull();
    await user.click(cell(2, 1));
    paste('B1\nC1\nD1');
    expect(onChange).toHaveBeenCalledWith([{ id: 'b', goal: 'B1' }]);
    expect(screen.getByRole('alert')).toHaveTextContent('行が不足しているため、下の2行は反映していません');
    await user.click(cell(2, 1));
    await user.keyboard('最後{Enter}');
    expect(input()).toHaveAccessibleName('2行目の目標');
  });

  it('まだ保存していない入力があれば、画面の「戻す」より先に、それを戻す', async () => {
    const onUndo = vi.fn().mockReturnValueOnce(true).mockReturnValue(false);
    const { user } = show({ onUndo });
    const seen = vi.fn((e: KeyboardEvent) => e.defaultPrevented);
    window.addEventListener('keydown', seen);
    await user.click(cell(1, 1));
    fireEvent.keyDown(input(), { key: 'z', metaKey: true });
    expect(seen).toHaveLastReturnedWith(true);
    fireEvent.keyDown(input(), { key: 'z', metaKey: true });
    expect(seen).toHaveLastReturnedWith(false);
    fireEvent.keyDown(input(), { key: 'z', metaKey: true, shiftKey: true });
    expect(onUndo).toHaveBeenCalledTimes(2);
    window.removeEventListener('keydown', seen);
  });
});

describe('Excel と同じ動かし方', () => {
  const C = { id: 'c', goal: '', due: '3月' };
  const D = { id: 'd', goal: 'D', due: '' };
  const at = () => input().getAttribute('aria-label');
  const chosen = () => within(grid()).getAllByRole('gridcell', { selected: true }).length;
  const drag = (from: Element, ...over: Element[]) => {
    fireEvent.mouseDown(from);
    over.forEach((el) => fireEvent.mouseEnter(el, { buttons: 1 }));
    fireEvent.mouseUp(over[over.length - 1] ?? from);
  };
  const handle = () => grid().querySelector('[data-fill]')!;
  const head = (name: RegExp) => screen.getByRole('columnheader', { name });
  // 大きさの無い jsdom では、見出しのどこを押しても「幅を変える線」とみなされるので、押す操作を直に送る
  const press = (el: Element, init = {}) => {
    fireEvent.mouseDown(el, init);
    fireEvent.mouseUp(el, init);
  };

  it('右下の四角を下へ引くと、選んだ範囲を繰り返して入れる。1回で保存する', async () => {
    const { user, onChange } = setup([A, B, C]);
    await user.click(cell(1, 1));
    await user.keyboard('{Shift>}{ArrowDown}{/Shift}');
    drag(handle(), cell(3, 1), cell(4, 1), cell(5, 1));
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(table()).toEqual([['A', '1月'], ['B', '2月'], ['A', '3月'], ['B', ''], ['A', '']]);
    expect(chosen()).toBe(5);
  });

  it('四角を引くのをやめたら、何も入れない。引いたあとは、なぞっても範囲は変わらない', async () => {
    const { user, onChange } = setup([A, B]);
    await user.click(cell(1, 1));
    drag(handle(), cell(2, 1), cell(1, 1));
    fireEvent.mouseEnter(cell(2, 2), { buttons: 1 });
    expect(onChange).not.toHaveBeenCalled();
    expect(chosen()).toBe(1);
  });

  it('選ぶ列では、同じ名前がいくつあっても、選んである値をそのまま入れる。直せない列は飛ばす', async () => {
    const options = [{ value: 'x', label: '同じ' }, { value: 'y', label: '同じ' }];
    const { user, onChange } = setup([{ ...A, goal: 'y' }, B], {
      columns: [{ ...COLUMNS[0], choice: { options } }, { ...COLUMNS[1], readOnly: true }],
    });
    await user.click(cell(1, 1));
    await user.keyboard('{Shift>}{ArrowRight}{/Shift}');
    drag(handle(), cell(2, 2));
    expect(onChange).toHaveBeenCalledWith([{ id: 'b', goal: 'y' }]);
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('見出しを押すと書いてある行までの列全体、行番号を押すと行全体を選ぶ。Shift か引っぱりで広げる', async () => {
    const { user } = setup([A, B, D]);
    press(head(/期限/));
    expect(chosen()).toBe(3);
    expect(copy()).toBe('1月\n2月\n');
    press(head(/目標/), { shiftKey: true });
    expect(chosen()).toBe(6);
    const numbers = within(grid()).getAllByRole('rowheader');
    await user.click(numbers[0]);
    expect(copy()).toBe('A\t1月');
    drag(numbers[0], numbers[1], numbers[2]);
    expect(chosen()).toBe(6);
    drag(head(/目標/), head(/期限/));
    expect(chosen()).toBe(6);
  });

  it('並べ替えは見出しの右の印で行い、見出しを押しても並びは変わらない', async () => {
    const onToggle = vi.fn();
    render(
      <ReadOnlyProvider value={{ canEdit: true, level: 'EDIT', loading: false }}>
        <SheetTable title="測れる目標" columns={[{ ...COLUMNS[0], sortable: true }]} rows={[A, B]} onChange={vi.fn()} sort={{ current: null, dir: 'asc', onToggle }} />
      </ReadOnlyProvider>,
    );
    const user = userEvent.setup();
    press(head(/目標/));
    expect(onToggle).not.toHaveBeenCalled();
    expect(chosen()).toBe(2);
    await user.click(screen.getByRole('button', { name: '目標' }));
    expect(onToggle).toHaveBeenCalledWith('goal');
  });

  it('Ctrl+矢印で書いてある所の端まで、Home と End で行の端まで動く。Shift で範囲を広げる', async () => {
    const { user } = setup([A, B, C, D]);
    await user.click(cell(1, 1));
    await user.keyboard('{Control>}{ArrowDown}{/Control}');
    expect(at()).toBe('2行目の目標');
    await user.keyboard('{Control>}{ArrowDown}{/Control}');
    expect(at()).toBe('4行目の目標');
    await user.keyboard('{Meta>}{ArrowUp}{/Meta}');
    expect(at()).toBe('2行目の目標');
    await user.keyboard('{End}');
    expect(at()).toBe('2行目の期限');
    await user.keyboard('{Shift>}{Home}{/Shift}');
    expect(chosen()).toBe(2);
    await user.keyboard('{Control>}{Home}{/Control}');
    expect(at()).toBe('1行目の目標');
    await user.keyboard('{Control>}{End}{/Control}');
    expect(at()).toBe('4行目の期限');
    await user.keyboard('{Control>}{Shift>}{Home}{/Shift}{/Control}');
    expect(chosen()).toBe(8);
  });

  it('右クリックで、コピー・貼り付け・消す・行を消す・新しい行を選べる', async () => {
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true);
    const { user, onChange, onDelete } = setup([A, B, D]);
    const writeText = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue();
    vi.spyOn(navigator.clipboard, 'readText').mockResolvedValue('貼った\t9月');
    const choose = async (on: Element, item: RegExp) => {
      fireEvent.contextMenu(on);
      await user.click(await screen.findByRole('menuitem', { name: item }));
    };
    await user.click(cell(1, 1));
    await user.keyboard('{Shift>}{ArrowDown}{/Shift}');
    await choose(cell(2, 1), /コピー/);
    expect(writeText).toHaveBeenCalledWith('A\nB');
    await choose(cell(3, 1), /貼り付け/);
    await vi.waitFor(() => expect(onChange).toHaveBeenLastCalledWith([{ id: 'd', goal: '貼った', due: '9月' }]));
    // 選んである範囲の中で押したときは、その範囲のまま。外で押したときは、そのマスを選び直す
    await choose(cell(3, 2), /内容をクリア/);
    expect(onChange).toHaveBeenLastCalledWith([{ id: 'd', goal: '', due: '' }]);
    await choose(cell(2, 2), /内容をクリア/);
    expect(onChange).toHaveBeenLastCalledWith([{ id: 'b', due: '' }]);
    await choose(cell(1, 1), /行を追加/);
    await vi.waitFor(() => expect(at()).toBe('3行目の目標'));
    const numbers = within(grid()).getAllByRole('rowheader');
    drag(numbers[0], numbers[1]);
    await choose(numbers[1], /2行を削除/);
    expect(confirm).toHaveBeenCalledWith('選択した2行を削除しますか？');
    expect(onDelete).toHaveBeenCalledWith(['a', 'b']);
  });

  it('貼り付けを許していないブラウザでは、キーでの貼り付け方を知らせる', async () => {
    const { user, onChange } = setup([A]);
    vi.spyOn(navigator.clipboard, 'readText').mockRejectedValue(new Error('NotAllowed'));
    fireEvent.contextMenu(cell(1, 1));
    await user.click(await screen.findByRole('menuitem', { name: /貼り付け/ }));
    expect(await screen.findByRole('alert')).toHaveTextContent('+ V');
    expect(onChange).not.toHaveBeenCalled();
  });

  it('閲覧だけの人と、書いている途中のセルでは、ブラウザのメニューのままにする', async () => {
    const { user } = setup([A]);
    await user.dblClick(cell(1, 1));
    expect(fireEvent.contextMenu(input())).toBe(true);
    cleanup();
    setup([A], { canEdit: false });
    expect(fireEvent.contextMenu(cell(1, 1))).toBe(true);
  });

  it('ページの「追加」から、最初の空いている行の1列目を選ぶ。保存はしない', async () => {
    const { onChange } = setup([A, B]);
    act(() => startNewRow('sheet-測れる目標'));
    expect(at()).toBe('3行目の目標');
    act(() => startNewRow('他の表'));
    expect(at()).toBe('3行目の目標');
    expect(onChange).not.toHaveBeenCalled();
    cleanup();
    setup([A], { canEdit: false });
    expect(() => act(() => startNewRow('sheet-測れる目標'))).not.toThrow();
  });

  it('「追加」では、選ぶ列ではなく、そのまま打てる列から始める', () => {
    const [goal, due] = COLUMNS;
    setup([A], { columns: [{ ...due, choice: { options: [] } }, { ...goal, required: true }] });
    act(() => startNewRow('sheet-測れる目標'));
    expect(at()).toBe('2行目の目標');
  });

  it('使い方の1行は、まだ1行も無いときだけ出す', () => {
    setup();
    expect(screen.getByText(/セルを選択して入力すると/)).toBeTruthy();
    cleanup();
    setup([A]);
    expect(screen.queryByText(/セルを選択して入力すると/)).toBeNull();
  });

  it('横に送っても、行が何のことか分かる列までは左に残す', () => {
    const [text, other] = COLUMNS;
    const pick = { ...other, choice: { options: [] } };
    expect(frozenCount([{ ...text, required: true }, other, pick])).toBe(1);
    expect(frozenCount([pick, { ...text, required: true }, other])).toBe(2);
    expect(frozenCount([{ ...pick, required: true }, text, other])).toBe(2);
    expect(frozenCount([text, other])).toBe(1);
    expect(frozenCount([text])).toBe(0);
  });
});
