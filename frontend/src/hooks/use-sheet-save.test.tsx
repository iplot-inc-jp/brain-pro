import { useState } from 'react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ReadOnlyProvider } from '@/components/read-only-context';
import { SheetTable, type SheetColumn } from '@/components/ui/sheet-table';
import { useSheetSave } from './use-sheet-save';

interface Item { id: string; name: string; memo: string | null }
const COLUMNS: SheetColumn[] = [
  { key: 'name', label: '名前', width: '50%', required: true },
  { key: 'memo', label: 'メモ', width: '50%' },
];

const api = { create: vi.fn(), update: vi.fn(), remove: vi.fn() };
/** サーバーと同じく、番号は向こうで付く */
let made = 0;
const settled = vi.fn();

function Page({ first }: { first: Item[] }) {
  const [items, setItems] = useState(first);
  const { sheet, alert, itemOf } = useSheetSave<Item>({
    name: 'items',
    items,
    toRow: ({ name, memo }) => ({ name, memo }),
    required: 'name',
    create: api.create,
    update: api.update,
    remove: api.remove,
    onSaved: (item) => setItems((now) => (now.some((i) => i.id === item.id) ? now.map((i) => (i.id === item.id ? item : i)) : [...now, item])),
    onRemoved: (id) => setItems((now) => now.filter((i) => i.id !== id)),
    onSettled: settled,
  });
  return (
    <>
      {alert}
      <SheetTable title="一覧" columns={COLUMNS} {...sheet} rowActions={(row) => <i>{itemOf(row)?.id ?? '番号なし'}</i>} />
    </>
  );
}

const A: Item = { id: 'a', name: 'A', memo: null };
const B: Item = { id: 'b', name: 'B', memo: 'ビー' };
const start = (first = [A, B]) => {
  render(
    <ReadOnlyProvider value={{ canEdit: true, level: 'EDIT', loading: false }}>
      <Page first={first} />
    </ReadOnlyProvider>,
  );
  return userEvent.setup();
};
const cell = (row: number, col: number) => within(screen.getAllByRole('row')[row]).getAllByRole('gridcell')[col - 1];
const texts = () => screen.getAllByRole('row').slice(1).map((r) => within(r).getAllByRole('gridcell').map((c) => c.textContent)).filter((r) => r.some(Boolean));
const paste = (text: string) => fireEvent.paste(document.activeElement!, { clipboardData: { getData: () => text } });

/** 返事を、こちらで決めたときに返す */
function hold<T>(mock: ReturnType<typeof vi.fn>, value: (...args: any[]) => T) {
  const waiting: (() => void)[] = [];
  mock.mockImplementation((...args: unknown[]) => new Promise<T>((done) => waiting.push(() => done(value(...args)))));
  return () => act(async () => waiting.shift()?.());
}

beforeEach(() => {
  made = 0;
  api.create.mockImplementation(async (cells) => ({ memo: null, ...cells, id: `new${++made}` }));
  api.update.mockImplementation(async (id, cells) => ({ ...(id === 'a' ? A : { ...B, id }), ...cells }));
  api.remove.mockResolvedValue(undefined);
});
afterEach(() => vi.resetAllMocks());

describe('useSheetSave（表の変更を、1行ずつ順に送る）', () => {
  it('返事を待たずに画面を変え、行ごとに順に送る。全部送り終えたら1回だけ知らせる', async () => {
    const answer = hold(api.update, (id, cells) => ({ ...(id === 'a' ? A : B), ...cells }));
    const user = start();
    await user.click(cell(1, 1));
    paste('A2\tメモ\nB2');
    expect(texts()).toEqual([['A2', 'メモ'], ['B2', 'ビー']]);
    expect(screen.getByRole('status')).toHaveTextContent('保存中…（残り2行）');
    expect(api.update).toHaveBeenCalledTimes(1);
    expect(api.update).toHaveBeenCalledWith('a', { name: 'A2', memo: 'メモ' });
    await answer();
    expect(api.update).toHaveBeenLastCalledWith('b', { name: 'B2' });
    expect(settled).not.toHaveBeenCalled();
    await answer();
    expect(settled).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('status')).toBeNull();
    expect(texts()).toEqual([['A2', 'メモ'], ['B2', 'ビー']]);
  });

  it('送っている間に同じ行を直しても、古い返事で消さない', async () => {
    const answer = hold(api.update, (_, cells) => ({ ...A, ...cells }));
    const user = start([A]);
    await user.click(cell(1, 1));
    await user.keyboard('A1{Tab}途中{Enter}');
    await user.click(cell(1, 1));
    await user.keyboard('A2{Enter}');
    await answer();
    expect(texts()[0]).toEqual(['A2', '途中']);
    expect(api.update).toHaveBeenCalledTimes(2);
    expect(api.update).toHaveBeenLastCalledWith('a', { memo: '途中', name: 'A2' });
  });

  it('空いている行に書くと、必ず入れる欄が入ったところで1行足す。あとで続けて直せる', async () => {
    const user = start([A]);
    await user.click(cell(2, 2));
    await user.keyboard('先にメモ{Enter}');
    expect(api.create).not.toHaveBeenCalled();
    expect(texts()[1]).toEqual(['入力すると保存されます', '先にメモ']);
    await user.click(cell(2, 1));
    await user.keyboard('新しい{Enter}');
    await waitFor(() => expect(screen.getByText('new1')).toBeTruthy());
    expect(api.create).toHaveBeenCalledWith({ memo: '先にメモ', name: '新しい' });
    expect(texts()).toEqual([['A', ''], ['新しい', '先にメモ']]);
    await user.click(cell(2, 2));
    await user.keyboard('直した{Enter}');
    await waitFor(() => expect(api.update).toHaveBeenCalledWith('new1', { memo: '直した' }));
    expect(api.create).toHaveBeenCalledTimes(1);
  });

  it('足している途中に同じ行を直すと、足し終えてから直した分を送る', async () => {
    const answer = hold(api.create, (cells) => ({ memo: null, ...cells, id: 'n' }));
    api.update.mockImplementation(async (id, cells) => ({ id, name: '一', memo: null, ...cells }));
    const user = start([]);
    await user.click(cell(1, 1));
    await user.keyboard('一{Tab}メモ{Enter}');
    await answer();
    await waitFor(() => expect(api.update).toHaveBeenCalledWith('n', { memo: 'メモ' }));
    expect(api.create).toHaveBeenCalledTimes(1);
    expect(texts()).toEqual([['一', 'メモ']]);
  });

  it('送れなかったら入力を残して知らせ、もう一度送るか、取り消すかを選べる', async () => {
    api.update.mockRejectedValueOnce(new Error('名前は200文字以内で入力してください'));
    const user = start([A]);
    await user.click(cell(1, 1));
    await user.keyboard('長い名前{Enter}');
    expect(await screen.findByRole('alert')).toHaveTextContent('1行を保存できませんでした。名前は200文字以内で入力してください');
    expect(texts()[0][0]).toBe('長い名前');
    await user.click(screen.getByRole('button', { name: '再保存' }));
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
    expect(api.update).toHaveBeenCalledTimes(2);

    api.update.mockRejectedValueOnce(new Error('だめ'));
    await user.click(cell(1, 1));
    await user.keyboard('まちがい{Enter}');
    await user.click(await screen.findByRole('button', { name: '入力を取消' }));
    expect(screen.queryByRole('alert')).toBeNull();
    expect(texts()[0][0]).toBe('長い名前');
  });

  it('行を消す。消せなかったら、行を戻して知らせる', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    api.remove.mockRejectedValueOnce(new Error('消せません'));
    const user = start();
    await user.click(screen.getByRole('button', { name: '1行目を削除' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('消せません');
    expect(texts()).toHaveLength(2);
    await user.click(screen.getByRole('button', { name: '1行目を削除' }));
    await waitFor(() => expect(texts()).toEqual([['B', 'ビー']]));
    expect(api.remove).toHaveBeenLastCalledWith('a');
  });

  it('まだ送っていない行の入力は、⌘Z で1つずつ戻る。送ったあとは画面の「戻す」に任せる', async () => {
    const user = start([A]);
    await user.click(cell(2, 2));
    await user.keyboard('一{Enter}二{Enter}');
    const undo = () => fireEvent.keyDown(document.activeElement!, { key: 'z', metaKey: true });
    expect(undo()).toBe(false);
    expect(texts().map((r) => r[1])).toEqual(['', '一']);
    expect(undo()).toBe(false);
    expect(texts()).toHaveLength(1);
    expect(undo()).toBe(true);
    await user.click(cell(1, 2));
    await user.keyboard('メモ{Enter}');
    expect(undo()).toBe(true);
  });

  it('送り終わる前にページを閉じようとしたら、引き止める', async () => {
    const answer = hold(api.update, (_, cells) => ({ ...A, ...cells }));
    const user = start([A]);
    const leave = () => window.dispatchEvent(new Event('beforeunload', { cancelable: true }));
    expect(leave()).toBe(true);
    await user.click(cell(1, 1));
    await user.keyboard('書きかけ');
    let kept = true;
    act(() => { kept = leave(); });
    expect(kept).toBe(false);
    await answer();
    expect(leave()).toBe(true);
  });
});

describe('ほかの行のすぐ下に足す', () => {
  function Splitter() {
    const [items, setItems] = useState([A, B]);
    const { sheet } = useSheetSave<Item>({
      name: 'items',
      items,
      toRow: ({ name, memo }) => ({ name, memo }),
      required: 'name',
      create: api.create,
      update: api.update,
      remove: api.remove,
      onSaved: (item) => setItems((now) => [...now, item]),
      onRemoved: () => {},
    });
    return (
      <>
        <button onClick={() => sheet.onChange([{ id: 'x', after: 'a', name: 'A2' }, { id: 'y', after: 'x', name: 'A3' }])}>分割</button>
        <SheetTable title="一覧" columns={COLUMNS} {...sheet} />
      </>
    );
  }
  it('画面ではすぐ下に出て、サーバーには、向こうで付いた番号で場所を伝える', async () => {
    render(
      <ReadOnlyProvider value={{ canEdit: true, level: 'EDIT', loading: false }}>
        <Splitter />
      </ReadOnlyProvider>,
    );
    await userEvent.setup().click(screen.getByRole('button', { name: '分割' }));
    expect(texts().map(([name]) => name)).toEqual(['A', 'A2', 'A3', 'B']);
    await waitFor(() => expect(api.create).toHaveBeenCalledTimes(2));
    const first = await api.create.mock.results[0].value;
    expect(api.create.mock.calls.map(([cells]) => cells)).toEqual([{ after: 'a', name: 'A2' }, { after: first.id, name: 'A3' }]);
    expect(texts().map(([name]) => name)).toEqual(['A', 'A2', 'A3', 'B']);
  });
});
