'use client';

/** 会議の資料を足す。ファイル・Google（新規・URL）・メモを、同じ所から選んだ会議へ入れる。 */

import { useState } from 'react';
import { Loader2, Upload } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { SEGMENTED, segmentClass } from '@/components/ui/canvas-page';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { splitLines } from '@/components/ui/edit-panel';
import { FileDropZone } from '@/components/ui/file-drop-zone';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { PickField } from '@/components/ui/pick-field';
import { Textarea } from '@/components/ui/textarea';
import { isGoogleEnabled } from '@/components/auth/GoogleSignInButton';
import { GoogleDocForm } from '@/components/google/GoogleDocForm';
import { GoogleShareGuide } from '@/components/google/GoogleShareGuide';
import { isGoogleUrl } from '@/lib/google-share';
import { meetingDocumentApi, uploadMeetingFiles, type MeetingDocument, type UploadOutcome } from '@/lib/meeting-documents';
import type { MeetingOccurrence } from '@/lib/meeting-occurrences';
import { occurrenceLabel } from '@/lib/meeting-tree';
import { namedOptions, occurrenceOptions } from '@/lib/pick-options';
import type { Meeting } from '@/lib/stakeholders';

type Source = 'FILE' | 'GOOGLE_NEW' | 'GOOGLE_DOC' | 'INTERNAL';
const SOURCES: { key: Source; label: string }[] = [
  { key: 'FILE', label: 'ファイル' },
  ...(isGoogleEnabled ? [{ key: 'GOOGLE_NEW' as const, label: 'Googleで新規作成' }] : []),
  { key: 'GOOGLE_DOC', label: 'GoogleのURL' },
  { key: 'INTERNAL', label: 'メモを作成' },
];

export function AddMeetingDocumentsDialog({
  projectId,
  meetings,
  occurrences,
  initial,
  onAdded,
  onClose,
}: {
  projectId: string;
  meetings: Meeting[];
  occurrences: MeetingOccurrence[];
  /** はじめに選んでおくもの。 */
  initial?: { meetingId?: string; occurrenceId?: string; source?: Source };
  onAdded: (documents: MeetingDocument[]) => void;
  onClose: () => void;
}) {
  const [meetingId, setMeetingId] = useState(initial?.meetingId ?? meetings[0]?.id ?? '');
  const [occurrenceId, setOccurrenceId] = useState(initial?.occurrenceId ?? '');
  const [source, setSource] = useState<Source>(initial?.source ?? 'FILE');
  const [urls, setUrls] = useState('');
  const [title, setTitle] = useState('');
  /** 入れている途中の「何件目か」。null = 何もしていない。 */
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [failed, setFailed] = useState<UploadOutcome['failed']>([]);

  const choices = occurrences.filter((o) => o.meetingId === meetingId);
  const links = splitLines(urls);
  const badLinks = links.filter((url) => !isGoogleUrl(url));
  const target = { meetingId, occurrenceId: occurrenceId || null };
  const busy = progress !== null;

  const finish = (outcome: UploadOutcome) => {
    setProgress(null);
    if (outcome.created.length > 0) onAdded(outcome.created);
    if (outcome.failed.length > 0) setFailed(outcome.failed);
    else onClose();
  };

  const addFiles = async (files: File[]) => {
    if (busy || !meetingId) return;
    setFailed([]);
    setProgress({ done: 0, total: files.length });
    finish(await uploadMeetingFiles(projectId, target, files, (done) => setProgress({ done, total: files.length })));
  };

  const addRecords = async (records: { name: string; body: { kind: 'GOOGLE_DOC' | 'INTERNAL'; title?: string; googleDocUrl?: string } }[]) => {
    if (busy || !meetingId) return;
    setFailed([]);
    const outcome: UploadOutcome = { created: [], failed: [] };
    for (let i = 0; i < records.length; i += 1) {
      setProgress({ done: i, total: records.length });
      try {
        outcome.created.push(
          await meetingDocumentApi.create(projectId, {
            meetingId,
            ...(occurrenceId ? { occurrenceId } : {}),
            ...records[i].body,
          }),
        );
      } catch (err) {
        outcome.failed.push({ filename: records[i].name, reason: err instanceof Error ? err.message : '登録できませんでした' });
      }
    }
    finish(outcome);
  };

  return (
    <Dialog open onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>資料を追加</DialogTitle>
          <DialogDescription className="sr-only">会議と開催回を選択して、資料を登録します。</DialogDescription>
        </DialogHeader>
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-1">
            <Label htmlFor="add-doc-meeting">会議</Label>
            <PickField
              id="add-doc-meeting"
              label="会議"
              options={namedOptions(meetings)}
              value={meetingId}
              onChange={(id) => {
                setMeetingId(id);
                setOccurrenceId('');
              }}
              disabled={busy}
            />
          </div>
          <div className="space-y-1">
            <Label htmlFor="add-doc-occurrence">開催回（任意）</Label>
            <PickField
              id="add-doc-occurrence"
              label="開催回"
              options={occurrenceOptions(choices)}
              value={occurrenceId}
              onChange={setOccurrenceId}
              emptyLabel={choices.length === 0 ? '開催回の記録はありません' : '選択なし'}
              disabled={busy || choices.length === 0}
            />
          </div>
        </div>

        <div role="group" aria-label="資料の種類" className={`${SEGMENTED} max-w-full flex-wrap justify-self-start`}>
          {SOURCES.map(({ key, label }) => (
            <button
              key={key}
              type="button"
              aria-pressed={source === key}
              disabled={busy}
              onClick={() => setSource(key)}
              className={segmentClass(source === key)}
            >
              {label}
            </button>
          ))}
        </div>

        {source === 'FILE' && (
          <div className="space-y-2">
            <FileDropZone inputLabel="ファイルを選択" onFiles={(files) => void addFiles(files)} disabled={busy} className="py-10 text-sm">
              <span className="inline-flex items-center gap-1.5 text-gray-700">
                <Upload className="h-4 w-4" />
                ファイルをドラッグ＆ドロップ、またはクリックして選択
              </span>
              <span className="text-xs text-gray-500">PDF・PowerPoint・Excel・Word・画像など。複数選択できます</span>
            </FileDropZone>
            <p className="text-xs text-gray-500">登録したファイルは、URLを知っている人ならログインなしで開けます。</p>
          </div>
        )}

        {source === 'GOOGLE_NEW' && (
          <GoogleDocForm
            // 会議を選び直したら、名前と中身もその会議のものにする
            key={`${meetingId}/${occurrenceId}`}
            occurrence={choices.find((o) => o.id === occurrenceId) ?? null}
            meetingName={meetings.find((m) => m.id === meetingId)?.name ?? ''}
            disabled={busy || !meetingId}
            onCreated={({ title: name, url }) =>
              addRecords([{ name: url, body: { kind: 'GOOGLE_DOC', title: name, googleDocUrl: url } }])
            }
          />
        )}

        {source === 'GOOGLE_DOC' && (
          <form
            className="space-y-2"
            onSubmit={(e) => {
              e.preventDefault();
              if (badLinks.length === 0 && links.length > 0) {
                void addRecords(links.map((url) => ({ name: url, body: { kind: 'GOOGLE_DOC' as const, googleDocUrl: url } })));
              }
            }}
          >
            <GoogleShareGuide projectId={projectId} />
            <Label htmlFor="add-doc-urls">GoogleのURL（1行に1つ）</Label>
            <Textarea
              id="add-doc-urls"
              rows={4}
              value={urls}
              onChange={(e) => setUrls(e.target.value)}
              placeholder={'https://docs.google.com/presentation/d/…\nhttps://drive.google.com/file/d/…'}
              className="bg-white text-sm"
            />
            {badLinks.length > 0 && (
              <p className="break-all text-xs text-red-700">GoogleのURLではない行があります: {badLinks[0]}</p>
            )}
            <div className="flex justify-end">
              <Button type="submit" disabled={busy || links.length === 0 || badLinks.length > 0}>
                {links.length > 0 ? `${links.length}件を追加` : '追加'}
              </Button>
            </div>
          </form>
        )}

        {source === 'INTERNAL' && (
          <form
            className="space-y-2"
            onSubmit={(e) => {
              e.preventDefault();
              const name = title.trim() || '無題のメモ';
              void addRecords([{ name, body: { kind: 'INTERNAL', title: name } }]);
            }}
          >
            <Label htmlFor="add-doc-title">メモの名前</Label>
            <Input id="add-doc-title" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="例: 議事メモ" className="bg-white" />
            <p className="text-xs text-gray-500">複数人で同時に編集できます。</p>
            <div className="flex justify-end">
              <Button type="submit" disabled={busy}>
                作成して開く
              </Button>
            </div>
          </form>
        )}

        {progress && (
          <p role="status" className="flex items-center gap-1.5 text-sm text-gray-700">
            <Loader2 className="h-4 w-4 animate-spin text-blue-600" />
            {progress.total}件中 {progress.done + 1}件目を登録しています
          </p>
        )}
        {failed.length > 0 && (
          <div role="alert" className="space-y-1 rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-800">
            <p>次の資料は登録できませんでした。</p>
            <ul className="list-disc space-y-0.5 pl-5">
              {failed.map((f) => (
                <li key={f.filename} className="break-all">{`${f.filename}（${f.reason}）`}</li>
              ))}
            </ul>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
