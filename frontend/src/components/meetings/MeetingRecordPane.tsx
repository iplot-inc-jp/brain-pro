'use client';

/** 開いた会議1回分。議事録を読み、その回の資料を足す。直すのは実会議の画面。 */

import { useState } from 'react';
import Link from 'next/link';
import { FilePlus2, FileText, Pencil } from 'lucide-react';
import { isGoogleEnabled } from '@/components/auth/GoogleSignInButton';
import { Button } from '@/components/ui/button';
import { FileDropZone } from '@/components/ui/file-drop-zone';
import type { MeetingDocument } from '@/lib/meeting-documents';
import { boldParts, noteBlocks, noteSections } from '@/lib/meeting-notes';
import type { MeetingOccurrence } from '@/lib/meeting-occurrences';
import { occurrenceLabel } from '@/lib/meeting-tree';
import { cn } from '@/lib/utils';
import { MeetingTranscript } from './MeetingTranscript';

const Inline = ({ text }: { text: string }) => (
  <>{boldParts(text).map((part, i) => (i % 2 ? <strong key={i}>{part}</strong> : part))}</>
);

function Note({ note }: { note: string }) {
  return (
    <div className="space-y-2 text-sm leading-relaxed text-gray-800">
      {noteBlocks(note).map((block, i) =>
        block.type === 'list' ? (
          <ul key={i} className="list-disc space-y-1 pl-5">
            {block.items.map((item, n) => (
              <li key={n}>
                <Inline text={item} />
              </li>
            ))}
          </ul>
        ) : block.type === 'heading' ? (
          <h4 key={i} className="pt-1 font-semibold text-gray-900">
            <Inline text={block.text} />
          </h4>
        ) : (
          <p key={i}>
            <Inline text={block.text} />
          </p>
        ),
      )}
    </div>
  );
}

export function MeetingRecordPane({
  projectId,
  occurrence,
  documents,
  canEdit,
  uploading,
  onOpenDocument,
  onFiles,
  onCreateGoogleDoc,
  onTranscriptSaved,
}: {
  projectId: string;
  occurrence: MeetingOccurrence;
  documents: MeetingDocument[];
  canEdit: boolean;
  uploading: boolean;
  onOpenDocument: (id: string) => void;
  onFiles: (files: File[]) => void;
  onCreateGoogleDoc: () => void;
  onTranscriptSaved?: (hasTranscript: boolean) => void;
}) {
  const sections = noteSections(occurrence);
  const [showing, setShowing] = useState<'notes' | 'full'>(sections.length === 0 && occurrence.hasTranscript ? 'full' : 'notes');
  // 資料は会議体ごとに置くので、単発の会議には足せない
  const canAdd = canEdit && !!occurrence.meetingId;
  return (
    <section aria-label={occurrenceLabel(occurrence)} className="h-full overflow-y-auto">
      <div className="mx-auto max-w-3xl space-y-6 px-4 py-5 sm:px-6">
        <div className="space-y-1">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <h2 className="min-w-0 text-lg font-semibold text-gray-900">{occurrence.title || '（無題）'}</h2>
            <Link
              href={`/dashboard/projects/${projectId}/meeting-occurrences?id=${occurrence.id}`}
              className="inline-flex shrink-0 items-center gap-1 rounded-md px-2 py-1 text-sm text-blue-700 hover:bg-blue-50"
            >
              <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
              実会議で{canEdit ? '編集' : '表示'}
            </Link>
          </div>
          <p className="text-sm text-gray-600">
            {occurrence.heldAt ? new Date(occurrence.heldAt).toLocaleDateString('ja-JP', { dateStyle: 'long' }) : '日付なし'}
          </p>
          {occurrence.attendees?.trim() && <p className="text-sm text-gray-600">出席者: {occurrence.attendees}</p>}
        </div>

        <div className="space-y-2">
          <h3 className="text-sm font-semibold text-gray-900">この回の資料</h3>
          {documents.length > 0 && (
            <ul className="space-y-1">
              {documents.map((d) => (
                <li key={d.id}>
                  <button
                    type="button"
                    onClick={() => onOpenDocument(d.id)}
                    className="inline-flex max-w-full items-center gap-1.5 text-left text-sm text-blue-700 hover:underline"
                  >
                    <FileText className="h-4 w-4 shrink-0" aria-hidden="true" />
                    <span className="truncate">{d.title || '無題のドキュメント'}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
          {canAdd ? (
            <div className="flex flex-col gap-2 sm:flex-row sm:items-stretch">
              <FileDropZone inputLabel="この回の資料を選択" onFiles={onFiles} busy={uploading} className="flex-1 py-3" />
              {isGoogleEnabled && (
                <Button type="button" variant="outline" onClick={onCreateGoogleDoc} className="h-auto min-h-10 bg-white">
                  <FilePlus2 className="mr-1.5 h-4 w-4" />
                  Googleドキュメントを作成
                </Button>
              )}
            </div>
          ) : (
            documents.length === 0 && (
              <p className="text-sm text-gray-600">
                {canEdit ? '会議体を選択すると資料を登録できます。実会議の画面で選択してください。' : 'まだありません。'}
              </p>
            )
          )}
        </div>

        <div role="tablist" aria-label="記録の種類" className="flex gap-1 border-b border-gray-200">
          {([['notes', '議事録'], ['full', '全文']] as const).map(([key, label]) => (
            <button
              key={key}
              type="button"
              role="tab"
              aria-selected={showing === key}
              onClick={() => setShowing(key)}
              className={cn(
                '-mb-px border-b-2 px-3 py-2 text-sm font-medium',
                showing === key ? 'border-blue-600 text-blue-700' : 'border-transparent text-gray-600 hover:text-gray-900',
              )}
            >
              {label}
            </button>
          ))}
        </div>

        {showing === 'full' ? (
          <MeetingTranscript occurrenceId={occurrence.id} hasTranscript={!!occurrence.hasTranscript} canEdit={canEdit} onSaved={onTranscriptSaved} />
        ) : sections.length === 0 ? (
          <p className="text-sm text-gray-600">まだ議事録がありません。</p>
        ) : (
          sections.map((s) => (
            <div key={s.title} className="space-y-2">
              <h3 className="border-b border-gray-200 pb-1 text-sm font-semibold text-gray-900">{s.title}</h3>
              <Note note={s.note} />
            </div>
          ))
        )}
      </div>
    </section>
  );
}
