'use client';

import { memo, type ClipboardEvent, type KeyboardEvent, type MouseEvent, type ReactNode, type RefObject } from 'react';
import { ChevronDown, Trash2 } from 'lucide-react';
import { cn } from '@/lib/utils';
import { picksValue, textOf, type SheetColumn, type SheetRow } from './sheet-columns';

/** マスの中に置いた、押せるもの */
export const CONTROLS = 'a,button,input';
const box = 'px-1.5 py-1 text-sm leading-5 text-gray-800 whitespace-pre-wrap break-words';
/** 線は右と下だけに引く。左と上は表が持つ（固定した列と見出しに、線も付いてくるようにするため） */
const line = 'border-b border-r border-gray-300';
/** 左に残す列の置き方。位置は useFrozenColumns が決める */
export const FIXED = ['left-[var(--sheet-left-0)]', 'left-[var(--sheet-left-1)]'];
const BLUE = '#2563eb';
export const headClass = `${line} bg-gray-100 text-xs font-medium text-gray-600`;

/** マスの中で起きたことを、表に伝える。 */
export interface SheetRowEvents {
  /** more は、いまの範囲を広げるとき（Shift） */
  selectRow: (r: number, more: boolean) => void;
  selectColumn: (c: number, more: boolean) => void;
  dragRow: (r: number) => void;
  dragColumn: (c: number) => void;
  /** 右下の四角をつかむ・離す */
  grab: () => void;
  drop: () => void;
  /** 右クリック。c が null なら行番号の上 */
  menu: (r: number, c: number | null, e: MouseEvent) => void;
  pasteText: (text: string) => void;
  startNew: () => void;
  touch: (byTouch: boolean) => void;
  press: (r: number, c: number, e: MouseEvent) => void;
  drag: (r: number, c: number) => void;
  edit: (r: number, c: number) => void;
  focus: (r: number, c: number) => void;
  type: (text: string) => void;
  compose: () => void;
  keyDown: (e: KeyboardEvent<HTMLTextAreaElement>) => void;
  copy: (e: ClipboardEvent, cut: boolean) => void;
  paste: (e: ClipboardEvent) => void;
  pick: () => void;
  remove: (row: SheetRow, label: string) => void;
}

interface Props {
  row: SheetRow;
  r: number;
  columns: readonly SheetColumn[];
  canEdit: boolean;
  /** 書いてある行か。false は、下の空いている行 */
  saved: boolean;
  showExample: boolean;
  /** いま居るマスの列。この行に居なければ null */
  active: number | null;
  /** マスを選んでいるか（まだどこも押していない間は false） */
  selected: boolean;
  /** 書いている途中の文字。いま居る行にだけ渡す */
  draft: string | null;
  picking: boolean;
  /** 選んでいる範囲の列。この行が範囲の外なら -1 */
  from: number;
  to: number;
  many: boolean;
  /** 範囲のいちばん上・いちばん下の行か */
  first: boolean;
  last: boolean;
  /** 値を続けて入れる先（四角を引いている間） */
  filling: boolean;
  /** 範囲の右下に、引くための四角を出す */
  handle: boolean;
  /** 左に残す列の数 */
  frozen: number;
  className?: string;
  canDelete: boolean;
  actions?: (row: SheetRow) => ReactNode;
  detail?: ReactNode;
  cellId: string;
  inputRef: RefObject<HTMLTextAreaElement>;
  on: RefObject<SheetRowEvents>;
}

/** 表の1行。選ぶ場所が変わっても、関係のない行は描き直さない。 */
export const SheetTableRow = memo(function SheetTableRow({
  row, r, columns, canEdit, saved, showExample, active, selected, draft, picking, from, to, many, first, last, filling, handle, frozen, className, canDelete, actions, detail, cellId, inputRef, on,
}: Props) {
  const rowLabel = `${r + 1}行目`;
  const hasActions = canDelete || (canEdit && !!actions);
  return (
    <>
      <tr data-row={r} className={cn('group', className)}>
        <th
          scope="row"
          onMouseDown={(e) => {
            if (!canEdit) return;
            e.preventDefault();
            if (e.button === 0) on.current?.selectRow(r, e.shiftKey);
          }}
          onMouseEnter={(e) => {
            if (e.buttons === 1) on.current?.dragRow(r);
          }}
          onContextMenu={(e) => on.current?.menu(r, null, e)}
          className={cn(
            headClass,
            // 行の左の色の線は、残る行番号のほうに引く
            'sticky left-0 z-[11] select-none py-1 text-center align-top font-normal tabular-nums leading-5 [border-left:inherit]',
            canEdit && 'cursor-pointer hover:bg-blue-100',
            from >= 0 && !filling && 'bg-blue-100 text-gray-800',
          )}
        >
          {r + 1}
        </th>
        {columns.map((column, c) => {
          const label = `${rowLabel}の${column.label}`;
          const isActive = canEdit && c === active;
          const editing = isActive && draft !== null;
          const target = c >= from && c <= to;
          const inRange = target && !filling;
          const isCurrent = isActive && selected;
          const edges = inRange && many && [
            first && `inset 0 1px 0 0 ${BLUE}`,
            last && `inset 0 -1px 0 0 ${BLUE}`,
            c === from && `inset 1px 0 0 0 ${BLUE}`,
            c === to && `inset -1px 0 0 0 ${BLUE}`,
          ];
          const picks = picksValue(column);
          const content = () => {
            if (editing) return `${draft} `;
            if (showExample) return <span className="text-gray-400">{column.example}</span>;
            if (column.custom) return column.custom.render(row);
            if (column.render) return column.render(row);
            const text = textOf(row, column);
            return !text && saved && column.required && !column.choice ? <span className="text-amber-700">入力すると保存されます</span> : text;
          };
          return (
            <td
              key={column.key}
              role="gridcell"
              aria-selected={canEdit ? inRange : undefined}
              aria-readonly={canEdit && column.readOnly ? true : undefined}
              onPointerDown={(e) => on.current?.touch(e.pointerType === 'touch')}
              onMouseDown={(e) => {
                if (!canEdit || editing) return;
                if (e.button === 0) on.current?.press(r, c, e);
                // 右クリックでも、隠した入力欄からフォーカスを外さない
                else if (e.button === 2) e.preventDefault();
              }}
              onMouseEnter={(e) => {
                if (e.buttons === 1) on.current?.drag(r, c);
              }}
              onDoubleClick={(e) => {
                if (canEdit && !(e.target as Element).closest(CONTROLS)) on.current?.edit(r, c);
              }}
              onContextMenu={(e) => {
                if (!editing) on.current?.menu(r, c, e);
              }}
              style={isCurrent || edges ? { boxShadow: isCurrent ? `inset 0 0 0 2px ${BLUE}` : (edges || []).filter(Boolean).join(', ') } : undefined}
              className={cn(
                line,
                'scroll-mb-6 scroll-ml-[var(--sheet-fixed,2.5rem)] scroll-mt-24 p-0 align-top',
                c < frozen ? ['z-10 bg-white [position:var(--sheet-fix,relative)]', FIXED[c]] : 'relative',
                column.className,
                canEdit && !editing && 'cursor-cell select-none',
                many && inRange && 'bg-blue-50',
                target && filling && 'bg-gray-200',
              )}
            >
              <div id={isActive ? cellId : undefined} className={cn(box, 'min-h-[2.125rem] md:min-h-7', canEdit && picks && 'pr-8', editing && 'invisible')}>
                {content()}
              </div>
              {isActive && (
                <textarea
                  ref={inputRef}
                  aria-label={label}
                  aria-describedby={cellId}
                  value={draft ?? ''}
                  data-page-undo={draft === null || undefined}
                  onFocus={() => on.current?.focus(r, c)}
                  onChange={(e) => on.current?.type(e.target.value)}
                  onCompositionStart={() => on.current?.compose()}
                  onKeyDown={(e) => on.current?.keyDown(e)}
                  onCopy={(e) => on.current?.copy(e, false)}
                  onCut={(e) => on.current?.copy(e, true)}
                  onPaste={(e) => on.current?.paste(e)}
                  className={cn(
                    box,
                    'absolute inset-0.5 h-[calc(100%-0.25rem)] w-[calc(100%-0.25rem)] resize-none overflow-hidden bg-white px-1 py-0.5 outline-none',
                    !editing && 'pointer-events-none opacity-0',
                  )}
                />
              )}
              {isCurrent && picks && !picking && (
                <button
                  type="button"
                  tabIndex={-1}
                  aria-label={`${label}を選択`}
                  onMouseDown={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                  }}
                  onClick={() => on.current?.pick()}
                  className="absolute right-1.5 top-1 rounded border border-gray-300 bg-white p-0.5 text-gray-600 hover:border-blue-600 hover:text-blue-600"
                >
                  <ChevronDown className="h-3.5 w-3.5" />
                </button>
              )}
              {handle && c === to && (
                <span
                  data-fill
                  title="下へドラッグすると、同じ値を連続入力します"
                  // 列の幅を変える操作（表の線をつかむ）に、横取りされないようにする
                  onPointerDown={(e) => e.stopPropagation()}
                  onDoubleClick={(e) => e.stopPropagation()}
                  onMouseDown={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    if (e.button === 0) on.current?.grab();
                  }}
                  className="absolute bottom-0 right-0 h-2 w-2 !cursor-crosshair border-l border-t border-white bg-blue-600 [@media(pointer:coarse)]:hidden"
                />
              )}
            </td>
          );
        })}
        {hasActions && (
          <td className={cn(line, 'p-0 text-center align-top')}>
            {saved && (
              <div className="flex flex-wrap items-start justify-center gap-0.5 py-px">
                {actions?.(row)}
                {canDelete && (
                  <button
                    type="button"
                    onClick={() => on.current?.remove(row, rowLabel)}
                    aria-label={`${rowLabel}を削除`}
                    title="この行を削除"
                    className="rounded p-1.5 text-gray-400 hover:bg-red-50 hover:text-red-600"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
            )}
          </td>
        )}
      </tr>
      {detail && (
        <tr>
          <td data-detail colSpan={columns.length + (hasActions ? 2 : 1)} className={cn(line, 'bg-gray-50 px-3 py-3')}>
            {/* 表が横に長くても、開いた中身は見えている幅に収め、横に送っても付いてくる */}
            <div className="sticky left-3 w-[calc(100cqw-1.5rem)] max-w-full">{detail}</div>
          </td>
        </tr>
      )}
    </>
  );
});
