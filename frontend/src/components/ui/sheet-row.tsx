'use client';

import { memo, type ClipboardEvent, type KeyboardEvent, type MouseEvent, type ReactNode, type RefObject } from 'react';
import { ChevronDown, Trash2 } from 'lucide-react';
import { cn } from '@/lib/utils';
import { picksValue, textOf, type SheetColumn, type SheetRow } from './sheet-columns';

/** マスの中に置いた、押せるもの */
export const CONTROLS = 'a,button,input';
const box = 'px-2 py-1.5 text-sm leading-[1.375rem] text-gray-800 whitespace-pre-wrap break-words';
const line = 'border border-gray-300';
export const headClass = `${line} bg-gray-100 text-xs font-medium text-gray-600`;

/** マスの中で起きたことを、表に伝える。 */
export interface SheetRowEvents {
  selectRow: (r: number) => void;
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
  row, r, columns, canEdit, saved, showExample, active, selected, draft, picking, from, to, many, className, canDelete, actions, detail, cellId, inputRef, on,
}: Props) {
  const rowLabel = `${r + 1}行目`;
  const hasActions = canDelete || (canEdit && !!actions);
  return (
    <>
      <tr className={cn('group', className)}>
        <th
          scope="row"
          onMouseDown={(e) => {
            if (!canEdit) return;
            e.preventDefault();
            on.current?.selectRow(r);
          }}
          className={cn(
            headClass,
            'select-none py-1.5 text-center align-top font-normal tabular-nums leading-[1.375rem]',
            canEdit && 'cursor-pointer',
            from >= 0 && 'bg-blue-100 text-gray-800',
          )}
        >
          {r + 1}
        </th>
        {columns.map((column, c) => {
          const label = `${rowLabel}の${column.label}`;
          const isActive = canEdit && c === active;
          const editing = isActive && draft !== null;
          const inRange = c >= from && c <= to;
          const picks = picksValue(column);
          const content = () => {
            if (editing) return `${draft} `;
            if (showExample) return <span className="text-gray-400">{column.example}</span>;
            if (column.custom) return column.custom.render(row);
            if (column.render) return column.render(row);
            const text = textOf(row, column);
            return !text && saved && column.required && !column.choice ? <span className="text-amber-700">入れると保存します</span> : text;
          };
          return (
            <td
              key={column.key}
              role="gridcell"
              aria-selected={canEdit ? inRange : undefined}
              aria-readonly={canEdit && column.readOnly ? true : undefined}
              onPointerDown={(e) => on.current?.touch(e.pointerType === 'touch')}
              onMouseDown={(e) => {
                if (canEdit && !editing && e.button === 0) on.current?.press(r, c, e);
              }}
              onMouseEnter={(e) => {
                if (e.buttons === 1) on.current?.drag(r, c);
              }}
              onDoubleClick={(e) => {
                if (canEdit && !(e.target as Element).closest(CONTROLS)) on.current?.edit(r, c);
              }}
              className={cn(
                line,
                'relative scroll-mb-4 scroll-ml-10 scroll-mt-24 p-0 align-top',
                column.className,
                canEdit && !editing && 'cursor-cell select-none',
                many && inRange && 'bg-blue-50',
                isActive && selected && 'shadow-[inset_0_0_0_2px_hsl(var(--primary))]',
              )}
            >
              <div id={isActive ? cellId : undefined} className={cn(box, 'min-h-[2.125rem]', canEdit && picks && 'pr-8', editing && 'invisible')}>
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
                    'absolute inset-0.5 h-[calc(100%-0.25rem)] w-[calc(100%-0.25rem)] resize-none overflow-hidden bg-white px-1.5 py-1 outline-none',
                    !editing && 'pointer-events-none opacity-0',
                  )}
                />
              )}
              {isActive && selected && picks && !picking && (
                <button
                  type="button"
                  tabIndex={-1}
                  aria-label={`${label}を選ぶ`}
                  onMouseDown={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                  }}
                  onClick={() => on.current?.pick()}
                  className="absolute right-1 top-1 rounded border border-gray-300 bg-white p-0.5 text-gray-600 hover:border-primary hover:text-primary"
                >
                  <ChevronDown className="h-4 w-4" />
                </button>
              )}
            </td>
          );
        })}
        {hasActions && (
          <td className={cn(line, 'p-0 text-center align-top')}>
            {saved && (
              <div className="flex items-start justify-center gap-0.5 pt-1">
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
