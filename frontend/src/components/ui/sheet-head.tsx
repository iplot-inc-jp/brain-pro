'use client';

import { useLayoutEffect, type RefObject } from 'react';
import { ArrowDown, ArrowUp, ArrowUpDown } from 'lucide-react';
import { HelpTooltip } from '@/components/ui/help-tooltip';
import type { TableSortDir } from '@/lib/use-table-sort';
import { cn } from '@/lib/utils';
import type { SheetColumn } from './sheet-columns';
import { FIXED, headClass, type SheetRowEvents } from './sheet-row';

/** 見出しを押したときの並べ替え（useTableSort の値） */
export interface SheetSort {
  current: string | null;
  dir: TableSortDir;
  onToggle: (key: string) => void;
}

/** 表の見出し。押すと列全体を選び、右の印で並べ替える。選べない（閲覧だけの）ときは、名前を押しても並べ替える。 */
export function SheetHead({ columns, sort, canEdit, from, to, frozen, actions, on }: {
  columns: readonly SheetColumn[];
  sort?: SheetSort;
  canEdit: boolean;
  /** 選んでいる範囲の列。無ければ -1 */
  from: number;
  to: number;
  frozen: number;
  /** 右端の操作の列。'icon' は削除だけ、'wide' はほかのボタンもある */
  actions?: 'icon' | 'wide';
  on: RefObject<SheetRowEvents>;
}) {
  return (
    <thead>
      <tr>
        <td className={cn(headClass, 'sticky left-0 top-0 z-[31]')} />
        {columns.map(({ key, label, help, sortable }, c) => {
          const dir = sort?.current === key ? sort.dir : null;
          const Mark = dir === null ? ArrowUpDown : dir === 'asc' ? ArrowUp : ArrowDown;
          return (
            <th
              key={key}
              scope="col"
              aria-sort={dir === null ? undefined : dir === 'asc' ? 'ascending' : 'descending'}
              onMouseDown={(e) => {
                if (!canEdit || e.button !== 0 || (e.target as Element).closest('button')) return;
                e.preventDefault();
                on.current?.selectColumn(c, e.shiftKey);
              }}
              onMouseEnter={(e) => {
                if (e.buttons === 1) on.current?.dragColumn(c);
              }}
              className={cn(
                headClass,
                'sticky top-0 z-20 px-1.5 py-1 text-left',
                c < frozen && ['z-30', FIXED[c]],
                canEdit && 'cursor-pointer hover:bg-blue-100',
                c >= from && c <= to && 'bg-blue-100 text-gray-800',
              )}
            >
              <span className="flex items-center gap-1">
                {(canEdit || !sort || !sortable) && <span className="min-w-0">{label}</span>}
                {sort && sortable && (
                  <button
                    type="button"
                    aria-label={label}
                    title={dir === null ? `${label}で昇順に並べ替え` : dir === 'asc' ? '降順に並べ替え' : '並べ替えをやめる'}
                    onClick={() => sort.onToggle(key)}
                    className="-my-0.5 inline-flex shrink-0 items-center gap-1 rounded p-0.5 hover:bg-blue-200 hover:text-gray-900"
                  >
                    {!canEdit && label}
                    <Mark className={cn('h-3 w-3', dir === null ? 'opacity-40' : 'text-blue-600')} />
                  </button>
                )}
                {help && <HelpTooltip text={help} />}
              </span>
            </th>
          );
        })}
        {actions && <td className={cn(headClass, 'sticky top-0 z-20 px-1 text-center')}>{actions === 'wide' ? '操作' : null}</td>}
      </tr>
    </thead>
  );
}

/**
 * 左に残す列の位置を、いまの列の幅から決めて、表を囲む箱に持たせる。
 * 残す列が箱の半分より広いとき（スマホなど）は、ほかの列が見えなくなるので、行番号だけを残す。
 */
export function useFrozenColumns(box: RefObject<HTMLElement>, frozen: number, shown: boolean) {
  useLayoutEffect(() => {
    const el = box.current;
    if (!el || !shown) return;
    const heads = Array.from(el.querySelectorAll<HTMLElement>('thead > tr > *')).slice(0, frozen + 1);
    const fit = () => {
      const widths = heads.map((head) => head.getBoundingClientRect().width);
      const total = widths.reduce((sum, width) => sum + width, 0);
      const fits = total <= el.clientWidth / 2;
      el.style.setProperty('--sheet-fix', fits ? 'sticky' : 'relative');
      el.style.setProperty('--sheet-fixed', `${fits ? total : widths[0]}px`);
      let left = 0;
      widths.slice(0, -1).forEach((width, i) => {
        left += width;
        if (fits) el.style.setProperty(`--sheet-left-${i}`, `${left}px`);
        else el.style.removeProperty(`--sheet-left-${i}`);
      });
    };
    fit();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(fit);
    [el, ...heads].forEach((one) => observer.observe(one));
    return () => observer.disconnect();
  }, [box, frozen, shown]);
}
