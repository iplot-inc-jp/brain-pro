'use client';

import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { HelpTooltip } from '@/components/ui/help-tooltip';
import { PickDialog } from '@/components/ui/pick-field';
import { ResizableTable } from '@/components/ui/resizable-table';
import { SortableTh } from '@/components/ui/sortable-th';
import { useReadOnly } from '@/components/read-only-context';
import { parseTsv, toTsv } from '@/lib/sheet';
import type { TableSortDir } from '@/lib/use-table-sort';
import { cn } from '@/lib/utils';
import { picksValue, readText, textOf, type SheetChange, type SheetColumn, type SheetRow } from './sheet-columns';
import { CONTROLS, headClass, SheetTableRow, type SheetRowEvents } from './sheet-row';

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
  /** 使い方の1行を出さない（同じページに表がいくつも並ぶとき） */
  hideHint?: boolean;
  /** これより狭いときは、表の中で横に動かす（例: '80rem'） */
  minWidth?: string;
  /** 見出しを押したときの並べ替え（useTableSort の値） */
  sort?: { current: string | null; dir: TableSortDir; onToggle: (key: string) => void };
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
 *    Delete が使える。下にはいつも空いている行がある。元に戻す（Ctrl / ⌘ + Z）は、画面の「戻す」に任せる。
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
  minWidth,
  sort,
  orderKey,
  rowClass,
  rowActions,
  rowDetail,
  confirmDelete,
  emptyText,
  note,
  onUndo,
}: SheetTableProps) {
  const { canEdit } = useReadOnly();
  const canAdd = canEdit && !fixedRows;
  const cellId = useId();
  const [blanks, setBlanks] = useState(() => newIds(Math.max(MIN_BLANK, MIN_ROWS - rows.length)));
  const [selection, setSelection] = useState<Selection | null>(null);
  // null のときは「選んでいるだけ」。打ち始めると文字が入る。
  const [draft, setDraftState] = useState<string | null>(null);
  // 選ぶ画面を開いている間は、始めに入れておく検索の言葉。閉じていれば null。
  const [picking, setPicking] = useState<string | null>(null);
  const [notices, setNotices] = useState<string[]>([]);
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
  // ほかの方法で足された行は、書いてある行のすぐ下（空いている行の上）に入れる。
  const end = before.findLastIndex((id) => saved.has(id)) + 1;
  const added = rows.map((row) => row.id).filter((id) => !before.includes(id));
  order.current = { key: orderKey, ids: Array.from(new Set([...before.slice(0, end), ...added, ...before.slice(end), ...blankIds])) };
  const shown: SheetRow[] = order.current.ids
    .filter((id) => saved.has(id) || blankIds.includes(id))
    .map((id) => saved.get(id) ?? { id });

  const isBlank = (row: SheetRow) => columns.every((column) => !textOf(row, column).trim());
  let trailing = 0;
  while (trailing < shown.length && isBlank(shown[shown.length - 1 - trailing])) trailing++;

  useEffect(() => {
    if (canAdd && trailing < MIN_BLANK) setBlanks((now) => [...now, ...newIds(MIN_BLANK - trailing)]);
  }, [canAdd, trailing]);

  // 行が減って、選んでいた場所が無くなったとき。
  const sel = selection && selection.row < shown.length ? selection : null;
  const active = sel ?? { row: 0, col: 0 };

  useLayoutEffect(() => {
    if (!sel || picking !== null) return;
    const el = inputRef.current;
    if (!el) return;
    el.focus({ preventScroll: true });
    if (movedByKey.current) el.closest('td')?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
    movedByKey.current = false;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sel?.row, sel?.col, sel === null, picking]);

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

  /** 書いた・貼り付けた文字を入れる。入れられなかったマスは、そのままにして知らせる。 */
  const write = (cells: { row: SheetRow; r: number; column: SheetColumn; text: string }[], problems: string[] = []) => {
    const changes = new Map<string, SheetChange>();
    const locked = new Set<string>();
    for (const { row, r, column, text } of cells) {
      if (column.readOnly && text && text !== textOf(row, column)) locked.add(column.label);
      const read = readText(row, column, text);
      if ('problem' in read) problems.push(`${r + 1}行目の${column.label}：${read.problem}`);
      else changes.set(row.id, { ...changes.get(row.id), ...read.cells, id: row.id });
    }
    if (locked.size > 0) problems.push(`「${Array.from(locked).join('」「')}」の列には貼り付けできません。ほかの列だけ入れました`);
    setNotices(problems);
    apply(Array.from(changes.values()));
  };

  const commit = () => {
    const text = draftRef.current;
    if (text === null) return;
    setDraft(null);
    write([{ row: shown[active.row], r: active.row, column: columns[active.col], text: text.trim() }]);
  };

  const remove = (row: SheetRow, label: string) => {
    if (!isBlank(row) && !window.confirm(confirmDelete?.(row) ?? `${title}の${label}を削除しますか？`)) return;
    setSelection(null);
    setBlanks((now) => now.filter((id) => id !== row.id));
    if (saved.has(row.id)) onDelete?.([row.id]);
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
      if (e.shiftKey && sel) extend(clampRow(sel.toRow + arrow[0]), clampCol(sel.toCol + arrow[1]));
      else move(arrow[0], arrow[1]);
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

  const onCopy = (e: React.ClipboardEvent, cut: boolean) => {
    if (draft !== null) return;
    e.preventDefault();
    e.clipboardData.setData(
      'text/plain',
      toTsv(selectedRows.map((row) => selectedColumns.map((column) => textOf(row, column)))),
    );
    if (cut) fill('');
  };

  const onPaste = (e: React.ClipboardEvent) => {
    if (draft !== null || !range) return;
    e.preventDefault();
    let table = parseTsv(e.clipboardData.getData('text/plain'));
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
      over > 0 ? [`行が足りないため、下の${over}行は入れていません`] : [],
    );
    setSelection({
      row: range.top,
      col: range.left,
      toRow: range.top + table.length - 1,
      toCol: clampCol(range.left + Math.max(...table.map((cells) => cells.length)) - 1),
    });
  };

  // ---- 見た目 --------------------------------------------------------------------

  if (!canEdit && shown.length === 0) {
    return (
      <section aria-label={title} className="space-y-2">
        {!hideTitle && <h3 className="text-xs font-semibold text-gray-700">{title}</h3>}
        <p className="text-xs text-gray-500">{emptyText ?? '（未記入）'}</p>
      </section>
    );
  }

  events.current = {
    selectRow: (r) => {
      commit();
      setPicking(null);
      setSelection({ row: r, col: 0, toRow: r, toCol: columns.length - 1 });
    },
    touch: (byTouch) => {
      touch.current = byTouch;
    },
    press: (r, c, e) => {
      // 隠した入力欄から、フォーカスを外さない。
      e.preventDefault();
      if (e.shiftKey && sel) {
        extend(r, c);
        return;
      }
      select(r, c);
      if (touch.current && !(e.target as Element).closest(CONTROLS)) edit(r, c);
    },
    drag: (r, c) => {
      if (sel && draft === null && picking === null) extend(r, c);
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
    remove,
  };
  const target = picking !== null && sel ? { row: shown[sel.row], column: columns[sel.col], label: `${sel.row + 1}行目の${columns[sel.col].label}` } : null;
  const pickedChoice = target?.column.choice;
  const hasActions = canAdd || (canEdit && !!rowActions);

  return (
    <section
      aria-label={title}
      className="space-y-2"
      onBlur={(e) => {
        commit();
        if (e.currentTarget.contains(e.relatedTarget)) return;
        // 別のアプリ（Excel など）へ移っただけなら、戻ったときのために場所を覚えておく。
        if (picking === null && document.activeElement !== e.target) setSelection(null);
      }}
    >
      {(!hideTitle || (canEdit && !hideHint) || note) && (
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          {!hideTitle && <h3 className="text-xs font-semibold text-gray-700">{title}</h3>}
          {canEdit && !hideHint && (
            <p className="hidden text-xs text-gray-500 md:block">
              セルを選んで打つと書き換わります。Excel からまとめて貼り付けできます。
            </p>
          )}
          {note}
        </div>
      )}
      {notices.length > 0 && (
        <div role="alert" className="flex items-start gap-2 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900">
          <div className="min-w-0 flex-1 break-words">
            <p className="font-medium">入れられなかったところがあります。前の値のままにしています。</p>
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
      <div className="overflow-x-auto [container-type:inline-size]">
        <ResizableTable
          tableId={tableId}
          role="grid"
          aria-label={title}
          className={cn('w-full table-fixed border-collapse bg-white', !minWidth && 'min-w-[52rem]')}
          style={minWidth ? { minWidth } : undefined}
        >
          <colgroup>
            <col className="w-10" />
            {columns.map((column) => (
              <col key={column.key} style={{ width: column.width }} />
            ))}
            {hasActions && <col className={rowActions ? 'w-20' : 'w-9'} />}
          </colgroup>
          <thead>
            <tr>
              <td className={headClass} />
              {columns.map((column, c) => {
                const className = cn(headClass, 'px-2 py-1.5 text-left', range && c >= range.left && c <= range.right && 'bg-blue-100 text-gray-800');
                const help = column.help && <HelpTooltip text={column.help} />;
                return sort && column.sortable ? (
                  <SortableTh key={column.key} label={column.label} sortKey={column.key} current={sort.current} dir={sort.dir} onToggle={sort.onToggle} className={className}>
                    {help}
                  </SortableTh>
                ) : (
                  <th key={column.key} scope="col" className={className}>
                    {help ? <span className="inline-flex items-center gap-1">{column.label}{help}</span> : column.label}
                  </th>
                );
              })}
              {hasActions && <td className={cn(headClass, rowActions && 'px-1 text-center')}>{rowActions ? '操作' : null}</td>}
            </tr>
          </thead>
          <tbody>
            {shown.map((row, r) => {
              const here = canEdit && r === active.row;
              const inRange = !!range && r >= range.top && r <= range.bottom;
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
                  from={inRange ? range.left : -1}
                  to={inRange ? range.right : -1}
                  many={isMany}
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
        </ResizableTable>
      </div>
      {target?.column.custom?.editor({
        row: target.row,
        label: target.label,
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
