'use client';

// 選ぶ欄の共通の形。押すと検索できるモーダルが開き、そこから選ぶ（プルダウンは候補が多いと探せないため）。

import { useEffect, useMemo, useState, type ReactNode } from 'react';
import * as DialogPrimitive from '@radix-ui/react-dialog';
import { Check, ChevronsUpDown, Loader2, Plus, Search, X } from 'lucide-react';
import { cn } from '@/lib/utils';

export interface PickOption {
  value: string;
  label: string;
  /** 選んだ後に欄へ出す文（「親 / 子」など）。なければ label */
  full?: string;
  /** 名前の下に小さく出す文（日付・所属・要求の名前など）。検索の対象にもなる */
  sub?: string | null;
  icon?: ReactNode;
  trailing?: ReactNode;
  /** 親子の深さ（字下げ） */
  depth?: number;
  disabled?: boolean;
}

/** 候補そのもの、または開いた時に読む関数。 */
export type PickOptions = PickOption[] | (() => Promise<PickOption[]>);

const SHOWN = 200;
/** 全角と半角、大文字と小文字の違いをなくす。 */
export const fold = (s: string) => s.normalize('NFKC').toLowerCase();

export function matchOptions(options: PickOption[], query: string): PickOption[] {
  const words = fold(query).split(/\s+/).filter(Boolean);
  return words.length === 0 ? options : options.filter((o) => {
    const text = fold(`${o.label} ${o.sub ?? ''}`);
    return words.every((w) => text.includes(w));
  });
}

/** 検索欄を上に固定した、選ぶためのモーダルの枠。ほかのモーダルの上にも出せる。 */
export function PickerShell({
  open, onOpenChange, title, query, onQuery, onKeyDown, placeholder = '検索', activeId, footer, children,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  query: string;
  onQuery: (query: string) => void;
  onKeyDown?: (e: React.KeyboardEvent<HTMLInputElement>) => void;
  placeholder?: string;
  activeId?: string;
  footer?: ReactNode;
  children: ReactNode;
}) {
  return (
    <DialogPrimitive.Root open={open} onOpenChange={onOpenChange}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 z-[80] bg-black/40" />
        <DialogPrimitive.Content
          aria-describedby={undefined}
          // ラベルの中で使っても、モーダル内のクリックを外側の要素へ渡さない
          onClick={(e) => e.stopPropagation()}
          className="fixed left-1/2 top-[6dvh] z-[80] flex max-h-[86dvh] w-[calc(100%-1rem)] max-w-2xl -translate-x-1/2 flex-col overflow-hidden rounded-xl border border-gray-200 bg-white text-gray-900 shadow-xl focus:outline-none sm:w-[calc(100%-2rem)]"
        >
          <DialogPrimitive.Title className="px-4 pt-3 text-xs font-medium text-gray-500">{title}</DialogPrimitive.Title>
          <div className="flex items-center gap-2 border-b border-gray-200 px-4 py-2">
            <Search className="h-4 w-4 shrink-0 text-gray-400" />
            <input
              autoFocus
              role="combobox"
              aria-expanded
              aria-controls="pick-list"
              aria-activedescendant={activeId}
              aria-label={`${title}（検索）`}
              value={query}
              onChange={(e) => onQuery(e.target.value)}
              onKeyDown={onKeyDown}
              placeholder={placeholder}
              className="min-w-0 flex-1 bg-transparent py-1 text-base outline-none placeholder:text-gray-400"
            />
            <DialogPrimitive.Close className="shrink-0 rounded p-1 text-gray-500 hover:bg-gray-100" aria-label="閉じる">
              <X className="h-4 w-4" />
            </DialogPrimitive.Close>
          </div>
          <div id="pick-list" role="listbox" aria-label={title} className="min-h-0 flex-1 overflow-y-auto p-2">{children}</div>
          {footer && <div className="flex items-center justify-end gap-2 border-t border-gray-200 px-4 py-2.5">{footer}</div>}
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}

function PickModal({
  open, onOpenChange, label, options, selected, onPick, emptyLabel, allowNew, many, spaced, footer, initialQuery = '',
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  label: string;
  options: PickOption[] | null;
  selected: string[];
  onPick: (values: string[]) => void;
  emptyLabel?: string | null;
  allowNew?: boolean;
  many?: boolean;
  spaced?: boolean;
  footer?: ReactNode;
  initialQuery?: string;
}) {
  const [query, setQuery] = useState(initialQuery);
  const [active, setActive] = useState(0);
  const found = useMemo(() => matchOptions(options ?? [], query), [options, query]);
  const typed = many ? query.split(spaced ? /[、,，]+/ : /[、,，\s]+/).map((t) => t.trim()).filter(Boolean) : [query.trim()].filter(Boolean);
  const fresh = allowNew ? typed.filter((t) => !selected.includes(t) && !options?.some((o) => o.value === t)) : [];
  const rows: { key: string; values: string[]; disabled?: boolean; on?: boolean; node: ReactNode; depth?: number }[] = [
    ...(emptyLabel && !query.trim()
      ? [{ key: '', values: [''], on: selected.length === 0, node: <span className="text-gray-500">{emptyLabel}</span> }]
      : []),
    ...found.slice(0, SHOWN).map((o) => ({
      key: `o:${o.value}`,
      values: [o.value],
      disabled: o.disabled,
      on: selected.includes(o.value),
      depth: query.trim() ? 0 : o.depth,
      node: (
        <>
          {o.icon}
          <span className="min-w-0 flex-1">
            <span className="block break-words text-gray-900">{o.label}</span>
            {o.sub && <span className="block break-words text-xs text-gray-500">{o.sub}</span>}
          </span>
          {o.trailing}
        </>
      ),
    })),
    ...(fresh.length > 0
      ? [{ key: '+', values: fresh, node: <span className="flex items-center gap-1 text-blue-700"><Plus className="h-4 w-4" />{fresh.map((t) => `「${t}」`).join('')}{many ? 'を追加' : 'に設定'}</span> }]
      : []),
  ];
  const at = Math.min(active, rows.length - 1);
  const pick = (row: (typeof rows)[number]) => {
    if (row.key === '+') setQuery('');
    onPick(row.values);
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.nativeEvent.isComposing) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const next = Math.max(0, Math.min(rows.length - 1, at + (e.key === 'ArrowDown' ? 1 : -1)));
      setActive(next);
      document.getElementById(`pick-${next}`)?.scrollIntoView?.({ block: 'nearest' });
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const row = rows[at];
      if (row && !row.disabled) pick(row);
    }
  };

  return (
    <PickerShell
      open={open}
      onOpenChange={onOpenChange}
      title={`${label}を選択`}
      query={query}
      onQuery={(q) => { setQuery(q); setActive(0); }}
      onKeyDown={onKeyDown}
      placeholder={allowNew ? '検索（一覧にない項目は、入力して追加できます）' : '検索'}
      activeId={rows.length > 0 ? `pick-${at}` : undefined}
      footer={footer}
    >
      {rows.map((row, i) => (
        <button
          key={row.key}
          id={`pick-${i}`}
          type="button"
          role="option"
          aria-selected={!!row.on}
          disabled={row.disabled}
          onClick={() => pick(row)}
          onMouseMove={() => setActive(i)}
          style={row.depth ? { paddingLeft: `${8 + row.depth * 18}px` } : undefined}
          className={cn(
            'flex w-full items-center gap-2 rounded-md px-2 py-2 text-left text-sm disabled:cursor-not-allowed disabled:opacity-40',
            i === at && 'bg-gray-100',
            row.on && 'bg-blue-50',
          )}
        >
          <span className={cn('flex h-4 w-4 shrink-0 items-center justify-center', many && 'rounded border border-gray-300', many && row.on && 'border-blue-600 bg-blue-600')}>
            {row.on && <Check className={cn('h-3.5 w-3.5', many ? 'text-white' : 'text-blue-600')} />}
          </span>
          {row.node}
        </button>
      ))}
      {options && found.length === 0 && (
        <p className="px-2 py-6 text-center text-sm text-gray-500">{query.trim() ? '該当する項目がありません' : 'まだ登録がありません'}</p>
      )}
      {found.length > SHOWN && <p className="px-2 py-3 text-center text-xs text-gray-500">ほか{found.length - SHOWN}件。キーワードを入力して絞り込んでください。</p>}
    </PickerShell>
  );
}

/** 開いた時に候補を読む。いちど読んだら覚えておく。 */
function useOptions(source: PickOptions) {
  const [loaded, setLoaded] = useState<PickOption[] | null>(null);
  const [failed, setFailed] = useState(false);
  const load = () => {
    if (typeof source !== 'function' || loaded) return;
    setFailed(false);
    source().then(setLoaded, () => setFailed(true));
  };
  return { options: typeof source === 'function' ? loaded : source, failed, load };
}

function LoadState({ failed, load }: { failed: boolean; load: () => void }) {
  return failed ? (
    <p className="mr-auto text-sm text-red-700">
      読み込めませんでした。
      <button type="button" onClick={load} className="ml-1 font-medium underline">再読み込み</button>
    </p>
  ) : (
    <p className="mr-auto flex items-center gap-1.5 text-sm text-gray-500"><Loader2 className="h-4 w-4 animate-spin" />読込中…</p>
  );
}

const box = 'rounded-md border border-gray-300 bg-white text-sm hover:border-gray-400 focus:outline-none focus-visible:border-primary focus-visible:ring-1 focus-visible:ring-primary';

/** 1つ選ぶ欄。`emptyLabel` を渡さなければ、空には戻せない。 */
export function PickField({
  label, options: source, value, onChange, emptyLabel, placeholder, allowNew, disabled, className, id,
}: {
  /** 何を選ぶか（「会議」など）。モーダルの題名と読み上げに使う */
  label: string;
  options: PickOptions;
  value: string;
  onChange: (value: string) => void;
  /** 選んでいない時の文。渡すと、一覧の先頭にも出て外せる */
  emptyLabel?: string;
  /** 選んでいない時に欄へ出す文。なければ emptyLabel */
  placeholder?: string;
  /** 一覧にない言葉も、そのまま値にできる */
  allowNew?: boolean;
  disabled?: boolean;
  className?: string;
  id?: string;
}) {
  const [open, setOpen] = useState(false);
  const { options, failed, load } = useOptions(source);
  const hit = options?.find((o) => o.value === value);
  const text = value ? hit?.full ?? hit?.label ?? (allowNew || !options ? value : '（見つかりません）') : placeholder ?? emptyLabel ?? '選択';
  return (
    <>
      <button
        type="button"
        id={id}
        disabled={disabled}
        aria-haspopup="dialog"
        aria-label={`${label}：${text}`}
        onClick={() => { load(); setOpen(true); }}
        className={cn('flex w-full min-w-0 items-center gap-2 px-2.5 py-1.5 text-left disabled:cursor-not-allowed disabled:bg-gray-50 disabled:text-gray-600', box, value ? 'text-gray-900' : 'text-gray-500', className)}
      >
        {hit?.icon}
        <span className="line-clamp-2 min-w-0 flex-1 break-words" title={text}>{text}</span>
        <ChevronsUpDown className="h-3.5 w-3.5 shrink-0 text-gray-400" />
      </button>
      {open && (
        <PickModal
          open
          onOpenChange={setOpen}
          label={label}
          options={options}
          selected={value ? [value] : []}
          emptyLabel={emptyLabel}
          allowNew={allowNew}
          onPick={([v]) => { setOpen(false); if (v !== value) onChange(v); }}
          footer={options ? undefined : <LoadState failed={failed} load={load} />}
        />
      )}
    </>
  );
}

/** 1つ選ぶモーダルだけを出す。欄の見た目を自分で持つところ（Excel のような表）で使う。 */
export function PickDialog({ label, options: source, value, onPick, onClose, emptyLabel, allowNew, initialQuery }: {
  label: string;
  options: PickOptions;
  value: string;
  onPick: (value: string) => void;
  onClose: () => void;
  emptyLabel?: string;
  allowNew?: boolean;
  /** 開いたときに、もう入れてある検索の言葉 */
  initialQuery?: string;
}) {
  const { options, failed, load } = useOptions(source);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- 開いたときに1回だけ読む
  useEffect(load, []);
  return (
    <PickModal
      open
      onOpenChange={onClose}
      label={label}
      options={options}
      selected={value ? [value] : []}
      emptyLabel={emptyLabel}
      allowNew={allowNew}
      initialQuery={initialQuery}
      onPick={([v]) => { onPick(v); onClose(); }}
      footer={options ? undefined : <LoadState failed={failed} load={load} />}
    />
  );
}

/** いくつも選ぶ欄。選んだものは札で並ぶ。 */
export function PickManyField({
  label, options: source, values, onChange, allowNew, spaced, renderChip, dense, disabled, className,
}: {
  label: string;
  options: PickOptions;
  values: string[];
  onChange: (values: string[]) => void;
  allowNew?: boolean;
  /** 書いて足すとき、空白では分けない（人の名前など） */
  spaced?: boolean;
  /** 札の中身。押せる札にしたいときなどに渡す。なければ名前 */
  renderChip?: (value: string) => ReactNode;
  /** 表のマスに置くとき。選ぶボタンを右上の印だけにして、行を高くしない */
  dense?: boolean;
  disabled?: boolean;
  className?: string;
}) {
  const [opened, setOpened] = useState(false);
  const { options, failed, load } = useOptions(source);
  const hitOf = (v: string) => options?.find((o) => o.value === v);
  const nameOf = (v: string) => hitOf(v)?.full ?? hitOf(v)?.label ?? v;
  return (
    <div className={cn('flex min-h-[2.125rem] flex-wrap items-center gap-1 px-1.5 py-1', box, disabled && 'bg-gray-50', dense && 'relative pr-6', className)}>
      {/* ラベルを押した時に開くよう、並びは先頭に置く（見た目は最後） */}
      <button
        type="button"
        disabled={disabled}
        aria-haspopup="dialog"
        aria-label={`${label}を選択`}
        onClick={() => { load(); setOpened(true); }}
        className={cn('flex items-center rounded px-1 py-0.5 text-left text-gray-500 hover:text-gray-900 disabled:cursor-not-allowed', dense ? 'absolute inset-y-0 right-0 items-start pt-2 disabled:hidden' : 'order-last min-w-[4rem] flex-1 justify-between gap-1')}
      >
        {values.length === 0 && !dense ? '選択' : <span className="sr-only">選択</span>}
        <ChevronsUpDown className="ml-auto h-3.5 w-3.5 shrink-0 text-gray-400" />
      </button>
      {values.map((v) => (
        <span key={v} className="inline-flex max-w-full items-center gap-1 rounded bg-gray-100 px-1.5 py-0.5 text-gray-900">
          {renderChip?.(v) ?? <span className="truncate" title={hitOf(v)?.label}>{nameOf(v)}</span>}
          {!disabled && (
            <button type="button" aria-label={`${nameOf(v)}を解除`} onClick={() => onChange(values.filter((x) => x !== v))} className="rounded text-gray-500 hover:text-gray-900">
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </span>
      ))}
      {opened && (
        <PickManyDialog
          label={label}
          options={options}
          values={values}
          onChange={onChange}
          onClose={() => setOpened(false)}
          allowNew={allowNew}
          spaced={spaced}
          footer={!options && <LoadState failed={failed} load={load} />}
        />
      )}
    </div>
  );
}

/** いくつも選ぶモーダル。「決定」を押すまで、値は変えない。 */
export function PickManyDialog({ label, options, values, onChange, onClose, allowNew, spaced, footer }: {
  label: string;
  /** 読んでいる間は null */
  options: PickOption[] | null;
  values: string[];
  onChange: (values: string[]) => void;
  onClose: () => void;
  allowNew?: boolean;
  spaced?: boolean;
  footer?: ReactNode;
}) {
  const [draft, setDraft] = useState(values);
  return (
    <PickModal
      open
      many
      onOpenChange={onClose}
      label={label}
      // 選択ずみのものを先頭に出す。一覧にないものも、外せるように並べる
      options={options && [
        ...draft.filter((v) => !options.some((o) => o.value === v)).map((v) => ({ value: v, label: v })),
        ...options.filter((o) => values.includes(o.value)),
        ...options.filter((o) => !values.includes(o.value)),
      ]}
      selected={draft}
      allowNew={allowNew}
      spaced={spaced}
      onPick={(picked) => setDraft(picked.every((v) => draft.includes(v)) ? draft.filter((v) => !picked.includes(v)) : [...draft, ...picked.filter((v) => !draft.includes(v))])}
      footer={
        <>
          {footer}
          <button type="button" onClick={onClose} className="rounded-md px-3 py-1.5 text-sm text-gray-600 hover:bg-gray-100">キャンセル</button>
          <button type="button" onClick={() => { onChange(draft); onClose(); }} className="rounded-md bg-[#050f3e] px-3 py-1.5 text-sm font-medium text-white hover:opacity-90">
            決定（{draft.length}件）
          </button>
        </>
      }
    />
  );
}

/** 「足す」ボタン。押すと選ぶモーダルが開き、1つ選ぶと閉じる。 */
export function PickButton({ label, options, onPick, allowNew, className, children }: {
  label: string;
  options: PickOption[];
  onPick: (value: string) => void;
  allowNew?: boolean;
  className?: string;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" aria-haspopup="dialog" onClick={() => setOpen(true)} className={cn('inline-flex items-center gap-1 px-3 py-1.5 font-medium text-gray-800', box, className)}>
        <Plus className="h-4 w-4" />
        {children}
      </button>
      {open && (
        <PickModal open onOpenChange={setOpen} label={label} options={options} selected={[]} allowNew={allowNew} onPick={([value]) => { setOpen(false); onPick(value); }} />
      )}
    </>
  );
}
