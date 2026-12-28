'use client';

// 議事録の「決定事項」を決定の記録に、「ネクストアクション」をタスクに、1 行ずつ選んで変える。

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { CheckCheck, ListTodo, Loader2 } from 'lucide-react';
import { ErrorNote, Field, RecordModal, inputClass, primaryButton, subtleButton } from '@/components/records/record-modal';
import { cn } from '@/lib/utils';
import { decisionApi } from '@/lib/decisions';
import { localDateString } from '@/lib/local-date';
import { parseAction, splitLines } from '@/lib/meeting-lines';
import { tasksApi } from '@/lib/tasks';

interface LineDraft {
  line: number;
  title: string;
  /** 決めた人 / 担当 */
  who: string;
  dueDate: string;
  selected: boolean;
}

export function MeetingLinesDialog({
  mode,
  projectId,
  meeting,
  text,
  onClose,
}: {
  mode: 'decision' | 'task';
  projectId: string;
  meeting: { id: string; title: string; heldAt: string | null };
  text: string;
  onClose: () => void;
}) {
  const isTask = mode === 'task';
  const day = meeting.heldAt ? localDateString(new Date(meeting.heldAt)) : '';
  const [lines, setLines] = useState<LineDraft[]>(() =>
    splitLines(text).map(({ line, text: t }) => {
      const a = isTask ? parseAction(t, day || localDateString()) : { title: t, assignee: '', dueDate: '' };
      return { line, title: a.title, who: a.assignee, dueDate: a.dueDate, selected: true };
    }),
  );
  // もう作ってある題名。二重に作らないように印を付ける。
  const [done, setDone] = useState<Set<string> | null>(null);
  const [who, setWho] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [made, setMade] = useState(0);

  useEffect(() => {
    let cancelled = false;
    const existing = isTask
      ? tasksApi.list(projectId).then((r) => r.tasks.filter((t) => t.description?.includes(`「${meeting.title}」`)).map((t) => t.title))
      : decisionApi.list(projectId).then((r) => r.filter((d) => d.meetingOccurrenceId === meeting.id).map((d) => d.title));
    existing.then(
      (titles) => { if (!cancelled) setDone(new Set(titles)); },
      () => { if (!cancelled) setDone(new Set()); },
    );
    return () => { cancelled = true; };
  }, [isTask, projectId, meeting.id, meeting.title]);

  const isDone = (l: LineDraft) => !!done?.has(l.title.trim());
  const chosen = useMemo(() => lines.filter((l) => l.selected && l.title.trim() && !done?.has(l.title.trim())), [lines, done]);
  const change = (line: number, patch: Partial<LineDraft>) => setLines((prev) => prev.map((l) => (l.line === line ? { ...l, ...patch } : l)));
  const markDone = (titles: string[]) => {
    setDone((prev) => new Set([...Array.from(prev ?? []), ...titles]));
    setMade((n) => n + titles.length);
  };

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      if (isTask) {
        // 途中で失敗しても、作れたものには印が付くので、もう一度押せば残りだけ作られる。
        for (const l of chosen) {
          await tasksApi.create(projectId, {
            title: l.title.trim(),
            assigneeName: l.who.trim() || null,
            dueDate: l.dueDate || null,
            description: `「${meeting.title}」${day ? `（${day}）` : ''}のネクストアクションから`,
          });
          markDone([l.title.trim()]);
        }
      } else {
        await decisionApi.createMany(
          projectId,
          chosen.map((l) => ({
            title: l.title.trim(),
            decidedBy: who.trim() || null,
            decidedAt: day || null,
            meetingOccurrenceId: meeting.id,
            source: { title: meeting.title, date: day, place: `決定事項 ${l.line}行目` },
            confidence: 'CONFIRMED' as const,
          })),
        );
        markDone(chosen.map((l) => l.title.trim()));
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : '登録できませんでした');
    } finally {
      setBusy(false);
    }
  };

  const target = isTask ? 'タスク' : '決定の記録';
  const Icon = isTask ? ListTodo : CheckCheck;
  return (
    <RecordModal
      onTop
      wide={isTask}
      title={isTask ? 'ネクストアクションをタスクに登録' : '決定事項を決定の記録に登録'}
      icon={<Icon className="h-4 w-4 flex-shrink-0 text-blue-600" />}
      onClose={onClose}
      footer={
        <>
          {made > 0 && (
            <span role="status" className="mr-auto text-sm text-green-700">
              {made} 件を登録しました。
              <Link href={`/dashboard/projects/${projectId}/${isTask ? 'tasks' : 'decisions'}`} className="ml-1 underline">{target}を表示</Link>
            </span>
          )}
          <button type="button" onClick={onClose} className={subtleButton}>閉じる</button>
          {!lines.every(isDone) && (
            <button type="button" onClick={() => void submit()} disabled={busy || !done || chosen.length === 0} className={primaryButton}>
              {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Icon className="h-4 w-4" />}
              {chosen.length} 件を{target}に登録
            </button>
          )}
        </>
      }
    >
      <p className="text-sm text-gray-600">
        {target}に登録する行を選択してください。文はここで編集できます。議事録の文は変わりません。
      </p>
      <ErrorNote>{error}</ErrorNote>
      {!isTask && (
        <div className="max-w-xs">
          <Field label="決定者" hint="選択した行すべてに適用">
            <input value={who} onChange={(e) => setWho(e.target.value)} placeholder="例：山田" className={inputClass} />
          </Field>
        </div>
      )}
      <ul className="divide-y divide-gray-100 rounded-lg border border-gray-200">
        {lines.map((l) => {
          const finished = isDone(l);
          return (
            <li key={l.line} className="flex flex-wrap items-center gap-2 px-3 py-2">
              <input
                type="checkbox"
                checked={finished || l.selected}
                disabled={finished || busy}
                onChange={(e) => change(l.line, { selected: e.target.checked })}
                aria-label={`「${l.title}」を選択`}
              />
              <input value={l.title} disabled={finished || busy} onChange={(e) => change(l.line, { title: e.target.value })} aria-label={`${l.line} 行目の題名`} className={cn(inputClass, 'w-auto min-w-[12rem] flex-1')} />
              {isTask && !finished && (
                <>
                  <input value={l.who} disabled={busy} onChange={(e) => change(l.line, { who: e.target.value })} placeholder="担当" aria-label={`${l.line} 行目の担当`} className={cn(inputClass, 'w-28')} />
                  <input type="date" value={l.dueDate} disabled={busy} onChange={(e) => change(l.line, { dueDate: e.target.value })} aria-label={`${l.line} 行目の期限`} className={cn(inputClass, 'w-40')} />
                </>
              )}
              {finished && <span className="whitespace-nowrap text-xs text-green-700">登録済み</span>}
            </li>
          );
        })}
      </ul>
    </RecordModal>
  );
}
