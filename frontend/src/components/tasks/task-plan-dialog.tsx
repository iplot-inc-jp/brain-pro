'use client';

/** 会議の記録や GAP から作ったタスクの案を、全体の日程・マイルストーンと見比べながら直し、選んだものだけを登録する。 */

import { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { AlertTriangle, CalendarRange, Diamond, ExternalLink, Loader2, Sparkles } from 'lucide-react';
import { KnownItems } from '@/components/known/known-items';
import { ErrorNote, Field, RecordModal, inputClass, primaryButton, subtleButton } from '@/components/records/record-modal';
import { PickField } from '@/components/ui/pick-field';
import { ResizableTable } from '@/components/ui/resizable-table';
import { checkTaskDates, planScale, type MeetingTaskPlan, type MeetingTaskResult } from '@/lib/meeting-tasks';
import { textOptions } from '@/lib/pick-options';
import { listStakeholders } from '@/lib/stakeholders';
import { tasksApi, type TaskInput } from '@/lib/tasks';
import { cn } from '@/lib/utils';

interface Row extends MeetingTaskPlan {
  selected: boolean;
  /** 登録できたもの。taskId に、できたタスクの id が入る */
  saved?: boolean;
}

const short = (day: string) => `${Number(day.slice(5, 7))}/${Number(day.slice(8, 10))}`;
const messageOf = (e: unknown, fallback: string) => (e instanceof Error && e.message ? e.message : fallback);
const CELL = 'block px-2 py-1 md:table-cell md:py-2 md:align-top';

export function TaskPlanDialog({
  projectId,
  title,
  intro,
  words,
  first,
  startError = null,
  suggest,
  toTask,
  review,
  onClose,
}: {
  projectId: string;
  title: string;
  intro: React.ReactNode;
  words: { make: string; remake: string; reading: string; empty: string; cut?: string; evidence: string };
  /** 開いたときに並べておく案 */
  first?: { load: (signal: AbortSignal) => Promise<MeetingTaskResult>; selected: boolean; reading: string; /** AI で作ってあるもの */ asked?: boolean };
  startError?: string | null;
  /** AI で案を作る（登録はしない） */
  suggest: (focus: string, signal: AbortSignal) => Promise<MeetingTaskResult>;
  /** 登録する中身。ここで失敗した案は、登録しない */
  toTask: (plan: MeetingTaskPlan) => TaskInput | Promise<TaskInput>;
  /** 登録したか見送ったかを残すとき */
  review?: () => Promise<void>;
  onClose: () => void;
}) {
  const [focus, setFocus] = useState('');
  const [result, setResult] = useState<MeetingTaskResult | null>(null);
  const [rows, setRows] = useState<Row[]>([]);
  const [reading, setReading] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [made, setMade] = useState(0);
  /** AI で作った案を見せている */
  const [asked, setAsked] = useState(!!first?.asked);
  const [error, setError] = useState(startError);
  const request = useRef<AbortController | null>(null);
  const [waiting, setWaiting] = useState(!!review);

  const read = async (load: (signal: AbortSignal) => Promise<MeetingTaskResult>, selected: boolean, message: string) => {
    const controller = new AbortController();
    request.current = controller;
    setReading(message);
    setError(null);
    let ok = false;
    try {
      const next = await load(controller.signal);
      if (controller.signal.aborted) return false;
      setResult(next);
      setRows(next.tasks.map((task) => ({ ...task, selected: selected && !task.existing?.length })));
      setMade(0);
      ok = true;
    } catch (e) {
      if (controller.signal.aborted) return false;
      setError(messageOf(e, '案を作成できませんでした。'));
    }
    setReading(null);
    return ok;
  };
  const run = async () => {
    if (await read((signal) => suggest(focus, signal), true, words.reading)) setAsked(true);
  };
  useEffect(() => {
    if (first) void read(first.load, first.selected, first.reading);
    return () => request.current?.abort();
    // 開いたときに1回だけ読む
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const finish = async () => {
    await review?.();
    setWaiting(false);
  };
  const pass = async () => {
    setSaving(true);
    try {
      await finish();
      onClose();
    } catch (e) {
      setError(messageOf(e, '見送りにできませんでした。'));
      setSaving(false);
    }
  };

  // 直したら、少し待ってからまとめて見比べる
  const [edits, setEdits] = useState(0);
  const latest = useRef(rows);
  latest.current = rows;
  useEffect(() => {
    if (edits === 0) return;
    let live = true;
    const timer = setTimeout(() => {
      const before = latest.current;
      checkTaskDates(
        projectId,
        before.map((row) =>
          !row.selected || row.saved
            ? {}
            : {
                ...(row.taskId && { taskId: row.taskId }),
                title: row.title,
                ...(row.startDate && { startDate: row.startDate }),
                ...(row.dueDate && { dueDate: row.dueDate }),
                ...(row.assigneeName && { assigneeName: row.assigneeName }),
                ...(row.milestone && { milestone: row.milestone }),
                predecessorIds: row.predecessors.flatMap((p) => p.taskId ?? (p.index !== null && before[p.index].saved ? before[p.index].taskId! : [])),
                predecessorIndexes: row.predecessors.flatMap((p) => (p.index !== null && !before[p.index].saved ? p.index : [])),
              },
        ),
      ).then(
        ({ warnings }) => live && setRows((now) => now.map((row, i) => ({ ...row, warnings: warnings[i] ?? [] }))),
        () => undefined, // 見比べられなくても、登録はできる
      );
    }, 500);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [edits, projectId]);
  const change = (index: number, patch: Partial<Row>) => {
    setRows((now) => now.map((row, i) => (i === index ? { ...row, ...patch } : row)));
    setEdits((n) => n + 1);
  };

  const chosen = rows.filter((row) => row.selected && !row.saved && row.title.trim());
  const register = async () => {
    setSaving(true);
    setError(null);
    const now = [...rows];
    let failure: string | null = null;
    let unlinked = 0;
    for (const [i, row] of Array.from(now.entries())) {
      if (!chosen.includes(row)) continue;
      try {
        const input = await toTask(row);
        const id = row.taskId ?? (await tasksApi.create(projectId, input)).id;
        if (row.taskId) await tasksApi.update(id, input);
        now[i] = { ...row, taskId: id, saved: true, warnings: [] };
        for (const p of row.predecessors) {
          const before = p.taskId ?? (p.index !== null && now[p.index].saved ? now[p.index].taskId : null);
          if (before) await tasksApi.addDep(id, before).catch(() => unlinked++);
        }
      } catch (e) {
        failure = messageOf(e, '登録できませんでした。');
      }
    }
    setRows(now);
    setMade(now.filter((row) => row.saved).length);
    const left = now.filter((row) => row.selected && !row.saved && row.title.trim()).length;
    setError(
      failure
        ? `${left}件を登録できませんでした。${failure}`
        : unlinked > 0
          ? `登録しましたが、前後関係を${unlinked}件設定できませんでした。ガントで設定してください。`
          : null,
    );
    // 印を付けられなくても、登録は済んでいる。登録したものは次に開いたときに候補から外れる
    if (waiting && !failure) await finish().catch(() => undefined);
    setSaving(false);
  };

  const people = async () => {
    const [stakeholders, { tasks }] = await Promise.all([listStakeholders(projectId).catch(() => []), tasksApi.list(projectId)]);
    return textOptions([...stakeholders.map((s) => s.name), ...tasks.map((t) => t.assigneeName ?? '')]);
  };
  const milestones = useMemo(() => result?.milestones ?? [], [result]);
  const scale = useMemo(() => planScale(rows, milestones), [rows, milestones]);
  const gantt = `/dashboard/projects/${projectId}/tasks/gantt`;

  return (
    <RecordModal
      onTop
      wide
      title={title}
      icon={<CalendarRange className="h-4 w-4 flex-shrink-0 text-blue-600" />}
      onClose={() => !saving && onClose()}
      footer={
        <>
          {made > 0 && (
            <span role="status" className="mr-auto text-sm text-green-700">
              {made}件を登録しました。
              <Link href={gantt} className="ml-1 underline">ガントで表示</Link>
            </span>
          )}
          <button type="button" onClick={onClose} disabled={saving} className={subtleButton}>{made > 0 ? '閉じる' : 'キャンセル'}</button>
          <button type="button" onClick={() => void run()} disabled={!!reading || saving} className={rows.length > 0 ? subtleButton : primaryButton}>
            <Sparkles className="h-4 w-4" />
            {asked ? words.remake : words.make}
          </button>
          {waiting && made === 0 && (
            <button type="button" onClick={() => void pass()} disabled={!!reading || saving} className={subtleButton}>見送り</button>
          )}
          {chosen.length > 0 && (
            <button type="button" onClick={() => void register()} disabled={!!reading || saving} className={primaryButton}>
              {saving && <Loader2 className="h-4 w-4 animate-spin" />}
              {chosen.length}件を登録
            </button>
          )}
        </>
      }
    >
      <p className="text-sm text-gray-600">{intro}</p>
      <ErrorNote>{error}</ErrorNote>

      {reading ? (
        <p aria-live="polite" className="flex items-center gap-2 rounded-md bg-gray-50 px-4 py-8 text-sm text-gray-600">
          <Loader2 className="h-4 w-4 shrink-0 animate-spin" />
          {reading}
        </p>
      ) : (
        <>
          {result?.cut && (
            <p className="rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-900">
              {words.cut}
            </p>
          )}
          {result && rows.length === 0 && (
            <p className="rounded-md bg-gray-50 p-4 text-sm text-gray-600">
              {words.empty}
            </p>
          )}
          {rows.length > 0 && (
            <>
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-gray-600">
                {milestones.length > 0 ? (
                  <>
                    <span>マイルストーン:</span>
                    {milestones.map((m) => (
                      <span key={m.name} className="inline-flex items-center gap-1">
                        <Diamond className="h-3 w-3 fill-amber-500 text-amber-500" aria-hidden="true" />
                        {m.name} {short(m.date)}
                      </span>
                    ))}
                  </>
                ) : (
                  <span>日付のあるマイルストーンがまだありません。ガントで登録すると、それに合わせて日程を決定します。</span>
                )}
                <a href={gantt} target="_blank" rel="noopener noreferrer" className="ml-auto inline-flex items-center gap-1 text-blue-700 hover:underline">
                  全体のガントを開く
                  <ExternalLink className="h-3 w-3" aria-hidden="true" />
                </a>
              </div>
              <ResizableTable tableId="meeting-task-plan" className="block w-full border-collapse text-sm md:table">
                <thead className="hidden bg-gray-50 text-left text-xs text-gray-600 md:table-header-group">
                  <tr>
                    <th className="w-9 px-2 py-2" aria-label="選択" />
                    <th className="px-2 py-2 font-semibold">タスク</th>
                    <th className="w-40 px-2 py-2 font-semibold">担当</th>
                    <th className="w-36 px-2 py-2 font-semibold">開始日</th>
                    <th className="w-36 px-2 py-2 font-semibold">期限</th>
                    <th className="w-44 px-2 py-2 font-semibold">マイルストーン</th>
                  </tr>
                </thead>
                {rows.map((row, i) => (
                  <PlanRow
                    key={i}
                    row={row}
                    disabled={saving || !!row.saved}
                    scale={scale}
                    milestones={milestones}
                    people={people}
                    onChange={(patch) => change(i, patch)}
                    evidence={words.evidence}
                  />
                ))}
              </ResizableTable>
            </>
          )}
          <KnownItems projectId={projectId} items={result?.known} />
          {made === 0 && (
            <Field label="日程の要望" hint="任意">
              <textarea
                value={focus}
                onChange={(e) => setFocus(e.target.value)}
                rows={2}
                maxLength={1000}
                placeholder="例：年内は動けない。お客様の確認には1週間みてほしい"
                className={`${inputClass} resize-y`}
              />
            </Field>
          )}
        </>
      )}
    </RecordModal>
  );
}

function PlanRow({
  row,
  disabled,
  scale,
  milestones,
  people,
  onChange,
  evidence,
}: {
  row: Row;
  disabled: boolean;
  scale: ReturnType<typeof planScale>;
  milestones: MeetingTaskResult['milestones'];
  people: () => Promise<{ value: string; label: string }[]>;
  onChange: (patch: Partial<Row>) => void;
  /** 根拠の見出し */
  evidence: string;
}) {
  const span = scale.span(row.startDate, row.dueDate);
  const off = !row.selected && !row.saved;
  const heading = 'mb-0.5 block text-[11px] text-gray-500 md:hidden';
  const before = row.current && (row.current.startDate || row.current.dueDate);
  return (
    <tbody className={cn('block border-b border-gray-200 py-2 md:table-row-group md:py-0', off && 'opacity-60')}>
      <tr className="grid grid-cols-[2rem_minmax(0,1fr)_minmax(0,1fr)] md:table-row">
        <td className={cn(CELL, 'row-span-3 pt-3')}>
          <input
            type="checkbox"
            checked={row.saved || row.selected}
            disabled={disabled}
            onChange={(e) => onChange({ selected: e.target.checked })}
            aria-label={`「${row.title}」を選択`}
          />
        </td>
        <td className={cn(CELL, 'col-span-2')}>
          <textarea
            rows={1}
            value={row.title}
            // 登録済みのタスクには日程だけを入れる。名前は変えない
            disabled={disabled || !!row.current}
            onChange={(e) => onChange({ title: e.target.value.replace(/\n/g, '') })}
            aria-label="タスク"
            title={row.title}
            className={cn(inputClass, 'block resize-none [field-sizing:content]')}
          />
        </td>
        <td className={cn(CELL, 'col-start-2 row-start-3')}>
          <span className={heading}>担当</span>
          <PickField
            label="担当"
            options={people}
            value={row.assigneeName ?? ''}
            onChange={(v) => onChange({ assigneeName: v || null })}
            emptyLabel="（未定）"
            allowNew
            disabled={disabled}
          />
        </td>
        <td className={cn(CELL, 'col-start-2 row-start-2')}>
          <span className={heading}>開始日</span>
          <input type="date" aria-label="開始日" value={row.startDate ?? ''} disabled={disabled} onChange={(e) => onChange({ startDate: e.target.value || null })} className={inputClass} />
        </td>
        <td className={cn(CELL, 'col-start-3 row-start-2')}>
          <span className={heading}>期限</span>
          <input type="date" aria-label="期限" value={row.dueDate ?? ''} disabled={disabled} onChange={(e) => onChange({ dueDate: e.target.value || null })} className={inputClass} />
        </td>
        <td className={cn(CELL, 'col-start-3 row-start-3')}>
          <span className={heading}>マイルストーン</span>
          <PickField
            label="マイルストーン"
            options={milestones.map((m) => ({ value: m.name, label: m.name, sub: short(m.date) }))}
            value={row.milestone ?? ''}
            onChange={(v) => onChange({ milestone: v || null })}
            emptyLabel="（なし）"
            disabled={disabled}
          />
        </td>
      </tr>
      <tr className="block md:table-row">
        <td className="hidden md:table-cell" />
        <td colSpan={5} className="block space-y-1.5 px-2 pb-2 pl-10 md:table-cell md:pl-2">
          {/* 全体の中での位置。縦の線がマイルストーン */}
          <div className="relative h-2.5 rounded bg-gray-100" aria-hidden="true">
            {span && (
              <span
                className={cn('absolute inset-y-0 min-w-1 rounded', row.warnings.length > 0 ? 'bg-amber-500' : 'bg-blue-500')}
                style={{ left: `${span.left}%`, width: `${span.width}%` }}
              />
            )}
            {scale.milestones.map((m) => (
              <span key={m.name} title={`${m.name} ${short(m.date)}`} className="absolute -inset-y-0.5 w-0.5 bg-amber-600" style={{ left: `${m.left}%` }} />
            ))}
          </div>
          {row.saved && <p className="text-xs font-medium text-green-700">登録しました</p>}
          {row.current && !row.saved && (
            <p className="text-xs text-gray-600">
              <span className="mr-1.5 rounded bg-blue-50 px-1.5 py-0.5 font-medium text-blue-800">登録済みのタスク</span>
              {before
                ? `現在の日程 ${row.current.startDate ? short(row.current.startDate) : ''}〜${row.current.dueDate ? short(row.current.dueDate) : ''} を、上の日付に変更します。`
                : '日程が未設定のため、日付だけを設定します。'}
            </p>
          )}
          {!!row.existing?.length && (
            <p className="text-xs text-gray-600">
              <span className="mr-1.5 rounded bg-blue-50 px-1.5 py-0.5 font-medium text-blue-800">登録済みのタスク {row.existing.length}件</span>
              {row.existing.join('、')}
            </p>
          )}
          {row.warnings.map((warning) => (
            <p key={warning} className="flex items-start gap-1 text-xs text-amber-800">
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              {warning}
            </p>
          ))}
          {row.reason && <p className="text-xs text-gray-700">{row.reason}</p>}
          {row.predecessors.length > 0 && (
            <p className="text-xs text-gray-600">先行タスク: {row.predecessors.map((p) => p.title).join('、')}</p>
          )}
          {row.evidence.length > 0 && (
            <details className="text-xs text-gray-600">
              <summary className="cursor-pointer select-none text-gray-500 hover:text-gray-700">{evidence}（{row.evidence.length}件）</summary>
              <ul className="mt-1 space-y-0.5">
                {row.evidence.map((e, i) => (
                  <li key={i}>
                    <span className="mr-1.5 rounded bg-gray-100 px-1.5 py-0.5">{e.label}</span>
                    {e.text}
                  </li>
                ))}
              </ul>
            </details>
          )}
        </td>
      </tr>
    </tbody>
  );
}
