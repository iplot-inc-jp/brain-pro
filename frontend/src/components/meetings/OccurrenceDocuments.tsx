'use client';

/** 1回の会議（実会議）の中に出す、その回の資料。ここからファイルも足せる。 */

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { FileText } from 'lucide-react';
import { useReadOnly } from '@/components/read-only-context';
import { FileDropZone } from '@/components/ui/file-drop-zone';
import { meetingDocumentApi, uploadMeetingFiles, type MeetingDocument, type UploadOutcome } from '@/lib/meeting-documents';

export function OccurrenceDocuments({
  projectId,
  occurrenceId,
  meetingId,
}: {
  projectId: string;
  occurrenceId: string;
  /** 会議帯。資料は会議帯ごとに置くので、単発の会議では足せない。 */
  meetingId: string | null;
}) {
  const { canEdit } = useReadOnly();
  const [documents, setDocuments] = useState<MeetingDocument[]>([]);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<UploadOutcome['failed']>([]);

  const load = useCallback(async () => {
    if (!meetingId) return setDocuments([]);
    const list = await meetingDocumentApi.list(projectId, meetingId).catch(() => []);
    setDocuments(list.filter((d) => d.occurrenceId === occurrenceId));
  }, [projectId, meetingId, occurrenceId]);
  useEffect(() => {
    void load();
  }, [load]);

  const add = async (files: File[]) => {
    if (!meetingId || busy) return;
    setBusy(true);
    setFailed([]);
    const outcome = await uploadMeetingFiles(projectId, { meetingId, occurrenceId }, files);
    setFailed(outcome.failed);
    await load();
    setBusy(false);
    window.dispatchEvent(new Event('meeting-docs-changed'));
  };

  return (
    <div className="space-y-1.5">
      <p className="text-xs font-medium text-gray-600">この回の資料</p>
      {documents.length > 0 && (
        <ul className="space-y-1">
          {documents.map((d) => (
            <li key={d.id}>
              <Link
                href={`/dashboard/projects/${projectId}/meeting-documents?doc=${d.id}`}
                className="inline-flex max-w-full items-center gap-1.5 text-sm text-blue-700 hover:underline"
              >
                <FileText className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span className="truncate">{d.title || d.file?.filename || '無題'}</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
      {!meetingId ? (
        <p className="text-xs text-gray-500">会議帯を選択して保存すると、資料を登録できます。</p>
      ) : canEdit ? (
        <FileDropZone inputLabel="この回の資料を選択" onFiles={(files) => void add(files)} busy={busy} className="py-3" />
      ) : (
        documents.length === 0 && <p className="text-xs text-gray-500">まだありません。</p>
      )}
      {failed.map((f) => (
        <p key={f.filename} role="alert" className="break-all text-xs text-red-700">{`${f.filename} を登録できませんでした（${f.reason}）`}</p>
      ))}
    </div>
  );
}
