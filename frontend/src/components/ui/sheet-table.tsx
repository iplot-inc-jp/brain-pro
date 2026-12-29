'use client';

import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { PickDialog } from '@/components/ui/pick-field';
import { ResizableTable } from '@/components/ui/resizable-table';
import { useReadOnly } from '@/components/read-only-context';
import { parseTsv, toTsv } from '@/lib/sheet';
import { cn } from '@/lib/utils';
import { frozenCount, picksValue, readText, textOf, type SheetChange, type SheetColumn, type SheetRow } from './sheet-columns';
import { SheetHead, useFrozenColumns, type SheetSort } from './sheet-head';
import { commandKey, SheetMenu, type SheetMenuItem } from './sheet-menu';
import { CONTROLS, SheetTableRow, type SheetRowEvents } from './sheet-row';

export type { SheetChange, SheetColumn, SheetRow } from './sheet-columns';

/** 選んでいる範囲。row / col がいま居るセルで、toRow / toCol が反対側の角。 */
interface Selection {
  row: number;
  col: number;
  toRow: number;
  toCol: number;
}

const MIN_ROWS = 5;
const MIN_BLANK = 2;
/** 入れられなかったマスを、これより多くは並べない */
const MAX_NOTICES = 5;

const newIds = (count: number) => Array.from({ length: Math.max(0, count) }, () => crypto.randomUUID());
const sameValue = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const starters = new Map<string, () => void>();
/** その表の、最初の空いている行を選んで見せる。書くまでは何も保存しない。ページの「追加」ボタンから呼ぶ。 */
export function startNewRow(tableId: string): void {
  starters.get(tableId)?.();
}

const emptyLike = (value: unknown) => (Array.isArray(value) ? [] : '');

export interface SheetTableProps {
  title: string;
  columns: readonly SheetColumn[];
  rows: readonly SheetRow[];
  onChange: (changes: SheetChange[]) => void;
  onDelete?: (ids: string[]) => void;
  /** 行の数が決まっている表。空いている行と削除を出さない */
  fixedRows?: boolean;
  /** 列の幅を覚える名前。なければ題名から作る */
  tableId?: string;
  /** 表の上に題名を出さない（ページの見出しで分かるとき） */
  hideTitle?: boolean;
  /** 書いていないときも出しておく行の数 */
  minRows?: number;
  /** 1行も無いときの、使い方の1行を出さない（同じページに表がいくつも並ぶとき） */
  hideHint?: boolean;
  /** これより狭いときは、表の中で横に動かす（例: '80rem'） */
  minWidth?: string;
  /** 見出しの右の印での並べ替え（useTableSort の値） */
  sort?: SheetSort;
  /**
   * 並べ替えや絞り込みを表す文字。変わったときだけ、rows の順に並べ直す。
   * 変わらない間は、値を直しても行は動かない。
   */
  orderKey?: string;
  rowClass?: (row: SheetRow) => string | undefined;
  /** 行の右端の、削除の左に置くボタン */
  rowActions?: (row: SheetRow) => React.ReactNode;
  /** 行のすぐ下に開いて見せる内容 */
  rowDetail?: (row: SheetRow) => React.ReactNode;
  /** 削除する前に確かめる文 */
  confirmDelete?: (row: SheetRow) => string;
  /** 表の最後に足す行（削除済みの行など）。columns は、またがる列の数 */
  footer?: (columns: number) => React.ReactNode;
  /** 1行も無いときの文。渡すと、例は出さない */
  emptyText?: string;
  /** 表の上の右に出す短い文（保存の途中など） */
  note?: React.ReactNode;
  /** まだ送っていない入力を1つ戻す。戻すものが無ければ false（画面の「戻す」に任せる） */
  onUndo?: () => boolean;
}

/**
 * Excel のように使える表。
 *
 *  - セルを選んで打つと書き換わる。矢印・Tab・Enter で動き、範囲のコピーと貼り付け、
 *    Delete、右下の四角での続きの入力、右クリックのメニューが使える。見出しと左の列は、送っても残る。
 *   下にはいつも空いている行がある。元に戻す（Ctrl / ⌘ + Z）は、画面の「戻す」に任せる。
 *  - 選んでいるセルには、見えない入力欄を置いて文字を待つ。日本語の変換を、
 *    打ち始めの1文字目から受け取るため。
 *  - 保存は呼び出し側に任せる。1回の操作（貼り付けなど）を、まとめて1回で渡す。
 */
export function SheetTable({
  title,
  columns,
  rows,
  onChange,
  onDelete,
  fixedRows,
  tableId = `sheet-${title}`,
  hideTitle,
  hideHint,
  minRows = MIN_ROWS,
  minWidth,
  sort,
  orderKey,
  rowClass,
  rowActions,
  rowDetail,
  confirmDelete,
  footer,
  emptyText,
  note,
  onUndo,
}: SheetTableProps) {
  const { canEdit } = useReadOnly();
  const canAdd = canEdit && !fixedRows;
  const cellId = useId();
  const [blanks, setBlanks] = useState(() => newIds(Math.max(MIN_BLANK, minRows - rows.length)));
  const [selection, setSelection] = useState<Selection | null>(null);
  // null のときは「選んでいるだけ」。打ち始めると文字が入る。
  const [draft, setDraftState] = useState<string | null>(null);
  // 選ぶ画面を開いている間は、始めに入れておく検索の言葉。閉じていれば null。
  const [picking, setPicking] = useState<string | null>(null);
  const [notices, setNotices] = useState<string[]>([]);
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  /** 四角を引いている先の行 */
  const [fillTo, setFillTo] = useState<number | null>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  /** いま引いているもの。押したままよそへ出て離しても終わる */
  const dragging = useRef<'cell' | 'row' | 'column' | 'fill' | null>(null);
  const draftRef = useRef<string | null>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const movedByKey = useRef(false);
  const touch = useRef(false);
  const events = useRef<SheetRowEvents>(null) as React.MutableRefObject<SheetRowEvents | null>;
  // 保存の順番で行が入れ替わらないよう、最初に見えた順を覚えておく（消した行も、戻す場所のために残す）。
  const order = useRef<{ key?: string; ids: string[] }>({ ids: [] });

  const saved = new Map(rows.map((row) => [row.id, row]));
  const blankIds = canAdd ? blanks : [];
  const before = order.current.key === orderKey ? order.current.ids : [];
  const seen = new Set(before);
  const lastSeen = rows.findLastIndex((row) => seen.has(row.id));
  // ほかの方法で足された行は、書いてある行のすぐ下（空いている行の上）に入れる。
  const end = before.findLastIndex((id) => saved.has(id)) + 1;
  const placed = [...before.slice(0, end), ...rows.slice(lastSeen + 1).map((row) => row.id), ...before.slice(end), ...blankIds];
  // 間に足された行は、rows での1つ上の行のすぐ下に入れる。
  rows.slice(0, lastSeen + 1).forEach(({ id }, i) => {
    if (!seen.has(id)) placed.splice(i === 0 ? 0 : placed.indexOf(rows[i - 1].id) + 1, 0, id);
  });
  order.current = { key: orderKey, ids: Array.from(new Set(placed)) };
  const shown: SheetRow[] = order.current.ids
    .filter((id) => saved.has(id) || blankIds.includes(id))
    .map((id) => saved.get(id) ?? { id });

  const isBlank = (row: SheetRow) => columns.every((column) => !textOf(row, column).trim());
  let trailing = 0;
  while (trailing < shown.length && isBlank(shown[shown.length - 1 - trailing])) trailing++;

  useEffect(() => {
    if (canAdd && trailing < MIN_BLANK) setBlanks((now) => [...now, ...newIds(MIN_BLANK - trailing)]);
  }, [canAdd, trailing]);

  const hasTable = canEdit || shown.length > 0;
  const frozen = frozenCount(columns);
  useFrozenColumns(boxRef, frozen, hasTable);

  useEffect(() => {
    const start = () => events.current?.startNew();
    starters.set(tableId, start);
    return () => {
      if (starters.get(tableId) === start) starters.delete(tableId);
    };
  }, [tableId]);

  // 行が減って、選んでいた場所が無くなったとき。
  const sel = selection && selection.row < shown.length ? selection : null;
  const active = sel ?? { row: 0, col: 0 };

  useLayoutEffect(() => {
    if (!sel || picking !== null) return;
    const el = inputRef.current;
    if (!el) return;
    el.focus({ preventScroll: true });
    // 範囲を広げたときは、広げた先の角を見せる。
    const corner = el.closest('tbody')?.querySelector(`[data-row="${sel.toRow}"]`)?.children[sel.toCol + 1];
    if (movedByKey.current) corner?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
    movedByKey.current = false;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selection, sel === null, picking]);

  useLayoutEffect(() => {
    // 直し始めたら、文章の終わりから書けるようにする。
    const el = inputRef.current;
    if (draft !== null && el) el.setSelectionRange(el.value.length, el.value.length);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draft === null]);

  const setDraft = (text: string | null) => {
    draftRef.current = text;
    setDraftState(text);
  };

  // ---- 値を変える ---------------------------------------------------------------

  /** 変わる列だけを、まとめて1回で渡す。 */
  const apply = (changes: SheetChange[]) => {
    const effective = changes.flatMap(({ id, ...cells }): SheetChange[] => {
      const row = saved.get(id);
      const changed = Object.entries(cells).filter(([key, value]) => !sameValue(row?.[key] ?? emptyLike(value), value));
      return changed.length > 0 ? [{ id, ...Object.fromEntries(changed) }] : [];
    });
    if (effective.length > 0) onChange(effective);
  };

  /**
   * 書いた・貼り付けた文字を入れる。入れられなかったマスは、そのままにして知らせる。
   * from を渡すと、その行の値をそのまま写す（同じ名前の候補がいくつあっても、迷わない）。
   */
  const write = (cells: { row: SheetRow; r: number; column: SheetColumn; text: string; from?: SheetRow }[], problems: string[] = []) => {
    const changes = new Map<string, SheetChange>();
    const locked = new Set<string>();
    for (const { row, r, column, text, from } of cells) {
      if (column.readOnly && text && text !== textOf(row, column)) locked.add(column.label);
      const read = from && text && !column.custom ? { cells: { [column.key]: from[column.key] } } : readText(row, column, text);
      if ('problem' in read) problems.push(`${r + 1}行目の${column.label}：${read.problem}`);
      else changes.set(row.id, { ...changes.get(row.id), ...read.cells, id: row.id });
    }
    if (locked.size > 0) problems.push(`「${Array.from(locked).join('」「')}」の列には貼り付けできません。他の列だけ反映しました`);
    setNotices(problems);
    apply(Array.from(changes.values()));
  };

  const commit = () => {
    const text = draftRef.current;
    if (text === null) return;
    setDraft(null);
    write([{ row: shown[active.row], r: active.row, column: columns[active.col], text: text.trim() }]);
  };

  const remove = (targets: readonly SheetRow[], label: string) => {
    const written = targets.filter((row) => !isBlank(row));
    const question =
      targets.length > 1 ? `選択した${targets.length}行を削除しますか？` : (confirmDelete?.(targets[0]) ?? `${title}の${label}を削除しますか？`);
    if (written.length > 0 && !window.confirm(question)) return;
    const ids = targets.map((row) => row.id);
    setSelection(null);
    setBlanks((now) => now.filter((id) => !ids.includes(id)));
    const known = ids.filter((id) => saved.has(id));
    if (known.length > 0) onDelete?.(known);
  };

  // ---- 選ぶ・動く ----------------------------------------------------------------

  const select = (row: number, col: number) => {
    commit();
    setPicking(null);
    setSelection({ row, col, toRow: row, toCol: col });
  };
  const extend = (toRow: number, toCol: number) => {
    commit();
    if (sel) setSelection({ ...sel, toRow, toCol });
  };
  const edit = (row: number, col: number) => {
    if (columns[col].readOnly) return;
    if (picksValue(columns[col])) setPicking('');
    else if (draftRef.current === null) setDraft(textOf(shown[row], columns[col]));
  };

  const clampRow = (row: number) => Math.min(Math.max(row, 0), shown.length - 1);
  const clampCol = (col: number) => Math.min(Math.max(col, 0), columns.length - 1);
  /** いちばん下の行に書いて先へ進むときは、行を1つ足して続けて書けるようにする。 */
  const growIfWritten = (): boolean => {
    if (!canAdd || active.row !== shown.length - 1 || !draftRef.current?.trim()) return false;
    setBlanks((now) => [...now, ...newIds(1)]);
    return true;
  };
  const move = (down: number, right: number) => {
    movedByKey.current = true;
    select(down > 0 && growIfWritten() ? active.row + 1 : clampRow(active.row + down), clampCol(active.col + right));
  };
  /** Tab での移動。端まで来たら次の行へ。表の終わりでは false（次の項目へ進ませる）。 */
  const tab = (step: 1 | -1): boolean => {
    const at = active.row * columns.length + active.col + step;
    if (at < 0 || (at >= shown.length * columns.length && !growIfWritten())) return false;
    movedByKey.current = true;
    select(Math.floor(at / columns.length), at % columns.length);
    return true;
  };

  /** 書いてあるいちばん下の行 */
  const lastWritten = Math.max(0, shown.length - trailing - 1);
  /** キーで動く。more なら、いまの場所を残して範囲を広げる。 */
  const goTo = (row: number, col: number, more: boolean) => {
    movedByKey.current = true;
    if (more && sel) extend(row, col);
    else select(row, col);
  };
  /** Ctrl（⌘）+ 矢印。続けて書いてある所の端か、次に書いてある所まで進む。 */
  const jump = (row: number, col: number, down: number, right: number): [number, number] => {
    const inside = (r: number, c: number) => r >= 0 && r < shown.length && c >= 0 && c < columns.length;
    const filled = (r: number, c: number) => inside(r, c) && !!textOf(shown[r], columns[c]).trim();
    const along = filled(row, col) && filled(row + down, col + right);
    let [r, c] = [row, col];
    while (inside(r + down, c + right) && !(along && !filled(r + down, c + right))) {
      [r, c] = [r + down, c + right];
      if (!along && filled(r, c)) break;
    }
    return [r, c];
  };

  const range = sel && {
    top: Math.min(sel.row, clampRow(sel.toRow)),
    bottom: Math.max(sel.row, clampRow(sel.toRow)),
    left: Math.min(sel.col, sel.toCol),
    right: Math.max(sel.col, sel.toCol),
  };
  const isMany = !!range && (range.top !== range.bottom || range.left !== range.right);
  const selectedRows = range ? shown.slice(range.top, range.bottom + 1) : [];
  const selectedColumns = range ? columns.slice(range.left, range.right + 1) : [];
  const fill = (text: string) =>
    write(selectedRows.flatMap((row, i) => selectedColumns.map((column) => ({ row, r: (range?.top ?? 0) + i, column, text }))));

  const drag = (kind: NonNullable<typeof dragging.current>) => {
    dragging.current = kind;
    const end = () => {
      if (dragging.current === 'fill') events.current?.drop();
      dragging.current = null;
    };
    window.addEventListener('mouseup', end, { once: true });
  };
  const dropFill = () => {
    setFillTo(null);
    if (fillTo === null || !range) return;
    const height = range.bottom - range.top + 1;
    write(
      shown.slice(range.bottom + 1, fillTo + 1).flatMap((row, i) => {
        const from = shown[range.top + (i % height)];
        return selectedColumns
          .filter((column) => !column.readOnly)
          .map((column) => ({ row, r: range.bottom + 1 + i, column, text: textOf(from, column), from }));
      }),
    );
    setSelection({ row: range.top, col: range.left, toRow: fillTo, toCol: range.right });
  };

  // ---- 入力 ---------------------------------------------------------------------

  const onKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    // 変換中の Enter や矢印は、変換のためのもの。
    if (e.nativeEvent.isComposing || e.keyCode === 229) return;
    const command = e.metaKey || e.ctrlKey;

    if (draft !== null) {
      if (e.key === 'Escape') {
        e.preventDefault();
        setDraft(null);
      } else if (e.key === 'Tab') {
        if (tab(e.shiftKey ? -1 : 1)) e.preventDefault();
      } else if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        if (e.altKey || command) {
          const el = e.currentTarget;
          el.setRangeText('\n', el.selectionStart, el.selectionEnd, 'end');
          setDraft(el.value);
        } else {
          move(1, 0);
        }
      }
      return;
    }

    const arrow = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] }[e.key];
    if (arrow) {
      const [row, col] = e.shiftKey && sel ? [sel.toRow, sel.toCol] : [active.row, active.col];
      if (command) goTo(...jump(row, col, arrow[0], arrow[1]), e.shiftKey);
      else goTo(clampRow(row + arrow[0]), clampCol(col + arrow[1]), e.shiftKey);
    } else if (e.key === 'Home') {
      goTo(command ? 0 : e.shiftKey && sel ? sel.toRow : active.row, 0, e.shiftKey);
    } else if (e.key === 'End') {
      goTo(command ? lastWritten : e.shiftKey && sel ? sel.toRow : active.row, columns.length - 1, e.shiftKey);
    } else if (e.key === 'Tab') {
      if (!tab(e.shiftKey ? -1 : 1)) return;
    } else if (e.key === 'Enter') {
      move(e.shiftKey ? -1 : 1, 0);
    } else if (e.key === 'F2') {
      edit(active.row, active.col);
    } else if (e.key === 'Delete' || e.key === 'Backspace') {
      fill('');
    } else if (command && !e.shiftKey && e.key.toLowerCase() === 'z') {
      if (!onUndo?.()) return;
    } else if (command && e.key.toLowerCase() === 'a') {
      setSelection({ row: 0, col: 0, toRow: shown.length - 1, toCol: columns.length - 1 });
    } else {
      return;
    }
    e.preventDefault();
  };

  const onType = (text: string) => {
    if (columns[active.col].readOnly) return;
    if (draftRef.current === null && picksValue(columns[active.col])) setPicking(text);
    else setDraft(text);
  };

  const copied = () => toTsv(selectedRows.map((row) => selectedColumns.map((column) => textOf(row, column))));
  const onCopy = (e: React.ClipboardEvent, cut: boolean) => {
    if (draft !== null) return;
    e.preventDefault();
    e.clipboardData.setData('text/plain', copied());
    if (cut) fill('');
  };

  const pasteText = (text: string) => {
    if (!range) return;
    let table = parseTsv(text);
    if (table.length === 1 && table[0].length === 1 && isMany) {
      fill(table[0][0].trim());
      return;
    }
    const targets = columns.slice(range.left);
    // 見出しごとコピーしてきたときは、見出しの行を入れない。
    if (table.length > 1 && table[0].every((text, i) => !targets[i] || text.trim() === targets[i].label)) {
      table = table.slice(1);
    }
    const room = fixedRows ? shown.length - range.top : table.length;
    const over = Math.max(0, table.length - room);
    table = table.slice(0, room);
    write(
      table.flatMap((cells, i) => {
        const row = shown[range.top + i] ?? { id: crypto.randomUUID() };
        return cells.slice(0, targets.length).map((text, j) => ({ row, r: range.top + i, column: targets[j], text: text.trim() }));
      }),
      over > 0 ? [`行が不足しているため、下の${over}行は反映していません`] : [],
    );
    setSelection({
      row: range.top,
      col: range.left,
      toRow: range.top + table.length - 1,
      toCol: clampCol(range.left + Math.max(...table.map((cells) => cells.length)) - 1),
    });
  };

  const onPaste = (e: React.ClipboardEvent) => {
    if (draft !== null || !range) return;
    e.preventDefault();
    pasteText(e.clipboardData.getData('text/plain'));
  };

  // ---- 右クリックのメニュー -------------------------------------------------------

  const startNew = () => {
    // 選ぶ列から始めると、1文字目で選ぶ画面が開いてしまう
    const typed = columns.findIndex((column) => !column.choice && !column.custom && !column.readOnly);
    if (canAdd) goTo(shown.length - trailing, Math.max(0, typed), false);
  };
  const byKeys = (what: string, letter: string) => () => setNotices([`${what}は、セルを選択して ${commandKey(letter)} を押してください`]);
  const menuItems = (): SheetMenuItem[][] => [
    [
      { label: 'コピー', keys: commandKey('C'), onSelect: () => void navigator.clipboard.writeText(copied()).catch(byKeys('コピー', 'C')) },
      {
        label: '貼り付け',
        keys: commandKey('V'),
        onSelect: () => void navigator.clipboard.readText().then((text) => events.current?.pasteText(text), byKeys('貼り付け', 'V')),
      },
      { label: '内容をクリア', keys: 'Delete', onSelect: () => fill('') },
    ],
    canAdd
      ? [
          { label: '行を追加（最下行）', onSelect: startNew },
          {
            label: selectedRows.length > 1 ? `選択した${selectedRows.length}行を削除` : 'この行を削除',
            danger: true,
            onSelect: () => remove(selectedRows, `${(range?.top ?? 0) + 1}行目`),
          },
        ]
      : [],
  ];

  // ---- 見た目 --------------------------------------------------------------------

  if (!hasTable) {
    return (
      <section aria-label={title} className="space-y-2">
        {!hideTitle && <h3 className="text-xs font-semibold text-gray-700">{title}</h3>}
        <p className="text-xs text-gray-500">{emptyText ?? '（未記入）'}</p>
      </section>
    );
  }

  events.current = {
    selectRow: (r, more) => {
      commit();
      setPicking(null);
      drag('row');
      setSelection({ row: more && sel ? sel.row : r, col: 0, toRow: r, toCol: columns.length - 1 });
    },
    selectColumn: (c, more) => {
      commit();
      setPicking(null);
      drag('column');
      setSelection({ row: 0, col: more && sel ? sel.col : c, toRow: lastWritten, toCol: c });
    },
    dragRow: (r) => {
      if (dragging.current === 'row') extend(r, columns.length - 1);
    },
    dragColumn: (c) => {
      if (dragging.current === 'column') extend(lastWritten, c);
    },
    grab: () => drag('fill'),
    drop: dropFill,
    menu: (r, c, e) => {
      // リンクの上と、指で押したときは、ブラウザのメニューのまま。
      if (!canEdit || touch.current || (e.target as Element).closest('a')) return;
      e.preventDefault();
      const chosen = range && r >= range.top && r <= range.bottom && (c === null ? range.left === 0 && range.right === columns.length - 1 : c >= range.left && c <= range.right);
      if (!chosen) {
        select(r, c ?? 0);
        if (c === null) setSelection({ row: r, col: 0, toRow: r, toCol: columns.length - 1 });
      }
      setMenu({ x: e.clientX, y: e.clientY });
    },
    pasteText,
    startNew,
    touch: (byTouch) => {
      touch.current = byTouch;
    },
    press: (r, c, e) => {
      // 隠した入力欄から、フォーカスを外さない。
      e.preventDefault();
      // Mac の Ctrl + クリックは右クリック。選んである範囲を崩さない。
      if (e.ctrlKey && range && r >= range.top && r <= range.bottom && c >= range.left && c <= range.right) return;
      drag('cell');
      if (e.shiftKey && sel) {
        extend(r, c);
        return;
      }
      const panelOpen = picking !== null && !!sel && !!columns[sel.col].custom?.panel;
      select(r, c);
      if (panelOpen && columns[c].custom?.panel) setPicking('');
      else if (touch.current && !(e.target as Element).closest(CONTROLS)) edit(r, c);
    },
    drag: (r, c) => {
      if (dragging.current === 'fill') setFillTo(range && r > range.bottom ? r : null);
      else if (dragging.current === 'row') extend(r, columns.length - 1);
      else if (dragging.current === 'column') extend(lastWritten, c);
      else if (dragging.current && sel && draft === null && picking === null) extend(r, c);
    },
    edit,
    focus: (r, c) => {
      if (!sel) setSelection({ row: r, col: c, toRow: r, toCol: c });
    },
    type: onType,
    compose: () => {
      if (draftRef.current === null) onType('');
    },
    keyDown: onKeyDown,
    copy: onCopy,
    paste: onPaste,
    pick: () => setPicking(''),
    remove: (row, label) => remove([row], label),
  };
  const target = picking !== null && sel ? { row: shown[sel.row], column: columns[sel.col], label: `${sel.row + 1}行目の${columns[sel.col].label}` } : null;
  const pickedChoice = target?.column.choice;
  const hasActions = canAdd || (canEdit && !!rowActions);
  const hint = canEdit && !hideHint && rows.length === 0;
  const canFill = !!range && draft === null && picking === null && fillTo === null && range.bottom < shown.length - 1 && selectedColumns.some((column) => !column.readOnly);

  return (
    <section
      aria-label={title}
      className="space-y-2"
      onBlur={(e) => {
        commit();
        if (e.currentTarget.contains(e.relatedTarget)) return;
        // 別のアプリ（Excel など）へ移っただけなら、戻ったときのために場所を覚えておく。
        if (picking === null && !menu && document.activeElement !== e.target) setSelection(null);
      }}
    >
      {(!hideTitle || hint || note) && (
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          {!hideTitle && <h3 className="text-xs font-semibold text-gray-700">{title}</h3>}
          {hint && (
            <p className="hidden text-xs text-gray-500 md:block">
              セルを選択して入力すると上書きされます。Excel からの一括貼り付けもできます。
            </p>
          )}
          {note}
        </div>
      )}
      {notices.length > 0 && (
        <div role="alert" className="flex items-start gap-2 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900">
          <div className="min-w-0 flex-1 break-words">
            <p className="font-medium">入力できなかったセルがあります。元の値のままです。</p>
            <ul className="mt-1 list-disc space-y-0.5 pl-5">
              {notices.slice(0, MAX_NOTICES).map((text, i) => (
                <li key={i}>{text}</li>
              ))}
            </ul>
            {notices.length > MAX_NOTICES && <p className="mt-1">ほか{notices.length - MAX_NOTICES}か所</p>}
          </div>
          <button type="button" aria-label="閉じる" onClick={() => setNotices([])} className="rounded p-1 hover:bg-amber-100">
            <X className="h-4 w-4" />
          </button>
        </div>
      )}
      {emptyText && rows.length === 0 && <p className="text-sm text-gray-500">{emptyText}</p>}
      {/* 見出しと左の列を残すため、長い表は箱の中で送る。高さは、画面の上に残る帯（3rem）の下に収まるまで。残した見出しが帯の上に出ないよう、重なりは箱の中に閉じる（isolate） */}
      <div ref={boxRef} className="isolate max-h-[calc(100dvh-5rem)] overflow-auto [container-type:inline-size]">
        <ResizableTable
          tableId={tableId}
          role="grid"
          aria-label={title}
          className={cn('w-full table-fixed border-separate border-spacing-0 border-l border-t border-gray-300 bg-white', !minWidth && 'min-w-[52rem]')}
          style={minWidth ? { minWidth } : undefined}
        >
          <colgroup>
            <col className="w-10" />
            {columns.map((column) => (
              <col key={column.key} style={{ width: column.width }} />
            ))}
            {hasActions && <col className={rowActions ? 'w-[5.75rem]' : 'w-9'} />}
          </colgroup>
          <SheetHead
            columns={columns}
            sort={sort}
            canEdit={canEdit}
            from={range ? range.left : -1}
            to={range ? range.right : -1}
            frozen={frozen}
            actions={hasActions ? (rowActions ? 'wide' : 'icon') : undefined}
            on={events}
          />
          <tbody>
            {shown.map((row, r) => {
              const here = canEdit && r === active.row;
              const inRange = !!range && r >= range.top && r <= range.bottom;
              const isFilling = !!range && fillTo !== null && r > range.bottom && r <= fillTo;
              const isSaved = saved.has(row.id);
              return (
                <SheetTableRow
                  key={row.id}
                  row={row}
                  r={r}
                  columns={columns}
                  canEdit={canEdit}
                  saved={isSaved}
                  showExample={rows.length === 0 && !emptyText && r === 0}
                  active={here ? active.col : null}
                  selected={here && !!sel}
                  draft={here ? draft : null}
                  picking={here && picking !== null}
                  from={inRange || isFilling ? range.left : -1}
                  to={inRange || isFilling ? range.right : -1}
                  many={isMany}
                  first={inRange && r === range.top}
                  last={inRange && r === range.bottom}
                  filling={isFilling}
                  handle={canFill && r === range?.bottom}
                  frozen={frozen}
                  className={isSaved ? rowClass?.(row) : undefined}
                  canDelete={canAdd}
                  actions={rowActions}
                  detail={isSaved ? rowDetail?.(row) : undefined}
                  cellId={cellId}
                  inputRef={inputRef}
                  on={events}
                />
              );
            })}
          </tbody>
          {footer && <tbody>{footer(columns.length + (hasActions ? 2 : 1))}</tbody>}
        </ResizableTable>
      </div>
      {menu && (
        <SheetMenu
          key={`${menu.x}:${menu.y}`}
          at={menu}
          groups={menuItems()}
          onClose={() => setMenu(null)}
          onReturn={() => inputRef.current?.focus({ preventScroll: true })}
        />
      )}
      {target?.column.custom?.editor({
        row: target.row,
        label: target.label,
        typed: picking ?? '',
        onSave: (change) => apply([{ id: target.row.id, ...change }]),
        onClose: () => setPicking(null),
      })}
      {target && pickedChoice && (
        <PickDialog
          label={target.label}
          options={pickedChoice.options}
          allowNew={pickedChoice.allowNew}
          value={String(target.row[target.column.key] ?? '')}
          emptyLabel={target.column.required ? undefined : (pickedChoice.emptyLabel ?? '（未設定）')}
          initialQuery={picking ?? ''}
          onPick={(value) => {
            setNotices([]);
            apply([{ id: target.row.id, [target.column.key]: value }]);
          }}
          onClose={() => setPicking(null)}
        />
      )}
    </section>
  );
}
