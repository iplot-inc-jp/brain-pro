'use client';

import { useCallback, useEffect, useState } from 'react';
import { FileText, Trash2 } from 'lucide-react';
import { FileDropZone } from '@/components/ui/file-drop-zone';
import { flowAttachmentApi, type FlowAttachment } from '@/lib/flow-attachments';
import { FileImage, FileLink } from '@/components/ui/protected-file';

/** この業務フローに付けた、写真・スクショ・PDF */
export function FlowFiles({ flowId, version, canEdit }: { flowId: string; version: number; canEdit: boolean }) {
  const [files, setFiles] = useState<FlowAttachment[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const reload = useCallback(
    () => flowAttachmentApi.list(flowId).then(setFiles, (e: Error) => setError(e.message)),
    [flowId],
  );
  useEffect(() => void reload(), [reload, version]);

  const upload = async (added: File[]) => {
    setBusy(true);
    setError(null);
    const failed: string[] = [];
    for (const file of added) await flowAttachmentApi.upload(flowId, file).catch(() => failed.push(file.name));
    if (failed.length > 0) setError(`アップロードできませんでした: ${failed.join('、')}`);
    await reload();
    setBusy(false);
  };
  const remove = async (file: FlowAttachment) => {
    setError(null);
    await flowAttachmentApi.remove(file.id).catch((e: Error) => setError(e.message));
    await reload();
  };

  return (
    <div className="space-y-3">
      {canEdit && (
        <FileDropZone onFiles={(added) => void upload(added)} accept="image/*,.pdf" busy={busy} className="py-2.5">
          写真・スクリーンショット・PDF をドロップ、またはクリックして選択
        </FileDropZone>
      )}
      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
      {files?.length === 0 && !canEdit && <p className="text-sm text-gray-500">まだありません。</p>}
      {files && files.length > 0 && (
        <ul className="grid grid-cols-2 gap-3 sm:grid-cols-4 xl:grid-cols-6">
          {files.map((file) => {
            const name = file.displayName || file.filename;
            return (
              <li key={file.id} className="min-w-0">
                <FileLink href={flowAttachmentApi.fileUrl(file.id)} target="_blank" rel="noopener noreferrer" title={name} className="block">
                  {file.mimeType.startsWith('image/') ? (
                    <FileImage src={flowAttachmentApi.fileUrl(file.id)} alt={name} className="h-28 w-full rounded border border-gray-200 bg-gray-50 object-contain" />
                  ) : (
                    <span className="flex h-28 w-full items-center justify-center rounded border border-gray-200 bg-gray-50">
                      <FileText className="h-7 w-7 text-gray-400" />
                    </span>
                  )}
                </FileLink>
                <div className="mt-1 flex items-start gap-1 text-xs text-gray-600">
                  <span className="min-w-0 flex-1 break-words">{name}</span>
                  {canEdit && (
                    <button type="button" onClick={() => void remove(file)} aria-label={`${name}を削除`} className="shrink-0 rounded p-0.5 text-gray-500 hover:bg-red-50 hover:text-red-700">
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
