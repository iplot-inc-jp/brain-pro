'use client';

import { useState, type ReactNode } from 'react';
import { ChevronDown, Filter, Maximize2, Minimize2, Plus, Search, SlidersHorizontal, type LucideIcon } from 'lucide-react';
import { CanvasToolbar, SEGMENTED, ToolButton, ToolSeparator, segmentClass } from '@/components/ui/canvas-page';
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuPortal,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { cn } from '@/lib/utils';
import {
  GANTT_COLUMNS,
  GANTT_GROUPS,
  GANTT_SORTS,
  GANTT_ZOOMS,
  countGanttFilters,
  emptyGanttFilters,
  type GanttFilters,
  type GanttGroupBy,
  type GanttSortKey,
  type GanttView,
  type GanttViewState,
} from '@/lib/gantt-view';
import { TASK_ISSUE_TYPES, taskIssueTypeLabels, type TaskIssueType } from '@/lib/tasks';
import { PICKER_FIELDS, type PickerField, type TaskFieldOptions } from './fields';

const MENU = 'max-h-[70vh] max-w-[calc(100vw-1rem)] overflow-y-auto bg-white';

/** メニューを開いたまま、続けて切り替えられるようにする。 */
const keepOpen = (e: Event) => e.preventDefault();

/** ビューの切り替え・追加・名前の変更・削除。 */
export function GanttViewTabs({
  state,
  view,
  onUpdate,
}: {
  state: GanttViewState;
  view: GanttView;
  onUpdate: (change: (prev: GanttViewState) => GanttViewState) => void;
}) {
  const [renaming, setRenaming] = useState<string | null>(null);

  const addView = () => {
    const id = `v${Date.now().toString(36)}`;
    onUpdate((prev) => ({
      activeId: id,
      views: [...prev.views, { ...view, id, name: '新しいビュー' }],
    }));
    setRenaming(id);
  };
  const removeView = () =>
    onUpdate((prev) => {
      const views = prev.views.filter((v) => v.id !== view.id);
      return { activeId: views[0].id, views };
    });
  const rename = (id: string, name: string) => {
    setRenaming(null);
    if (!name.trim()) return;
    onUpdate((prev) => ({
      ...prev,
      views: prev.views.map((v) => (v.id === id ? { ...v, name: name.trim() } : v)),
    }));
  };

  return (
    // ビューが増えても帯を広げず、この中で横に送る
    <div role="group" aria-label="ビュー" className={cn(SEGMENTED, 'order-last min-w-0 max-w-full shrink items-center overflow-x-auto lg:order-none')}>
      {state.views.map((v) => {
        const active = v.id === view.id;
        if (renaming === v.id) {
          return (
            <input
              key={v.id}
              autoFocus
              defaultValue={v.name}
              aria-label="ビューの名前"
              onFocus={(e) => e.currentTarget.select()}
              onBlur={(e) => rename(v.id, e.target.value)}
              onKeyDown={(e) => {
                if (e.nativeEvent.isComposing) return;
                if (e.key === 'Enter') e.currentTarget.blur();
                if (e.key === 'Escape') setRenaming(null);
              }}
              className="h-6 w-28 shrink-0 rounded border border-blue-400 px-1.5 text-xs focus:outline-none"
            />
          );
        }
        return (
          <span key={v.id} className={cn('flex shrink-0 items-center rounded', active && 'bg-white shadow-sm')}>
            <button
              type="button"
              aria-pressed={active}
              onClick={() => onUpdate((prev) => ({ ...prev, activeId: v.id }))}
              onDoubleClick={() => setRenaming(v.id)}
              className={cn(segmentClass(active), 'shadow-none', active && 'pr-0.5 sm:pr-0.5')}
            >
              {v.name}
            </button>
            {active && (
              <DropdownMenu modal={false}>
                <DropdownMenuTrigger aria-label={`${v.name}のビュー設定`} className="rounded p-0.5 text-gray-500 hover:bg-gray-100">
                  <ChevronDown className="h-3 w-3" />
                </DropdownMenuTrigger>
                <DropdownMenuContent align="start" className={MENU}>
                  {/* メニューが閉じてフォーカスを戻した後に、名前の入力欄を出す。 */}
                  <DropdownMenuItem onSelect={() => setTimeout(() => setRenaming(v.id), 0)}>名前を変更</DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => setTimeout(addView, 0)}>複製</DropdownMenuItem>
                  <DropdownMenuItem disabled={state.views.length < 2} onSelect={removeView} className="text-red-600">
                    削除
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            )}
          </span>
        );
      })}
      <button
        type="button"
        onClick={addView}
        title="今の設定をもとに、新しいビューを追加"
        aria-label="ビューを追加"
        className="shrink-0 rounded p-1 text-gray-500 hover:text-gray-900"
      >
        <Plus className="h-3.5 w-3.5" />
      </button>
    </div>
  );
}

/** 「新規」。種別を選んで追加する。 */
export function GanttCreateMenu({ onCreate }: { onCreate: (type: TaskIssueType) => void }) {
  return (
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger className="flex h-8 shrink-0 items-center gap-1 rounded-md bg-blue-600 px-2.5 text-xs font-medium text-white hover:bg-blue-700">
        <Plus className="h-4 w-4" aria-hidden="true" />
        新規
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className={MENU}>
        {TASK_ISSUE_TYPES.map((t) => (
          <DropdownMenuItem key={t} onSelect={() => onCreate(t)}>
            {taskIssueTypeLabels[t].label}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** 検索・絞り込み・表示・粒度。図のページでは上の帯に出る（全画面の間は start / end も並べる）。 */
export function GanttToolbar({
  view,
  options,
  fullscreen,
  onPatch,
  onToggleFullscreen,
  start,
  end,
}: {
  view: GanttView;
  options: TaskFieldOptions;
  fullscreen: boolean;
  onPatch: (patch: Partial<GanttView>) => void;
  onToggleFullscreen: () => void;
  start?: ReactNode;
  end?: ReactNode;
}) {
  const filterCount = countGanttFilters(view.filters);
  const setFilters = (patch: Partial<GanttFilters>) =>
    onPatch({ filters: { ...view.filters, ...patch } });

  return (
    <CanvasToolbar inline={fullscreen}>
      {start}
      <label className="relative shrink-0" title="タスクを検索">
        <Search className="pointer-events-none absolute left-2 top-2 h-4 w-4 text-gray-700" aria-hidden="true" />
        {/* ふだんは絵だけ。押すか、検索中のあいだは広がる */}
        <input
          value={view.filters.text}
          onChange={(e) => setFilters({ text: e.target.value })}
          placeholder="検索"
          aria-label="タスクを検索"
          className="h-8 w-8 cursor-pointer rounded-md border border-transparent bg-transparent pl-8 text-xs transition-[width] placeholder:text-transparent hover:bg-gray-100 focus:w-40 focus:cursor-text focus:border-blue-400 focus:bg-white focus:pr-2 focus:placeholder:text-gray-500 focus:outline-none [&:not(:placeholder-shown)]:w-40 [&:not(:placeholder-shown)]:border-blue-300 [&:not(:placeholder-shown)]:bg-blue-50 [&:not(:placeholder-shown)]:pr-2"
        />
      </label>

      <Menu icon={Filter} label="絞り込み" count={filterCount}>
        {(Object.keys(PICKER_FIELDS) as PickerField[]).map((field) => (
          <FilterSub
            key={field}
            field={field}
            selected={view.filters[field] as string[]}
            options={options}
            onChange={(values) => setFilters({ [field]: values })}
          />
        ))}
        <DropdownMenuSeparator />
        <DropdownMenuCheckboxItem
          checked={view.filters.overdueOnly}
          onSelect={keepOpen}
          onCheckedChange={(c) => setFilters({ overdueOnly: !!c })}
        >
          期限切れだけ
        </DropdownMenuCheckboxItem>
        <DropdownMenuCheckboxItem
          checked={view.filters.hideDone}
          onSelect={keepOpen}
          onCheckedChange={(c) => setFilters({ hideDone: !!c })}
        >
          完了を隠す
        </DropdownMenuCheckboxItem>
        {filterCount > 0 && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={() => onPatch({ filters: emptyGanttFilters() })} className="text-blue-700">
              絞り込みをやめる
            </DropdownMenuItem>
          </>
        )}
      </Menu>

      <Menu icon={SlidersHorizontal} label="表示">
        <Sub label="グループ" value={view.groupBy === 'none' ? undefined : GANTT_GROUPS.find((g) => g[0] === view.groupBy)![1]}>
          <DropdownMenuRadioGroup value={view.groupBy} onValueChange={(v) => onPatch({ groupBy: v as GanttGroupBy })}>
            {GANTT_GROUPS.map(([key, label]) => (
              <DropdownMenuRadioItem key={key} value={key}>
                {label}
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
        </Sub>
        <Sub label="並べ替え" value={view.sortKey === 'manual' ? undefined : GANTT_SORTS.find((s) => s[0] === view.sortKey)![1]}>
          <DropdownMenuRadioGroup value={view.sortKey} onValueChange={(v) => onPatch({ sortKey: v as GanttSortKey })}>
            {GANTT_SORTS.map(([key, label]) => (
              <DropdownMenuRadioItem key={key} value={key}>
                {label}
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
          {view.sortKey !== 'manual' && (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuCheckboxItem
                checked={view.sortDir === 'desc'}
                onSelect={keepOpen}
                onCheckedChange={(c) => onPatch({ sortDir: c ? 'desc' : 'asc' })}
              >
                降順
              </DropdownMenuCheckboxItem>
            </>
          )}
        </Sub>
        <Sub label="列">
          {GANTT_COLUMNS.map((c) => (
            <DropdownMenuCheckboxItem
              key={c.key}
              checked={view.columns.includes(c.key)}
              onSelect={keepOpen}
              onCheckedChange={(on) =>
                onPatch({
                  columns: GANTT_COLUMNS.map((x) => x.key).filter((k) =>
                    k === c.key ? !!on : view.columns.includes(k),
                  ),
                })
              }
            >
              {c.label}
            </DropdownMenuCheckboxItem>
          ))}
        </Sub>
        <DropdownMenuSeparator />
        {(
          [
            ['showDependencies', '依存の矢印'],
            ['showCritical', 'クリティカルパス（遅れると全体が遅れる作業）'],
            ['showBaseline', 'ベースライン（計画時の日程）'],
            ['autoShift', '日程が重なった後続を自動でずらす'],
          ] as const
        ).map(([key, label]) => (
          <DropdownMenuCheckboxItem
            key={key}
            checked={view[key]}
            onSelect={keepOpen}
            onCheckedChange={(on) => onPatch({ [key]: !!on })}
          >
            {label}
          </DropdownMenuCheckboxItem>
        ))}
      </Menu>

      <ToolSeparator />
      <div className={SEGMENTED} role="group" aria-label="時間軸の粒度">
        {GANTT_ZOOMS.map((z) => (
          <button
            key={z.key}
            type="button"
            aria-pressed={view.zoom === z.key}
            onClick={() => onPatch({ zoom: z.key })}
            className={segmentClass(view.zoom === z.key)}
          >
            {z.label}
          </button>
        ))}
      </div>
      <ToolButton
        icon={fullscreen ? Minimize2 : Maximize2}
        label={fullscreen ? '縮小' : '全画面'}
        showLabel={fullscreen ? 'always' : 'never'}
        onClick={onToggleFullscreen}
        title={fullscreen ? '全画面を解除（Esc）' : '全画面表示'}
      />
      {end}
    </CanvasToolbar>
  );
}

function Menu({ icon, label, count = 0, children }: { icon: LucideIcon; label: string; count?: number; children: ReactNode }) {
  return (
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger asChild>
        <ToolButton icon={icon} label={count > 0 ? `${label} ${count}件` : label} showLabel="always" active={count > 0 || undefined} />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className={MENU}>
        {children}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function Sub({ label, value, children }: { label: string; value?: ReactNode; children: ReactNode }) {
  return (
    <DropdownMenuSub>
      <DropdownMenuSubTrigger>
        {label}
        {value !== undefined && <span className="ml-2 text-xs text-blue-700">{value}</span>}
      </DropdownMenuSubTrigger>
      <DropdownMenuPortal>
        <DropdownMenuSubContent className={MENU}>{children}</DropdownMenuSubContent>
      </DropdownMenuPortal>
    </DropdownMenuSub>
  );
}

/** 項目ごとの絞り込み（複数選択）。 */
function FilterSub({
  field,
  selected,
  options,
  onChange,
}: {
  field: PickerField;
  selected: string[];
  options: TaskFieldOptions;
  onChange: (values: string[]) => void;
}) {
  const def = PICKER_FIELDS[field];
  const list = [
    ...def.options(options),
    ...(def.clearLabel ? [{ value: '', label: def.clearLabel }] : []),
  ];
  return (
    <Sub label={def.label} value={selected.length > 0 ? selected.length : undefined}>
      {list.map((o) => (
        <DropdownMenuCheckboxItem
          key={o.value}
          checked={selected.includes(o.value)}
          onSelect={keepOpen}
          onCheckedChange={(on) =>
            onChange(on ? [...selected, o.value] : selected.filter((v) => v !== o.value))
          }
        >
          {o.label}
        </DropdownMenuCheckboxItem>
      ))}
    </Sub>
  );
}
