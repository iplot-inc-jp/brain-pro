'use client';

/** 会議で話したことの全文（文字起こし）。読む・探す・入れる・直す。長いので、開いたときに読み込む。 */

import { memo, useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, ChevronUp, ClipboardPaste, Loader2, Pencil, Save, Search } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { FileDropZone } from '@/components/ui/file-drop-zone';
import { getMeetingOccurrence, updateMeetingOccurrence } from '@/lib/meeting-occurrences';
import { TRANSCRIPT_FILES, hitLines, readTranscriptFile, searchForm, transcriptLines, type TranscriptLine } from '@/lib/transcript';
import { cn } from '@/lib/utils';

const messageOf = (e: unknown, fallback: string) => (e instanceof Error && e.message ? e.message : fallback);

/** 探している言葉に色を付ける。全角・半角で長さが変わる行は、色を付けずにそのまま出す。 */
function Marked({ text, query }: { text: string; query: string }) {
  const wanted = searchForm(query).trim();
  const plain = searchForm(text);
  if (!wanted || plain.length !== text.length) return <>{text}</>;
  const parts: React.ReactNode[] = [];
  let from = 0;
  for (let at = plain.indexOf(wanted); at >= 0; at = plain.indexOf(wanted, from)) {
    parts.push(text.slice(from, at), <mark key={at} className="rounded bg-amber-200 text-inherit">{text.slice(at, at + wanted.length)}</mark>);
    from = at + wanted.length;
  }
  return <>{parts}{text.slice(from)}</>;
}

const Lines = memo(function Lines({ lines, query, current }: { lines: TranscriptLine[]; query: string; current: number | undefined }) {
  const here = useRef<HTMLLIElement>(null);
  useEffect(() => {
    if (current !== undefined) here.current?.scrollIntoView({ block: 'center' });
  }, [current]);
  return (
    <ol className="space-y-1.5 text-sm leading-relaxed text-gray-800">
      {lines.map((line, i) => (
        <li
          key={i}
          ref={i === current ? here : undefined}
          className={cn('flex gap-3 rounded px-1', line.heading && 'pt-3 font-semibold text-gray-900', i === current && 'bg-amber-50')}
        >
          {line.time && <span className="w-16 shrink-0 pt-0.5 text-right text-xs tabular-nums text-gray-500">{line.time}</span>}
          <div className="min-w-0 flex-1 break-words">
            {line.speaker && <span className="mr-2 font-medium text-blue-800">{line.speaker}</span>}
            <span><Marked text={line.text} query={query} /></span>
          </div>
        </li>
      ))}
    </ol>
  );
});

export function MeetingTranscript({
  occurrenceId,
  hasTranscript,
  canEdit,
  boxed,
  onSaved,
  onDraft,
}: {
  /** null = まだ作っていない会議 */
  occurrenceId: string | null;
  hasTranscript: boolean;
  canEdit: boolean;
  /** 高さを決めて、中だけを動かす（入力の画面の中に置くとき） */
  boxed?: boolean;
  onSaved?: (hasTranscript: boolean) => void;
  /** 渡すと、保存は画面の側に任せる。書いている全文を知らせる（null = 直していない） */
  onDraft?: (text: string | null) => void;
}) {
  const [text, setText] = useState<string | null>(hasTranscript ? null : '');
  const [draft, setDraft] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [step, setStep] = useState(0);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!occurrenceId) return;
    setError(null);
    try {
      setText((await getMeetingOccurrence(occurrenceId)).transcript ?? '');
    } catch (e) {
      setError(messageOf(e, '全文を読み込めませんでした'));
    }
  }, [occurrenceId]);
  useEffect(() => {
    if (hasTranscript) void load();
  }, [hasTranscript, load]);

  const lines = useMemo(() => transcriptLines(text ?? ''), [text]);
  const wanted = useDeferredValue(query);
  const hits = useMemo(() => hitLines(lines, wanted), [lines, wanted]);
  const at = hits.length ? ((step % hits.length) + hits.length) % hits.length : 0;

  const write = (next: string | null) => {
    setDraft(next);
    onDraft?.(next);
  };
  const pick = async ([file]: File[]) => {
    setError(null);
    try {
      write(await readTranscriptFile(file));
    } catch (e) {
      setError(messageOf(e, 'ファイルを読み込めませんでした'));
    }
  };
  const save = async () => {
    if (!occurrenceId || draft === null) return;
    setSaving(true);
    setError(null);
    try {
      const { hasTranscript: has } = await updateMeetingOccurrence(occurrenceId, { transcript: draft });
      setText(draft);
      setDraft(null);
      onSaved?.(has);
    } catch (e) {
      setError(messageOf(e, '全文を保存できませんでした'));
    } finally {
      setSaving(false);
    }
  };

  const problem = error && <p role="alert" className="text-sm text-rose-700">{error}</p>;

  if (draft !== null) {
    return (
      <div className="space-y-2">
        <textarea
          aria-label="全文"
          value={draft}
          onChange={(e) => write(e.target.value)}
          placeholder="文字起こしや発言の全文を貼り付けます"
          className={cn('w-full resize-y rounded-md border border-gray-300 p-3 text-sm leading-relaxed focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500', boxed ? 'h-72' : 'h-[60vh]')}
        />
        {problem}
        <div className="flex flex-wrap items-center gap-2">
          {!onDraft && (
            <Button type="button" size="sm" onClick={save} disabled={saving}>
              {saving ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <Save className="mr-1.5 h-4 w-4" />}
              保存
            </Button>
          )}
          <Button type="button" size="sm" variant="outline" onClick={() => write(null)} disabled={saving}>キャンセル</Button>
          <span className="text-xs text-gray-600">
            {draft.length.toLocaleString()}文字{onDraft && '。画面の「保存」を押すと登録されます'}
          </span>
        </div>
      </div>
    );
  }

  if (text === null) {
    return error ? (
      <div className="space-y-2">
        {problem}
        <Button type="button" size="sm" variant="outline" onClick={load}>再読み込み</Button>
      </div>
    ) : (
      <p role="status" className="flex items-center gap-2 text-sm text-gray-600">
        <Loader2 className="h-4 w-4 animate-spin" />全文を読み込んでいます…
      </p>
    );
  }

  if (!text.trim()) {
    return (
      <div className="space-y-2">
        <p className="text-sm text-gray-600">全文は未登録です。</p>
        {canEdit && (
          <div className="flex flex-col gap-2 sm:flex-row sm:items-stretch">
            <FileDropZone inputLabel="全文のファイルを選択" accept={TRANSCRIPT_FILES} multiple={false} onFiles={pick} className="flex-1 py-3">
              文字起こしのファイル（txt・md・vtt・srt）をドラッグ＆ドロップ、またはクリックして選択
            </FileDropZone>
            <Button type="button" variant="outline" onClick={() => write('')} className="h-auto min-h-10 bg-white">
              <ClipboardPaste className="mr-1.5 h-4 w-4" />
              貼り付けて登録
            </Button>
          </div>
        )}
        {problem}
      </div>
    );
  }

  return (
    <div className={cn(boxed && 'flex h-96 flex-col overflow-hidden rounded-md border border-gray-200')}>
      <div className={cn('z-10 flex flex-wrap items-center gap-2 border-b border-gray-200 bg-white py-2', boxed ? 'px-2' : 'sticky top-0')}>
        <div className="relative min-w-40 flex-1">
          <Search className="pointer-events-none absolute left-2 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-500" aria-hidden="true" />
          <input
            type="search"
            aria-label="全文検索"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setStep(0);
            }}
            onKeyDown={(e) => {
              if (e.key !== 'Enter' || e.nativeEvent.isComposing) return;
              e.preventDefault();
              setStep((n) => n + (e.shiftKey ? -1 : 1));
            }}
            placeholder="全文検索"
            className="h-9 w-full rounded-md border border-gray-300 pl-8 pr-2 text-sm focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
          />
        </div>
        {query.trim() ? (
          <div className="flex items-center gap-1 text-xs tabular-nums text-gray-700">
            <span role="status">{hits.length ? `${at + 1} / ${hits.length}` : '見つかりません'}</span>
            <button type="button" aria-label="前" title="前" disabled={!hits.length} onClick={() => setStep((n) => n - 1)} className="rounded p-1.5 hover:bg-gray-100 disabled:text-gray-300">
              <ChevronUp className="h-4 w-4" />
            </button>
            <button type="button" aria-label="次" title="次" disabled={!hits.length} onClick={() => setStep((n) => n + 1)} className="rounded p-1.5 hover:bg-gray-100 disabled:text-gray-300">
              <ChevronDown className="h-4 w-4" />
            </button>
          </div>
        ) : (
          <span className="text-xs text-gray-600">{lines.length.toLocaleString()}行・{text.length.toLocaleString()}文字</span>
        )}
        {canEdit && (
          <button type="button" onClick={() => write(text)} className="inline-flex items-center gap-1 rounded-md px-2 py-1.5 text-sm text-blue-700 hover:bg-blue-50">
            <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
            全文を編集
          </button>
        )}
      </div>
      <div className={cn('py-3', boxed && 'min-h-0 flex-1 overflow-y-auto px-2')}>
        <Lines lines={lines} query={wanted} current={hits[at]} />
      </div>
    </div>
  );
}
