import { createEvent, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resetTableWidths, saveTableWidths } from '@/lib/table-widths';
import { ResizableTable } from './resizable-table';

// jsdom には大きさが無いので、見出しは1列100pxで横に並んでいることにする。
const kept = () => JSON.parse(localStorage.getItem('tableColumns:t1') ?? 'null');
beforeEach(() => {
  localStorage.clear();
  resetTableWidths();
  vi.stubGlobal('PointerEvent', MouseEvent);
  vi.stubGlobal('fetch', vi.fn());
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    const at = this instanceof HTMLTableCellElement ? this.cellIndex : 0;
    return { left: at * 100, right: at * 100 + 100, width: 100, top: 0, bottom: 20, height: 20, x: at * 100, y: 0, toJSON: () => '' };
  });
});
afterEach(async () => {
  await new Promise((r) => setTimeout(r, 0));
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const show = (names = ['名前', '内容', '担当'], onSort = () => {}) => (
  <ResizableTable tableId="t1" className="w-full">
    <thead>
      <tr>{names.map((n) => <th key={n}><button type="button" onClick={onSort}>{n}</button></th>)}</tr>
    </thead>
    <tbody>
      {[0, 1].map((r) => (
        <tr key={r}>{names.map((n) => <td key={n}>{n === '担当' ? '固定' : <input aria-label={`${n}${r}`} defaultValue="" onBlur={(e) => blurred.push(`${n}${r}=${e.target.value}`)} />}</td>)}</tr>
      ))}
    </tbody>
  </ResizableTable>
);
const blurred: string[] = [];
const widths = () => Array.from(document.querySelectorAll('col')).map((c) => c.style.width);
const head = (name: string) => screen.getByRole('columnheader', { name });
const drag = (name: string, from: number, to: number) => {
  fireEvent.pointerDown(head(name), { clientX: from, button: 0 });
  fireEvent.pointerMove(window, { clientX: to });
  fireEvent.pointerUp(window, { clientX: to });
};

describe('列の幅を変えられる表', () => {
  it('はじめは、もとの並び方のまま', () => {
    render(show());
    expect(widths()).toEqual([]);
    expect(screen.getByRole('table').style.width).toBe('');
  });

  it('見出しの右の境目をつかむと、その列だけ幅が変わり、このブラウザの中に保存される', () => {
    render(show());
    drag('内容', 198, 268);
    expect(widths()).toEqual(['100px', '170px', '100px']);
    expect(screen.getByRole('table')).toHaveStyle({ width: '370px', tableLayout: 'fixed' });
    expect(kept()).toEqual({ 名前: 100, 内容: 170, 担当: 100 });
    expect(fetch).not.toHaveBeenCalled();
  });

  it('ドラッグの間、離す前から幅がマウスについてくる。前に保存した幅があっても同じ', () => {
    render(show());
    for (const [from, to, during, after] of [[198, 268, '170px', '180px'], [268, 208, '120px', '130px']] as const) {
      fireEvent.pointerDown(head('内容'), { clientX: 198, button: 0 });
      fireEvent.pointerMove(window, { clientX: 198 + (to - from) });
      expect(widths()[1]).toBe(during);
      fireEvent.pointerMove(window, { clientX: 198 + (to - from) + 10 });
      expect(widths()[1]).toBe(after);
      fireEvent.pointerUp(window, { clientX: 198 + (to - from) + 10 });
      expect(widths()[1]).toBe(after);
    }
  });

  it('見出しが見えない所まで下にスクロールしていても、行の境目をつかんで変えられる', () => {
    render(show());
    fireEvent.pointerDown(screen.getByLabelText('内容1').closest('td')!, { clientX: 198, button: 0 });
    fireEvent.pointerMove(window, { clientX: 268 });
    fireEvent.pointerUp(window, { clientX: 268 });
    expect(widths()).toEqual(['100px', '170px', '100px']);
  });

  it('行の境目から離れた所は、ふつうに押せる', () => {
    render(show());
    const down = createEvent.pointerDown(screen.getByLabelText('内容1'), { clientX: 190, button: 0 });
    fireEvent(screen.getByLabelText('内容1'), down);
    expect(down.defaultPrevented).toBe(false);
  });

  it('次の見出しの左の端をつかんでも、境目の列が変わる', () => {
    render(show());
    drag('内容', 102, 132);
    expect(widths()).toEqual(['130px', '100px', '100px']);
  });

  it('狭くしすぎない', () => {
    render(show());
    drag('名前', 99, -500);
    expect(widths()[0]).toBe('48px');
  });

  it('書きかけの欄は、幅を変えても消えない', () => {
    render(show());
    const at = screen.getByLabelText('名前0') as HTMLInputElement;
    fireEvent.input(at, { target: { value: '書きかけ' } });
    drag('内容', 198, 268);
    expect(screen.getByLabelText('名前0')).toBe(at);
    expect(at.value).toBe('書きかけ');
  });

  it('境目から離れた所では変わらず、並べ替えのボタンはそのまま押せる', () => {
    const onSort = vi.fn();
    render(show(undefined, onSort));
    drag('内容', 150, 300);
    fireEvent.click(screen.getByRole('button', { name: '内容' }));
    expect(widths()).toEqual([]);
    expect(onSort).toHaveBeenCalledTimes(1);
  });

  it('境目をダブルクリックすると、その列がもとの幅に戻る。全部戻れば、もとの並び方になる', () => {
    render(show());
    drag('内容', 198, 268);
    fireEvent.doubleClick(head('内容'), { clientX: 198 });
    expect(widths()).toEqual([]);
    expect(kept()).toBeNull();
  });

  it('保存した幅は、列の名前で当てる。あとから増えた列は、もとの幅で出る', () => {
    saveTableWidths('t1', { 内容: 300, 担当: 80 });
    const { rerender } = render(show(['名前', '内容', '担当']));
    expect(widths()).toEqual(['100px', '300px', '80px']);
    rerender(show(['内容', '担当']));
    expect(widths()).toEqual(['300px', '80px']);
  });

  it('Excel で選んだ範囲を貼ると、右と下のセルの欄に入る。欄の無いセルは飛ばす', async () => {
    blurred.length = 0;
    render(show());
    const at = screen.getByLabelText('名前0');
    at.focus();
    const paste = createEvent.paste(at, { clipboardData: { getData: (t: string) => (t === 'text/plain' ? 'あ\tい\tう\nか\tき\tく\nさ\tし' : '') } });
    fireEvent(at, paste);
    expect(paste.defaultPrevented).toBe(true);
    await waitFor(() => expect(blurred).toContain('内容1=き'));
    expect(['名前0', '内容0', '名前1', '内容1'].map((l) => (screen.getByLabelText(l) as HTMLInputElement).value)).toEqual(['あ', 'い', 'か', 'き']);
    expect(blurred).toEqual(expect.arrayContaining(['名前0=あ', '内容0=い', '名前1=か', '内容1=き']));
  });

  it('ふつうの文章を貼るときは、何もしない', () => {
    render(show());
    const at = screen.getByLabelText('名前0');
    const paste = createEvent.paste(at, { clipboardData: { getData: (t: string) => (t === 'text/plain' ? '1行目\n2行目' : '') } });
    fireEvent(at, paste);
    expect(paste.defaultPrevented).toBe(false);
  });

  describe('枠の幅が分かるとき', () => {
    beforeEach(() => void vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(500));

    it('前に保存した幅の合計が枠より狭くても、右に空白を作らない', () => {
      saveTableWidths('t1', { 名前: 60, 内容: 200, 担当: 60 });
      render(show());
      expect(widths()).toEqual(['60px', '380px', '60px']);
      expect(kept()).toEqual({ 名前: 60, 内容: 200, 担当: 60 });
    });

    it('狭めた分は右どなりの列が受け取り、表は枠いっぱいのまま', () => {
      saveTableWidths('t1', { 名前: 200, 内容: 200, 担当: 100 });
      render(show());
      drag('名前', 98, 48);
      expect(widths()).toEqual(['150px', '250px', '100px']);
      expect(kept()).toEqual({ 名前: 150, 内容: 250, 担当: 100 });
    });
  });
});
