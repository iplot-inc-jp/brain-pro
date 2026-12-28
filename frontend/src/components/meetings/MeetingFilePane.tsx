'use client';

/** アップロードした資料の表示。PDF・PowerPoint・Word・Excel・画像・動画・文字はその場で、ほかの形式はダウンロードして開く。 */

import { useCallback } from 'react';
import { Download, ExternalLink, FileText } from 'lucide-react';
import { OfficeViewer } from '@/components/office/office-viewer';
import type { MeetingDocument, MeetingDocumentFile } from '@/lib/meeting-documents';
import { loadOffice } from '@/lib/office/load-office';
import { isOldOffice, officeKind } from '@/lib/office/office-kind';
import { FileFrame, FileImage, FileLink, FileVideo } from '@/components/ui/protected-file';

const API_URL = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:5021';

type Preview = 'frame' | 'image' | 'video' | 'office' | 'none';

const EXTENSIONS: Record<string, Preview> = {
  pdf: 'frame',
  txt: 'frame',
  png: 'image',
  jpg: 'image',
  jpeg: 'image',
  gif: 'image',
  webp: 'image',
  mp4: 'video',
  webm: 'video',
  mov: 'video',
};

export function previewKind(filename: string, mimeType: string): Preview {
  const known = EXTENSIONS[filename.split('.').pop()?.toLowerCase() ?? ''];
  if (known) return known;
  if (officeKind(filename, mimeType)) return 'office';
  if (mimeType === 'application/pdf') return 'frame';
  // svg は中にスクリプトを書けるので、その場では開かない
  if (mimeType.startsWith('image/') && !mimeType.includes('svg')) return 'image';
  return 'none';
}

export function formatSize(bytes: number | null): string | null {
  if (!bytes) return null;
  if (bytes < 1024) return `${bytes}B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)}KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)}MB`;
}

const LINK = 'inline-flex h-8 items-center gap-1 rounded-md border border-gray-200 bg-white px-2.5 text-xs font-medium text-gray-700 hover:bg-gray-50';

export function MeetingFilePane({ doc }: { doc: MeetingDocument }) {
  const { file } = doc;
  if (!file) return <p className="p-6 text-sm text-gray-600">ファイルが見つかりません。削除された可能性があります。</p>;
  const preview = previewKind(file.filename, file.mimeType);
  const title = doc.title || file.filename;
  const url = file.url.startsWith('/') ? `${API_URL}${file.url}` : file.url;
  return (
    <div className="flex h-full flex-col">
      <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-gray-200 px-3 py-1.5 text-xs text-gray-600">
        <span className="min-w-0 truncate" title={file.filename}>
          {file.filename}
        </span>
        <span className="shrink-0 text-gray-500">{formatSize(file.size)}</span>
        <span className="ml-auto flex gap-1.5">
          {preview !== 'none' && preview !== 'office' && (
            <FileLink href={url} target="_blank" rel="noopener noreferrer" className={LINK}>
              <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
              別の画面で開く
            </FileLink>
          )}
          <FileLink href={`${url}?download=1`} className={LINK}>
            <Download className="h-3.5 w-3.5" aria-hidden="true" />
            ダウンロード
          </FileLink>
        </span>
      </div>
      <div className="min-h-0 flex-1 overflow-auto bg-gray-100">
        {preview === 'office' ? (
          <OfficeFilePane file={file} url={url} title={title} />
        ) : preview === 'frame' ? (
          <FileFrame src={url} title={`${title}の表示`} className="h-full w-full border-0 bg-white" />
        ) : preview === 'image' ? (
          <FileImage src={url} alt={title} className="mx-auto max-w-full p-4" />
        ) : preview === 'video' ? (
          <FileVideo src={url} controls className="mx-auto h-full max-w-full" />
        ) : (
          <div className="flex h-full flex-col items-center justify-center gap-2 p-6 text-center text-sm text-gray-600">
            <FileText className="h-8 w-8 text-gray-400" aria-hidden="true" />
            {isOldOffice(file.filename) ? (
              <p>旧形式の資料です。新形式（.pptx / .docx / .xlsx）で保存し直して登録すると、ここに表示できます。</p>
            ) : (
              <>
                <p>この形式は画面に表示できません。ダウンロードして開いてください。</p>
                <p className="text-xs">PDFに変換して登録すると、ここに表示できます。</p>
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

function OfficeFilePane({ file, url, title }: { file: MeetingDocumentFile; url: string; title: string }) {
  const load = useCallback(() => loadOffice(url, officeKind(file.filename, file.mimeType)!), [url, file.filename, file.mimeType]);
  return <OfficeViewer title={title} load={load} />;
}
