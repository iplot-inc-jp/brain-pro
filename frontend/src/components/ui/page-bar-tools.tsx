'use client';

// ページの上の帯（PageHeader の toolbar / actions）に置く、検索・切り替え・絞り込み・追加。高さは 2rem でそろえる。

import { createContext, useContext, useState, useSyncExternalStore, type ReactNode, type Ref } from 'react';
import { createPortal } from 'react-dom';
import * as Popover from '@radix-ui/react-popover';
import { Plus, Search, X } from 'lucide-react';
import { useReadOnly } from '@/components/read-only-context';
import { Button } from '@/components/ui/button';
import { SEGMENTED, segmentClass } from '@/components/ui/segmented';
import { cn } from '@/lib/utils';

// ---- ページの中の部品から、帯に道具を置く ----

let slot: HTMLElement | null = null;
const slotListeners = new Set<() => void>();
const subscribeSlot = (listener: () => void) => {
  slotListeners.add(listener);
  return () => void slotListeners.delete(listener);
};
/** PageHeader が、道具の置き場を知らせる */
export const setBarSlot = (el: HTMLElement | null) => {
  slot = el;
  slotListeners.forEach((notify) => notify());
};
const ActiveContext = createContext(true);
/** 隠しているタブの中の道具を、帯に出さないための囲み */
export function BarScope({ active, children }: { active: boolean; children: ReactNode }) {
  return <ActiveContext.Provider value={active}>{children}</ActiveContext.Provider>;
}
/** この中身を、ページの上の帯に出す。帯の無い画面では、その場に出す。 */
export function BarTools({ children }: { children: ReactNode }) {
  const target = useSyncExternalStore(subscribeSlot, () => slot, () => null);
  if (!useContext(ActiveContext)) return null;
  return target ? createPortal(children, target) : <div className="flex flex-wrap items-center gap-1.5">{children}</div>;
}

export interface BarItem<T extends string = string> {
  value: T;
  label: string;
  count?: number;
}

interface ChoiceProps<T extends string> {
  label: string;
  value: T;
  onChange: (value: T) => void;
  items: readonly BarItem<T>[];
}

export const BAR_FIELD = 'h-8 rounded-md border border-gray-300 bg-white px-2 text-xs text-gray-800 focus:border-primary focus:outline-none focus:ring-1 focus:ring-primary';

export function BarSearch({ label, value, onChange, placeholder = label, inputRef, className }: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  inputRef?: Ref<HTMLInputElement>;
  className?: string;
}) {
  return (
    <div className={cn('relative min-w-32 flex-[1_1_12rem] lg:w-52 lg:flex-none', className)}>
      <Search className="pointer-events-none absolute left-2 top-2 h-4 w-4 text-gray-400" aria-hidden="true" />
      <input
        ref={inputRef}
        type="search"
        aria-label={label}
        title={placeholder}
        placeholder={placeholder}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className={cn(BAR_FIELD, 'w-full pl-7 pr-7 [&::-webkit-search-cancel-button]:hidden')}
      />
      {value && (
        <button type="button" aria-label="検索の文字を消す" onClick={() => onChange('')} className="absolute right-1.5 top-2 text-gray-400 hover:text-gray-700">
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      )}
    </div>
  );
}

/** 2〜5個までの切り替え。多いときは BarFilter を使う。 */
export function BarTabs<T extends string>({ label, value, onChange, items }: ChoiceProps<T>) {
  return (
    <div role="tablist" aria-label={label} className={cn(SEGMENTED, 'max-w-full overflow-x-auto')}>
      {items.map((item) => (
        <button key={item.value} type="button" role="tab" aria-selected={item.value === value} onClick={() => onChange(item.value)} className={segmentClass(item.value === value)}>
          {item.label}
          {item.count !== undefined && <span className="font-normal text-gray-500"> {item.count}</span>}
        </button>
      ))}
    </div>
  );
}

/** 選ぶものが多い絞り込み。何かで絞っているときは色が付く。先頭の項目が「絞らない」。 */
export function BarFilter<T extends string>({ label, value, onChange, items }: ChoiceProps<T>) {
  const active = value !== items[0]?.value;
  return (
    <select
      aria-label={`${label}で絞り込む`}
      title={label}
      value={value}
      onChange={(e) => onChange(e.target.value as T)}
      className={cn(BAR_FIELD, 'max-w-44', active && 'border-blue-400 bg-blue-50 text-blue-800')}
    >
      {items.map((item, i) => (
        <option key={item.value} value={item.value}>
          {i === 0 ? `${label}：${item.label}` : item.label}
          {item.count !== undefined && `（${item.count}）`}
        </option>
      ))}
    </select>
  );
}

/** 帯の主な操作の見た目（帯の右側では globals.css がそろえるが、BarTools から置いたときも同じにする） */
const BAR_PRIMARY = 'h-8 bg-blue-600 px-2.5 text-xs hover:bg-blue-700';

/** 「追加」ボタン。見るだけの人には出さない。 */
export function BarAdd({ label, onClick }: { label: string; onClick: () => void }) {
  const { canEdit } = useReadOnly();
  if (!canEdit) return null;
  return (
    <Button type="button" size="sm" className={BAR_PRIMARY} onClick={onClick}>
      <Plus className="mr-1 h-4 w-4" aria-hidden="true" />
      {label}
    </Button>
  );
}

/** 「追加」ボタン。押すと、その下に入力の欄が開く。 */
export function AddPopover({ label, children, wide }: { label: string; children: (close: () => void) => ReactNode; wide?: boolean }) {
  const { canEdit } = useReadOnly();
  const [open, setOpen] = useState(false);
  if (!canEdit) return null;
  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger asChild>
        <Button size="sm" className={BAR_PRIMARY}>
          <Plus className="mr-1 h-4 w-4" aria-hidden="true" />
          {label}
        </Button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          align="end"
          sideOffset={6}
          collisionPadding={8}
          aria-label={label}
          className={cn('z-50 max-h-[80dvh] max-w-[calc(100vw-1rem)] overflow-y-auto rounded-lg border border-gray-200 bg-white p-3 shadow-xl', wide ? 'w-[44rem]' : 'w-[26rem]')}
        >
          {children(() => setOpen(false))}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
