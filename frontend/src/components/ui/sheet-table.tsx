'use client';

import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { ChevronDown, Trash2 } from 'lucide-react';
import { ResizableTable } from '@/components/ui/resizable-table';
import { useReadOnly } from '@/components/read-only-context';
import { parseTsv, toTsv } from '@/lib/sheet';
import { cn } from '@/lib/utils';

export type SheetRow = { id: string } & Record<string, unknown>;
/** 1行の変更。渡した列だけが変わる。知らない id は新しい行。 */
export type SheetChange = { id: string } & Record<string, unknown>;

export interface SheetColumn {
  key: string;
  label: string;
  /** 1行も無いときに、薄く見せる例 */
  example: string;
  /** 列の幅（例: '30%'） */
  width: string;
  /** 文字をそのまま持つのではない列（人を選ぶ列など） */
  custom?: {
    /** コピーするときと、空かどうかを見るときの文字 */
    text: (row: SheetRow) => string;
    /** 貼り付けた文字を、この列の値にする。'' は空にするとき */
    fromText: (text: string) => Record<string, unknown>;
    render: (row: SheetRow) => React.ReactNode;
    /** 値を選ぶ画面 */
    editor: (props: {
      row: SheetRow;
      label: string;
      onSave: (change: Record<string, unknown>) => void;
      onClose: () => void;
    }) => React.ReactNode;
  };
}

/** 1回の操作。行ごとの、値の変更か、行の削除。 */
type Step = (SheetChange | { id: string; removed: true })[];

/** 選んでいる範囲。row / col がいま居るセルで、toRow / toCol が反対側の角。 */
interface Selection {
  row: number;
  col: number;
  toRow: number;
  toCol: number;
}

const MIN_ROWS = 5;
const MIN_BLANK = 2;

const newIds = (count: number) => Array.from({ length: Math.max(0, count) }, () => crypto.randomUUID());
const sameValue = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const emptyLike = (value: unknown) => (Array.isArray(value) ? [] : '');
const textOf = (row: SheetRow, column: SheetColumn): string =>
  column.custom ? column.custom.text(row) : String(row[column.key] ?? '');
const valueOf = (column: SheetColumn, text: string): Record<string, unknown> =>
  column.custom ? column.custom.fromText(text) : { [column.key]: text };

/**
 * Excel のように使える表。
 *
 *  - セルを選んで打つと書き換わる。矢印・Tab・Enter で動き、範囲のコピーと貼り付け、
 *    Delete、元に戻す（Ctrl / ⌘ + Z）が使える。下にはいつも空いている行がある。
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
}: {
  title: string;
  columns: readonly SheetColumn[];
  rows: readonly SheetRow[];
  onChange: (changes: SheetChange[]) => void;
  onDelete: (ids: string[]) => void;
}) {
  const { canEdit } = useReadOnly();
  const cellId = useId();
  const [blanks, setBlanks] = useState(() => newIds(Math.max(MIN_BLANK, MIN_ROWS - rows.length)));
  const [selection, setSelection] = useState<Selection | null>(null);
  // null のときは「選んでいるだけ」。打ち始めると文字が入る。
  const [draft, setDraftState] = useState<string | null>(null);
  const [picking, setPicking] = useState(false);
  const draftRef = useRef<string | null>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const movedByKey = useRef(false);
  const touch = useRef(false);
  const history = useRef<{ undo: Step[]; redo: Step[] }>({ undo: [], redo: [] });
  // 保存の順番で行が入れ替わらないよう、最初に見えた順を覚えておく（消した行も、戻す場所のために残す）。
  const order = useRef<string[]>([]);

  const saved = new Map(rows.map((row) => [row.id, row]));
  const blankIds = canEdit ? blanks : [];
  order.current = Array.from(new Set([...order.current, ...rows.map((row) => row.id), ...blankIds]));
  const shown: SheetRow[] = order.current
    .filter((id) => saved.has(id) || blankIds.includes(id))
    .map((id) => saved.get(id) ?? { id });

  const isBlank = (row: SheetRow) => columns.every((column) => !textOf(row, column).trim());
  let trailing = 0;
  while (trailing < shown.length && isBlank(shown[shown.length - 1 - trailing])) trailing++;

  useEffect(() => {
    if (canEdit && trailing < MIN_BLANK) setBlanks((now) => [...now, ...newIds(MIN_BLANK - trailing)]);
  }, [canEdit, trailing]);

  // 行が減って、選んでいた場所が無くなったとき。
  const sel = selection && selection.row < shown.length ? selection : null;
  const active = sel ?? { row: 0, col: 0 };

  useLayoutEffect(() => {
    if (!sel || picking) return;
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

  /** 変わる列だけを渡す。戻り値は、元に戻すための操作。 */
  const run = (step: Step): Step => {
    const effective: SheetChange[] = [];
    const removed: string[] = [];
    const inverse: Step = [];
    for (const { id, ...cells } of step) {
      const row = saved.get(id);
      if ('removed' in cells) {
        if (!row) continue;
        removed.push(id);
        inverse.push(row);
        continue;
      }
      const changed = Object.entries(cells).filter(
        ([key, value]) => !sameValue(row?.[key] ?? emptyLike(value), value),
      );
      if (changed.length === 0) continue;
      effective.push({ id, ...Object.fromEntries(changed) });
      inverse.push(
        row
          ? { id, ...Object.fromEntries(changed.map(([key, value]) => [key, row[key] ?? emptyLike(value)])) }
          : { id, removed: true },
      );
    }
    if (effective.length > 0) onChange(effective);
    if (removed.length > 0) onDelete(removed);
    return inverse;
  };

  const apply = (step: Step) => {
    const inverse = run(step);
    if (inverse.length > 0) history.current = { undo: [...history.current.undo, inverse], redo: [] };
  };

  const travel = (from: 'undo' | 'redo', to: 'undo' | 'redo') => {
    const last = history.current[from].pop();
    if (last) history.current[to].push(run(last));
  };

  const commit = () => {
    const text = draftRef.current;
    if (text === null) return;
    setDraft(null);
    apply([{ id: shown[active.row].id, ...valueOf(columns[active.col], text.trim()) }]);
  };

  const remove = (row: SheetRow, label: string) => {
    if (!isBlank(row) && !window.confirm(`${title}の${label}を削除しますか？`)) return;
    setSelection(null);
    setBlanks((now) => now.filter((id) => id !== row.id));
    apply([{ id: row.id, removed: true }]);
  };

  // ---- 選ぶ・動く ----------------------------------------------------------------

  const select = (row: number, col: number) => {
    commit();
    setPicking(false);
    setSelection({ row, col, toRow: row, toCol: col });
  };
  const extend = (toRow: number, toCol: number) => {
    commit();
    if (sel) setSelection({ ...sel, toRow, toCol });
  };
  const edit = (row: number, col: number) => {
    if (columns[col].custom) setPicking(true);
    else if (draftRef.current === null) setDraft(textOf(shown[row], columns[col]));
  };

  const clampRow = (row: number) => Math.min(Math.max(row, 0), shown.length - 1);
  const clampCol = (col: number) => Math.min(Math.max(col, 0), columns.length - 1);
  /** いちばん下の行に書いて先へ進むときは、行を1つ足して続けて書けるようにする。 */
  const growIfWritten = (): boolean => {
    if (active.row !== shown.length - 1 || !draftRef.current?.trim()) return false;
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
    apply(selectedRows.map(({ id }) => Object.assign({ id }, ...selectedColumns.map((c) => valueOf(c, text)))));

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
    } else if (command && e.key.toLowerCase() === 'a') {
      setSelection({ row: 0, col: 0, toRow: shown.length - 1, toCol: columns.length - 1 });
    } else if (command && (e.key.toLowerCase() === 'y' || (e.shiftKey && e.key.toLowerCase() === 'z'))) {
      travel('redo', 'undo');
    } else if (command && e.key.toLowerCase() === 'z') {
      travel('undo', 'redo');
    } else {
      return;
    }
    e.preventDefault();
  };

  const onType = (text: string) => {
    if (draftRef.current === null && columns[active.col].custom) setPicking(true);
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
    apply(
      table.map((cells, i) =>
        Object.assign(
          { id: shown[range.top + i]?.id ?? crypto.randomUUID() },
          ...cells.slice(0, targets.length).map((text, j) => valueOf(targets[j], text.trim())),
        ),
      ),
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
        <h3 className="text-xs font-semibold text-gray-700">{title}</h3>
        <p className="text-xs text-gray-500">（未記入）</p>
      </section>
    );
  }

  const box = 'px-2 py-1.5 text-sm leading-[1.375rem] text-gray-800 whitespace-pre-wrap break-words';
  const line = 'border border-gray-300';
  const head = `${line} bg-gray-100 text-xs font-medium text-gray-600`;
  const inRange = (r: number, c: number) =>
    !!range && r >= range.top && r <= range.bottom && c >= range.left && c <= range.right;
  const picked = picking && sel ? columns[sel.col].custom : undefined;

  return (
    <section
      aria-label={title}
      className="space-y-2"
      onBlur={(e) => {
        if (e.currentTarget.contains(e.relatedTarget)) return;
        commit();
        // 別のアプリ（Excel など）へ移っただけなら、戻ったときのために場所を覚えておく。
        if (!picking && document.activeElement !== e.target) setSelection(null);
      }}
    >
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <h3 className="text-xs font-semibold text-gray-700">{title}</h3>
        {canEdit && (
          <p className="hidden text-xs text-gray-500 md:block">
            セルを選んで打つと書き換わります。Excel からまとめて貼り付けできます。
          </p>
        )}
      </div>
      <div className="overflow-x-auto">
        <ResizableTable tableId={`sheet-${title}`} role="grid" aria-label={title} className="w-full min-w-[52rem] table-fixed border-collapse bg-white">
          <colgroup>
            <col className="w-10" />
            {columns.map((column) => (
              <col key={column.key} style={{ width: column.width }} />
            ))}
            {canEdit && <col className="w-9" />}
          </colgroup>
          <thead>
            <tr>
              <td className={head} />
              {columns.map((column, c) => (
                <th
                  key={column.key}
                  scope="col"
                  className={cn(head, 'px-2 py-1.5 text-left', range && c >= range.left && c <= range.right && 'bg-blue-100 text-gray-800')}
                >
                  {column.label}
                </th>
              ))}
              {canEdit && <td className={head} />}
            </tr>
          </thead>
          <tbody>
            {shown.map((row, r) => {
              const rowLabel = `${r + 1}行目`;
              return (
                <tr key={row.id} className="group">
                  <th
                    scope="row"
                    onMouseDown={(e) => {
                      if (!canEdit) return;
                      e.preventDefault();
                      commit();
                      setPicking(false);
                      setSelection({ row: r, col: 0, toRow: r, toCol: columns.length - 1 });
                    }}
                    className={cn(
                      head,
                      'select-none py-1.5 text-center align-top font-normal tabular-nums leading-[1.375rem]',
                      canEdit && 'cursor-pointer',
                      range && r >= range.top && r <= range.bottom && 'bg-blue-100 text-gray-800',
                    )}
                  >
                    {r + 1}
                  </th>
                  {columns.map((column, c) => {
                    const label = `${rowLabel}の${column.label}`;
                    const isActive = canEdit && r === active.row && c === active.col;
                    const editing = isActive && draft !== null;
                    return (
                      <td
                        key={column.key}
                        role="gridcell"
                        aria-selected={canEdit ? inRange(r, c) : undefined}
                        onPointerDown={(e) => {
                          touch.current = e.pointerType === 'touch';
                        }}
                        onMouseDown={(e) => {
                          if (!canEdit || editing || e.button !== 0) return;
                          // 隠した入力欄から、フォーカスを外さない。
                          e.preventDefault();
                          if (e.shiftKey && sel) {
                            extend(r, c);
                            return;
                          }
                          select(r, c);
                          if (touch.current) edit(r, c);
                        }}
                        onMouseEnter={(e) => {
                          if (e.buttons === 1 && sel && draft === null && !picking) extend(r, c);
                        }}
                        onDoubleClick={() => canEdit && edit(r, c)}
                        className={cn(
                          line,
                          'relative scroll-mb-4 scroll-ml-10 scroll-mt-24 p-0 align-top',
                          canEdit && !editing && 'cursor-cell select-none',
                          isMany && inRange(r, c) && 'bg-blue-50',
                          isActive && sel && 'shadow-[inset_0_0_0_2px_hsl(var(--primary))]',
                        )}
                      >
                        <div id={isActive ? cellId : undefined} className={cn(box, 'min-h-[2.125rem]', canEdit && column.custom && 'pr-8', editing && 'invisible')}>
                          {editing
                            ? `${draft} `
                            : rows.length === 0 && r === 0
                              ? <span className="text-gray-400">{column.example}</span>
                              : column.custom
                                ? column.custom.render(row)
                                : textOf(row, column)}
                        </div>
                        {isActive && (
                          <textarea
                            ref={inputRef}
                            aria-label={label}
                            aria-describedby={cellId}
                            value={draft ?? ''}
                            onFocus={() => {
                              if (!sel) setSelection({ row: r, col: c, toRow: r, toCol: c });
                            }}
                            onChange={(e) => onType(e.target.value)}
                            onCompositionStart={() => {
                              if (draftRef.current === null) onType('');
                            }}
                            onKeyDown={onKeyDown}
                            onCopy={(e) => onCopy(e, false)}
                            onCut={(e) => onCopy(e, true)}
                            onPaste={onPaste}
                            className={cn(
                              box,
                              'absolute inset-0.5 h-[calc(100%-0.25rem)] w-[calc(100%-0.25rem)] resize-none overflow-hidden bg-white px-1.5 py-1 outline-none',
                              !editing && 'pointer-events-none opacity-0',
                            )}
                          />
                        )}
                        {isActive && sel && column.custom && !picking && (
                          <button
                            type="button"
                            tabIndex={-1}
                            aria-label={`${label}を選ぶ`}
                            onMouseDown={(e) => {
                              e.preventDefault();
                              e.stopPropagation();
                            }}
                            onClick={() => setPicking(true)}
                            className="absolute right-1 top-1 rounded border border-gray-300 bg-white p-0.5 text-gray-600 hover:border-primary hover:text-primary"
                          >
                            <ChevronDown className="h-4 w-4" />
                          </button>
                        )}
                      </td>
                    );
                  })}
                  {canEdit && (
                    <td className={cn(line, 'p-0 text-center align-top')}>
                      {saved.has(row.id) && (
                        <button
                          type="button"
                          onClick={() => remove(row, rowLabel)}
                          aria-label={`${rowLabel}を削除`}
                          title="この行を削除"
                          className="mt-1 rounded p-1.5 text-gray-400 hover:bg-red-50 hover:text-red-600"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </td>
                  )}
                </tr>
              );
            })}
          </tbody>
        </ResizableTable>
      </div>
      {picked &&
        sel &&
        picked.editor({
          row: shown[sel.row],
          label: `${sel.row + 1}行目の${columns[sel.col].label}`,
          onSave: (change) => apply([{ id: shown[sel.row].id, ...change }]),
          onClose: () => setPicking(false),
        })}
    </section>
  );
}
