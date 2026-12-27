'use client';

import { useEffect, useMemo, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { ExternalLink, Plus, Trash2, X } from 'lucide-react';
import { parseDay, daysBetween } from '@/lib/gantt';
import { PanelResizer } from '@/components/ui/panel-resizer';
import { isDone, ownSpan, type ScheduleAnalysis, type Span } from '@/lib/schedule';
import {
  collectDescendantIds,
  taskIssueTypeOf,
  type IssueNodeRef,
  type Task,
  type TaskDependency,
} from '@/lib/tasks';
import { DependencyFields } from './DependencyMenu';
import {
  DateField,
  NumberField,
  PickerCell,
  PICKER_FIELDS,
  type PickerField,
  type TaskFieldOptions,
  type TaskPatch,
} from './fields';
import { PropertyPicker } from './PropertyPicker';

/**
 * タスクの詳細パネル。変更はその場で保存する（保存ボタンは無い）。
 * タイムラインを見ながら編集できるよう、画面の右側に重ねて出す。
 */
export function GanttTaskPanel({
  task,
  tasks,
  dependencies,
  analysis,
  progress,
  projectId,
  options,
  issueNodes,
  canEdit,
  isNew,
  onPatch,
  onSchedule,
  onConnect,
  onUpdateDependency,
  onRemoveDependency,
  onCreateChild,
  onDelete,
  onOpen,
  onClose,
}: {
  task: Task;
  tasks: Task[];
  dependencies: TaskDependency[];
  analysis: ScheduleAnalysis;
  progress: Map<string, number>;
  projectId: string;
  options: TaskFieldOptions;
  issueNodes: IssueNodeRef[];
  canEdit: boolean;
  /** 作った直後か（名前をすぐ打ち替えられるよう、選択した状態で開く）。 */
  isNew: boolean;
  onPatch: (taskId: string, patch: TaskPatch) => void;
  onSchedule: (taskId: string, span: Span) => void;
  onConnect: (predecessorId: string, successorId: string) => void;
  onUpdateDependency: (dep: TaskDependency) => void;
  onRemoveDependency: (dep: TaskDependency) => void;
  onCreateChild: (parentId: string) => void;
  onDelete: (task: Task) => void;
  onOpen: (taskId: string) => void;
  onClose: () => void;
}) {
  const patch = (p: TaskPatch) => onPatch(task.id, p);
  const byId = useMemo(() => new Map(tasks.map((t) => [t.id, t])), [tasks]);
  const isEpic = taskIssueTypeOf(task) === 'EPIC';

  const children = tasks
    .filter((t) => t.parentId === task.id || (isEpic && t.epicId === task.id))
    .sort((a, b) => a.order - b.order);
  const summary = tasks.some((t) => t.parentId === task.id && ownSpan(t));
  const predecessors = dependencies.filter((d) => d.successorId === task.id);
  const successors = dependencies.filter((d) => d.predecessorId === task.id);

  // 親や先行に選べるのは、自分と配下を除いたタスク（循環を作らない）。
  const others = useMemo(() => {
    const below = collectDescendantIds(tasks, task.id);
    return tasks
      .filter((t) => t.id !== task.id && !below.has(t.id))
      .map((t) => ({ value: t.id, label: t.title }));
  }, [tasks, task.id]);
  const linked = new Set(predecessors.map((d) => d.predecessorId));
  const nodeOptions = useMemo(
    () => issueNodes.map((n) => ({ value: n.id, label: `${n.label}（${n.treeTitle}）` })),
    [issueNodes],
  );

  const setDate = (key: 'startDate' | 'dueDate', next: string | null) => {
    const day = parseDay(next);
    const other = parseDay(key === 'startDate' ? task.dueDate : task.startDate);
    if (!day || !other) patch({ [key]: next });
    else if (key === 'startDate') onSchedule(task.id, { start: day, end: day > other ? day : other });
    else onSchedule(task.id, { start: day < other ? day : other, end: day });
  };

  const float = analysis.float.get(task.id);
  const baseline = ownSpan({
    startDate: task.baselineStartDate ?? null,
    dueDate: task.baselineDueDate ?? null,
  });
  const now = ownSpan(task);
  const slip = baseline && now ? daysBetween(baseline.end, now.end) : 0;

  const picker = (field: PickerField) => (
    <Row key={field} label={PICKER_FIELDS[field].label}>
      <PickerCell
        field={field}
        task={task}
        options={options}
        disabled={!canEdit}
        onPatch={patch}
        className="min-h-[28px] w-full rounded px-2"
      />
    </Row>
  );
  const number = (label: string, key: 'storyPoints' | 'estimatedHours' | 'actualHours', unit: string) => (
    <Row label={label}>
      <NumberField
        label={label}
        value={task[key] ?? null}
        step={0.5}
        disabled={!canEdit}
        onCommit={(v) => patch({ [key]: v })}
        className="w-20 rounded px-2 py-1.5 hover:bg-gray-100"
      />
      <span className="text-xs text-gray-400">{unit}</span>
    </Row>
  );

  return (
    <aside
      role="dialog"
      data-side-panel
      aria-label={`${task.title}の詳細`}
      // 広い画面では図の横に並べ、狭い画面では上に重ねる
      className="fixed inset-y-0 right-0 z-[60] flex w-[440px] max-w-full flex-col border-l border-gray-200 bg-white shadow-2xl lg:relative lg:z-auto lg:w-[max(var(--panel-w,20rem),360px)] lg:shrink-0 lg:shadow-none"
    >
      <PanelResizer />
      <div className="flex shrink-0 items-center gap-2 border-b border-gray-200 px-4 py-2">
        <Link
          href={`/dashboard/projects/${projectId}/tasks/${task.id}`}
          className="flex items-center gap-1 text-xs text-blue-600 hover:underline"
        >
          <ExternalLink className="h-3 w-3" />
          詳細ページ（コメント・添付）
        </Link>
        {canEdit && (
          <button
            type="button"
            onClick={() => onDelete(task)}
            title="タスクを削除"
            aria-label="タスクを削除"
            className="ml-auto rounded p-1 text-gray-400 hover:bg-red-50 hover:text-red-600"
          >
            <Trash2 className="h-4 w-4" />
          </button>
        )}
        <button
          type="button"
          onClick={onClose}
          title="閉じる（Esc）"
          aria-label="閉じる"
          className={`rounded p-1 text-gray-500 hover:bg-gray-100 ${canEdit ? '' : 'ml-auto'}`}
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-8 pt-3">
        <TextField
          key={`title:${task.id}`}
          value={task.title}
          required
          selectOnMount={isNew}
          disabled={!canEdit}
          label="タスク名"
          onCommit={(title) => patch({ title: title! })}
          className="mb-3 text-lg font-semibold text-gray-900"
        />

        {picker('status')}
        {picker('issueType')}
        {picker('priority')}
        {picker('assignee')}
        {!isEpic && picker('epic')}
        {picker('sprint')}
        {number('ストーリーポイント', 'storyPoints', 'SP')}
        <Row label="期間">
          <DateField
            label="開始日"
            value={task.startDate}
            disabled={!canEdit || summary}
            onCommit={(v) => setDate('startDate', v)}
            className="w-32 rounded px-2 py-1.5 hover:bg-gray-100"
          />
          <span className="text-xs text-gray-400">〜</span>
          <DateField
            label="期限"
            value={task.dueDate}
            disabled={!canEdit || summary}
            onCommit={(v) => setDate('dueDate', v)}
            className="w-32 rounded px-2 py-1.5 hover:bg-gray-100"
          />
        </Row>
        {summary && <Note>サブタスクの日程から自動で決まります。</Note>}
        {float !== undefined && !isDone(task) && (
          <Row label="余裕">
            <span className={`px-2 text-xs ${float <= 0 ? 'font-medium text-rose-600' : 'text-gray-700'}`}>
              {float > 0
                ? `${float} 日遅れても全体に影響しません`
                : float === 0
                  ? 'なし（遅れると全体が遅れます）'
                  : `${-float} 日足りません`}
            </span>
          </Row>
        )}
        {baseline && (
          <Row label="計画との差">
            <span className={`px-2 text-xs ${slip > 0 ? 'text-amber-700' : 'text-gray-700'}`}>
              {slip === 0 ? '計画どおり' : `${Math.abs(slip)} 日${slip > 0 ? '遅れ' : '前倒し'}`}
            </span>
          </Row>
        )}
        <Row label="進捗">
          {children.length > 0 || isDone(task) ? (
            <span className="px-2 text-xs text-gray-700">
              {progress.get(task.id) ?? 0}%
              {children.length > 0 && <span className="ml-1 text-gray-400">（配下から計算）</span>}
            </span>
          ) : (
            <>
              <input
                type="range"
                min={0}
                max={100}
                step={5}
                key={task.progress}
                defaultValue={task.progress}
                disabled={!canEdit}
                aria-label="進捗"
                onPointerUp={(e) => commitProgress(Number(e.currentTarget.value))}
                onKeyUp={(e) => commitProgress(Number(e.currentTarget.value))}
                className="mx-2 w-40 accent-blue-600"
              />
              <span className="text-xs tabular-nums text-gray-600">{task.progress}%</span>
            </>
          )}
        </Row>
        {number('予定工数', 'estimatedHours', '時間')}
        {number('実績工数', 'actualHours', '時間')}
        {picker('milestone')}
        {picker('area')}
        <Row label="親タスク">
          <PropertyPicker
            label="親タスク"
            value={task.parentId ?? ''}
            options={others}
            clearLabel="なし（トップレベル）"
            disabled={!canEdit}
            onChange={(v) => patch({ parentId: v || null })}
            className="min-h-[28px] w-full rounded px-2"
          >
            <span className="truncate text-xs text-gray-700">{byId.get(task.parentId ?? '')?.title}</span>
          </PropertyPicker>
        </Row>
        <Row label="論点">
          <PropertyPicker
            label="論点（課題・調査ツリー）"
            value={task.issueNodeId ?? ''}
            options={nodeOptions}
            clearLabel="なし"
            disabled={!canEdit}
            onChange={(v) => patch({ issueNodeId: v || null })}
            className="min-h-[28px] w-full rounded px-2"
          >
            <span className="truncate text-xs text-gray-700">
              {nodeOptions.find((n) => n.value === task.issueNodeId)?.label ?? task.issueNodeLabel}
            </span>
          </PropertyPicker>
        </Row>

        <Section title="説明">
          <TextField
            key={`description:${task.id}`}
            value={task.description ?? ''}
            disabled={!canEdit}
            multiline
            label="説明"
            placeholder="背景や手順など"
            onCommit={(description) => patch({ description })}
          />
        </Section>
        <Section title="達成条件">
          <TextField
            key={`criteria:${task.id}`}
            value={task.acceptanceCriteria ?? ''}
            disabled={!canEdit}
            multiline
            label="達成条件"
            placeholder="完了したと言える条件"
            onCommit={(acceptanceCriteria) => patch({ acceptanceCriteria })}
          />
        </Section>

        <Section title={isEpic ? '所属するタスク' : 'サブタスク'}>
          {children.map((c) => (
            <button
              key={c.id}
              type="button"
              onClick={() => onOpen(c.id)}
              className="flex w-full items-center gap-2 rounded px-2 py-1 text-left text-xs hover:bg-gray-100"
            >
              <span className={`min-w-0 flex-1 truncate ${isDone(c) ? 'text-gray-400 line-through' : 'text-gray-800'}`}>
                {c.title}
              </span>
              <span className="tabular-nums text-gray-400">{progress.get(c.id) ?? 0}%</span>
            </button>
          ))}
          {canEdit && (
            <button
              type="button"
              onClick={() => onCreateChild(task.id)}
              className="flex items-center gap-1 px-2 py-1 text-xs text-blue-600 hover:underline"
            >
              <Plus className="h-3.5 w-3.5" />
              追加
            </button>
          )}
        </Section>

        <Section title="先行タスク">
          {predecessors.map((d) => (
            <DependencyItem
              key={d.id}
              dep={d}
              title={byId.get(d.predecessorId)?.title ?? ''}
              shortage={analysis.violations.get(d.id)}
              canEdit={canEdit}
              onOpen={() => onOpen(d.predecessorId)}
              onChange={onUpdateDependency}
              onRemove={onRemoveDependency}
            />
          ))}
          {canEdit && (
            <PropertyPicker
              label="先行タスクを追加"
              value=""
              options={others.filter((o) => !linked.has(o.value))}
              onChange={(v) => onConnect(v, task.id)}
              className="gap-1 rounded px-2 py-1 text-xs text-blue-600"
            >
              <Plus className="h-3.5 w-3.5" />
              追加
            </PropertyPicker>
          )}
        </Section>
        {successors.length > 0 && (
          <Section title="後続タスク">
            {successors.map((d) => (
              <DependencyItem
                key={d.id}
                dep={d}
                title={byId.get(d.successorId)?.title ?? ''}
                shortage={analysis.violations.get(d.id)}
                canEdit={canEdit}
                onOpen={() => onOpen(d.successorId)}
                onChange={onUpdateDependency}
                onRemove={onRemoveDependency}
              />
            ))}
          </Section>
        )}
      </div>
    </aside>
  );

  function commitProgress(value: number) {
    if (value !== task.progress) patch({ progress: value });
  }
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex min-h-[32px] items-center">
      <span className="w-32 shrink-0 text-xs text-gray-500">{label}</span>
      <div className="flex min-w-0 flex-1 items-center gap-1">{children}</div>
    </div>
  );
}

function Note({ children }: { children: ReactNode }) {
  return <p className="ml-32 px-2 pb-1 text-[11px] text-gray-400">{children}</p>;
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="mt-5">
      <h3 className="mb-1 text-xs font-semibold text-gray-700">{title}</h3>
      {children}
    </section>
  );
}

function DependencyItem({
  dep,
  title,
  shortage,
  canEdit,
  onOpen,
  onChange,
  onRemove,
}: {
  dep: TaskDependency;
  title: string;
  shortage: number | undefined;
  canEdit: boolean;
  onOpen: () => void;
  onChange: (dep: TaskDependency) => void;
  onRemove: (dep: TaskDependency) => void;
}) {
  return (
    <div className="mb-1.5 rounded border border-gray-200 p-2">
      <div className="mb-1.5 flex items-center gap-1">
        <button type="button" onClick={onOpen} className="min-w-0 flex-1 truncate text-left text-xs text-gray-800 hover:underline">
          {title}
        </button>
        {canEdit && (
          <button
            type="button"
            onClick={() => onRemove(dep)}
            title="依存を削除"
            aria-label={`${title}との依存を削除`}
            className="rounded p-0.5 text-gray-400 hover:bg-gray-100 hover:text-red-600"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        )}
      </div>
      <DependencyFields dep={dep} disabled={!canEdit} onChange={onChange} />
      {shortage !== undefined && <p className="mt-1 text-[11px] text-red-600">日程が {shortage} 日足りません</p>}
    </div>
  );
}

/** 文字の入力欄。欄を離れたときに保存する（1 行なら Enter でも）。 */
function TextField({
  value,
  onCommit,
  label,
  disabled,
  multiline = false,
  required = false,
  selectOnMount = false,
  placeholder,
  className = 'text-xs leading-relaxed text-gray-700',
}: {
  value: string;
  /** 空にしたときは null。`required` のときは空では保存しない。 */
  onCommit: (value: string | null) => void;
  label: string;
  disabled: boolean;
  multiline?: boolean;
  required?: boolean;
  selectOnMount?: boolean;
  placeholder?: string;
  className?: string;
}) {
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  const commit = () => {
    const next = draft.trim();
    if (next === value.trim()) return;
    if (!next && required) setDraft(value);
    else onCommit(next || null);
  };
  const shared = {
    value: draft,
    disabled,
    placeholder,
    'aria-label': label,
    onChange: (e: { target: { value: string } }) => setDraft(e.target.value),
    onBlur: commit,
    className: `w-full rounded border border-transparent bg-transparent px-2 py-1 hover:border-gray-200 focus:border-blue-400 focus:outline-none disabled:hover:border-transparent ${className}`,
  };
  return multiline ? (
    <textarea {...shared} rows={Math.min(12, Math.max(2, draft.split('\n').length))} />
  ) : (
    <input
      {...shared}
      autoFocus={selectOnMount}
      onFocus={(e) => selectOnMount && e.currentTarget.select()}
      onKeyDown={(e) => {
        if (e.key === 'Enter' && !e.nativeEvent.isComposing) e.currentTarget.blur();
      }}
    />
  );
}
